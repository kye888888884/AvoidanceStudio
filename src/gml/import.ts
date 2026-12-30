import { unzipSync } from 'fflate'
import { validAssetName, gmlEnabled } from '../types/gml.ts'
import type { GmlObject, GmlPlacement, GmlProject } from '../types/gml'
import { migrateLegacyProject, validateProject } from '../types/timeline.ts'
import type { TimelineProject } from '../types/timeline'
import { createGmlProject } from './defaults.ts'
import { FIRST_PLACEMENT, studioWorld } from './export.ts'
import { scriptPath, shaderPath } from './paths.ts'
import { assetRef, readObject, readYY, resolveProject, TEMPLATE, textFile, unpackRoom } from './resources.ts'
import type { GmlPack, GmRoom, SourceFiles, ProjectYY, RoomYY } from './resources'

const MiB = 1024 * 1024
export const MAX_ARCHIVE_BYTES = 275 * MiB
const projectFile = 'avoidance-studio.json'
const lf = (text = '') => text.replace(/\r\n?/g, '\n')
const fail = (message: string): never => { throw new Error(message) }

// Never extract to disk. Skip binary assets, audio, extensions, and unrelated files.
// Apply limits before fflate allocates an output buffer for each entry.
function sourceFiles(bytes: Uint8Array) {
  if (bytes.length > MAX_ARCHIVE_BYTES) fail('GameMaker 압축 파일은 최대 275MB까지 열 수 있습니다.')
  let entries = 0, total = 0
  const seen = new Set<string>()
  const filtered = unzipSync(bytes, { filter({ name, originalSize, size, compression }) {
    if (++entries > 20000) fail('압축 파일의 항목 수가 너무 많습니다.')
    if (name.length > 512 || /[\\:\0]|^\/|(?:^|\/)\.\.?(?:\/|$)/.test(name)) fail('압축 파일의 경로가 올바르지 않습니다.')
    if (name.startsWith('__MACOSX/') || name.includes('/._') ||
        !/(?:\.yyp|(?:^|\/)avoidance-studio\.json|(?:^|\/)(?:objects|scripts|rooms|shaders)\/\w+\/[\w-]+\.(?:yy|gml|vsh|fsh))$/i.test(name)) return false
    if (seen.has(name.toLowerCase())) fail(`압축 파일의 이름이 중복됩니다. ${name}`)
    seen.add(name.toLowerCase())
    const length = Math.max(size,originalSize)
    if (!Number.isSafeInteger(length) || (!compression && size !== originalSize) || length > 16 * MiB ||
        (total += length) > 48 * MiB) fail('프로젝트의 소스 파일 용량 한도를 초과했습니다.')
    return true
  } })
  const projects = Object.keys(filtered).filter(path => path.toLowerCase().endsWith('.yyp'))
  if (projects.length !== 1) fail('압축 파일에 GameMaker 프로젝트(.yyp)가 하나 있어야 합니다.')
  const prefix = projects[0].slice(0,projects[0].lastIndexOf('/') + 1)
  const files: SourceFiles = Object.create(null)
  for (const key of Object.keys(filtered)) if (key.startsWith(prefix)) files[key.slice(prefix.length)] = filtered[key]
  return { files, index: readYY<ProjectYY>(filtered,projects[0]) }
}

function sameObject(a: GmlObject, b: GmlObject) {
  return a.parent === b.parent && a.sprite === b.sprite && a.mask === b.mask &&
    !!a.solid === !!b.solid && !!a.persistent === !!b.persistent && (a.visible !== false) === (b.visible !== false) &&
    Object.keys(a.events).length === Object.keys(b.events).length &&
    Object.entries(a.events).every(([key,source]) => Object.hasOwn(b.events,key) && lf(source) === lf(b.events[key]))
}

// Remove only the Studio-generated bootstrap. Never stack a second frame
// counter or replace a user's edited Create/Step body on a ZIP round trip.
function restoreWorld(obj: GmlObject, original: GmlObject, p: TimelineProject & { gml: GmlProject }) {
  const prefix = studioWorld({ ...original, events: {} },p.gml.room,p.bpm,p.beatOffsetSec ?? 0,true).events
  const events = obj.events
  for (const key of ['Create_0','Step_1']) {
    const code = lf(events[key])
    if (!code.startsWith(prefix[key])) fail(`objWorld.${key}에서 Studio 초기화 코드가 변경되었습니다.`)
    const body = code.slice(prefix[key].length)
    if (body || Object.hasOwn(original.events,key)) events[key] = body
    else delete events[key]
  }
  if (prefix.Other_2) {
    if (lf(events.Other_2).trim() !== prefix.Other_2.trim()) fail('직접 시작하는 룸의 Game Start 코드가 변경되었습니다.')
    if (original.events.Other_2 !== undefined) events.Other_2 = original.events.Other_2
    else delete events.Other_2
  }
  if (prefix.Other_4 && lf(events.Other_4).endsWith(prefix.Other_4)) {
    events.Other_4 = lf(events.Other_4).slice(0,-prefix.Other_4.length)
    if (!events.Other_4 && !Object.hasOwn(original.events,'Other_4')) delete events.Other_4
  }
}

function placements(room: GmRoom, files: SourceFiles, source?: GmlProject) {
  const path = assetRef('rooms',room.name).path
  const raw = readYY<RoomYY>(files,path)
  if (raw.name !== room.name || raw.roomSettings.Width !== room.width || raw.roomSettings.Height !== room.height ||
      raw.layers.length > 128 || raw.layers.some(l => l.tiles && (l.tiles.SerialiseWidth !== room.width/32 ||
        l.tiles.SerialiseHeight !== room.height/32))) fail(`${room.name}의 룸 크기나 타일 레이어가 변경되었습니다.`)
  const next = unpackRoom(raw,files)
  if (lf(next.code) !== lf(room.code) || next.colour !== room.colour ||
      JSON.stringify(next.tiles) !== JSON.stringify(room.tiles) || JSON.stringify(next.layers) !== JSON.stringify(room.layers)) {
    fail(`${room.name}의 기본 레이어, 타일 또는 룸 생성 코드가 변경되었습니다.`)
  }
  // Studio owns only the extra instances. Existing room instances have to
  // match the reference engine, including their creation order and code.
  const result: { index: number; item: GmlPlacement }[] = []
  const sameTransform = (a: GmRoom['instances'][number], b?: GmRoom['instances'][number]) =>
    a.rotation === (b?.rotation ?? 0) && a.scaleX === (b?.scaleX ?? 1) && a.scaleY === (b?.scaleY ?? 1) &&
    a.imageSpeed === (b?.imageSpeed ?? 1) && a.imageIndex === (b?.imageIndex ?? 0) && a.colour === (b?.colour ?? 4294967295)
  for (const [i,base] of room.instances.entries()) {
    const item = next.instances[i]
    if (!item || item.objectId.name !== base.objectId.name || item.x !== base.x || item.y !== base.y ||
        item.layer !== base.layer || !sameTransform(item,base) || lf(item.code) !== lf(base.code)) {
      fail(`${room.name}에서 기본 인스턴스 ${base.name} 또는 생성 순서가 변경되었습니다.`)
    }
  }
  for (const item of next.instances.slice(room.instances.length)) {
    if (!sameTransform(item)) fail(`${room.name}의 ${item.name}에 지원하지 않는 배율, 회전 또는 색상이 있습니다.`)
    const index = /^inst_6A[0-9A-F]{6}$/i.test(item.name) ? parseInt(item.name.slice(5),16) - 0x6a000000 - FIRST_PLACEMENT : -1
    const previous = source?.instances[index]
    const placement: GmlPlacement = { object: item.objectId.name, room: room.name, layer: item.layer, x: item.x, y: item.y }
    if (item.code !== undefined || previous?.code === '') placement.code = item.code ?? ''
    result.push({ index: Infinity, item: placement })
  }
  return result
}

export function importGameMaker(pack: GmlPack, bytes: Uint8Array): TimelineProject {
  const { files, index } = sourceFiles(bytes)
  if (!Array.isArray(index?.resources) || index.resources.length > 2048) fail('GameMaker 리소스 목록을 확인해 주세요.')
  const project = files[projectFile] ? migrateLegacyProject(JSON.parse(textFile(files,projectFile))) :
    createGmlProject(typeof index.name === 'string' ? index.name : 'YoYoYo_test')
  validateProject(project)
  if (!gmlEnabled(project)) throw new Error('GML 편집 정보가 없는 Studio 파일입니다.')
  const previous = files[projectFile] ? project.gml : undefined
  const base = pack.assets
  const p: GmlProject = {
    version: 1, room: previous?.room ?? 'rInit', durationSec: project.gml.durationSec,
    objects: [], scripts: [], shaders: [], instances: [],
  }
  const ids = new Set<string>()
  const extra: ReturnType<typeof placements> = []
  const known = new Set(readYY<ProjectYY>(pack.files,TEMPLATE + '.yyp').resources.map(r => r.id.path))
  for (const { id: { name, path } } of index.resources) {
    if (!validAssetName(name) || ids.has(name) || typeof path !== 'string') fail('리소스 이름이 올바르지 않거나 중복됩니다.')
    ids.add(name)
    const folder = path.split('/')[0]
    if (path !== assetRef(folder,name).path) fail(`리소스 경로가 다릅니다. ${name}`)
    if (folder === 'objects') {
      const obj = readObject(files,name)
      const original = base.objects.find(o => o.name === name)
      const prior = previous?.objects.find(o => o.name === name)
      if (previous && original && name === 'objWorld') restoreWorld(obj,prior ?? original,project)
      if (prior && sameObject(obj,prior)) p.objects.push(prior)
      else if (!original || !sameObject(obj,original)) p.objects.push(obj)
    } else if (folder === 'scripts') {
      const code = textFile(files,scriptPath(name))
      const original = base.scripts.find(s => s.name === name)
      if (!original || lf(original.code) !== lf(code) || previous?.scripts.some(s => s.name === name)) p.scripts.push({ name,code })
    } else if (folder === 'shaders') {
      p.shaders.push({ name, vertex:textFile(files,shaderPath(name,'vertex')), fragment:textFile(files,shaderPath(name,'fragment')) })
    } else if (folder === 'rooms') {
      const room = base.rooms.find(r => r.name === name)
      if (!room) throw new Error(`기본 엔진에 없는 룸입니다. ${name}`)
      extra.push(...placements(room,files,previous))
    } else if (!known.has(path) && !['extensions','notes'].includes(folder)) {
      fail(`기본 엔진에 없는 리소스입니다. ${path}`)
    }
  }
  for (const { name } of [...base.objects,...base.scripts,...base.rooms]) {
    if (!ids.has(name) && (name !== 'rAvoidance' || previous)) fail(`YoYoYo_test 기반 프로젝트가 필요합니다. 누락된 리소스 · ${name}`)
  }
  // YY's resource index groups overrides with the base resources. Preserve
  // editor order (especially script initialization order) across round trips.
  const restoreOrder = (list: { name: string }[], prior: { name: string }[]) => {
    const positions = new Map(prior.map((item,i) => [item.name,i]))
    list.sort((a,b) => (positions.get(a.name) ?? Infinity) - (positions.get(b.name) ?? Infinity))
  }
  if (previous) {
    restoreOrder(p.objects,previous.objects)
    restoreOrder(p.scripts,previous.scripts)
    restoreOrder(p.shaders,previous.shaders)
  }
  // A Studio archive may interleave placements in several rooms. Keep
  // that order while respecting the creation order in each edited room.
  const order = new Map<string, number[]>()
  previous?.instances.forEach(({ room },i) => {
    const slots = order.get(room) ?? []
    slots.push(i)
    order.set(room,slots)
  })
  for (const entry of extra) entry.index = order.get(entry.item.room)?.shift() ?? Infinity
  p.instances = extra.sort((a,b) => a.index - b.index).map(e => e.item)
  if (!previous && p.instances.length) p.room = p.instances[0].room
  resolveProject(base,p)
  delete project.bgmFile
  delete project.bgmName
  return { ...project, gml:p }
}
