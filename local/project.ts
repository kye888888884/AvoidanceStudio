import { existsSync, readFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { strToU8, zipSync } from 'fflate'
import { PNG } from 'pngjs'
import { createGmlProject } from '../src/gml/defaults.ts'
import { assetRef, eventKey, parseYY } from '../src/gml/resources.ts'
import type { ObjectYY, ProjectYY, RoomLayer, RoomYY, SourceFiles, SpriteYY } from '../src/gml/resources.ts'
import { eventPath, scriptPath, shaderPath, roomPath as roomFile, roomInstancePath as instanceFile } from '../src/gml/paths.ts'
import { validAssetName, validEventKey, validateGmlProject } from '../src/types/gml.ts'
import type { GmlProject } from '../src/types/gml.ts'
import type { TimelineProject } from '../src/types/timeline.ts'
import { digest, findProject, ProjectDisk } from './disk.ts'

export type Project = TimelineProject & { gml: GmlProject; mode: 'gml' }
export type NativeIndex = ProjectYY & { Folders?: { name: string; folderPath: string }[] }
export type Workspace = ReturnType<typeof openProject>
export const layersOf = (room: Pick<RoomYY, 'layers'>): RoomLayer[] =>
  room.layers.flatMap(layer => [layer, ...layersOf({ layers: layer.layers ?? [] })])

function readSprite(disk: ProjectDisk, files: SourceFiles, name: string, sprite: SpriteYY, budget: { pixels: number }) {
  const pixels = sprite.width * sprite.height
  if (!Number.isSafeInteger(pixels) || pixels < 1 || pixels > 16777216 ||
      (budget.pixels += pixels * sprite.frames.length) > 64 * 1024 ** 2) {
    throw new Error('스프라이트의 크기 또는 프레임 수 한도를 초과했습니다. ' + name)
  }
  const mask = [0,4].includes(sprite.collisionKind)
    ? new Uint8Array(pixels * (sprite.collisionKind === 0 ? 1 : sprite.frames.length)) : undefined
  for (const [index, frame] of sprite.frames.entries()) {
    if (!/^[\w-]{1,128}$/.test(frame.name)) throw new Error('프레임 이름을 확인해 주세요. ' + name)
    const file = `sprites/${name}/${frame.name}.png`
    const data = disk.read(file, false, true)!
    if (data.length < 24 || data.readUInt32BE(16) !== sprite.width || data.readUInt32BE(20) !== sprite.height) {
      throw new Error('스프라이트와 PNG의 크기가 다릅니다. ' + file)
    }
    files[file] = data
    if (mask) {
      const png = PNG.sync.read(data)
      const offset = sprite.collisionKind === 0 ? 0 : index * pixels
      for (let i = 0; i < pixels; i++) if (png.data[4*i + 3] > sprite.collisionTolerance) mask[offset+i] = 1
    }
  }
  if (mask) files['_preview/' + name] = mask
}

function readObject(disk: ProjectDisk, p: GmlProject, obj: ObjectYY, warnings: string[]) {
  const events: Record<string, string> = {}
  for (const e of obj.eventList) {
    const key = eventKey(e.eventType, e.eventNum, e.collisionObjectId?.name)
    if (e.isDnD || !validEventKey(key)) { warnings.push(obj.name + ' · ' + key + ' 이벤트는 원본만 보존합니다.'); continue }
    if (Object.hasOwn(events, key)) throw new Error('중복 이벤트입니다. ' + obj.name + '.' + key)
    events[key] = disk.text(eventPath(obj.name, key))!
  }
  p.objects.push({
    name: obj.name, sprite: obj.spriteId?.name, mask: obj.spriteMaskId?.name, parent: obj.parentObjectId?.name,
    visible: obj.visible ?? true, solid: !!obj.solid, persistent: !!obj.persistent, events,
  })
}

function readRoom(disk: ProjectDisk, p: GmlProject, room: RoomYY) {
  const name = room.name
  if (room.creationCodeFile && room.creationCodeFile !== 'RoomCreationCode.gml') {
    throw new Error('표준 룸 생성 코드 경로를 확인해 주세요. ' + name)
  }
  if (room.creationCodeFile) p.roomCodes![name] = disk.text(roomFile(name))!
  const order = new Map((room.instanceCreationOrder ?? []).map((id, index) => [id.name, index]))
  const names = new Set<string>()
  const layers = layersOf(room)
  const instances = layers.flatMap(layer => (layer.instances ?? []).filter(i => !i.ignore).map(i => {
    if (!validAssetName(i.name) || names.has(i.name)) throw new Error('배치 이름을 확인해 주세요. ' + name + '/' + i.name)
    names.add(i.name)
    const code = i.hasCreationCode ? disk.text(instanceFile(name, i.name)) : undefined
    return { nativeId: i.name, room: name, object: i.objectId.name, layer: layer.name, x: i.x, y: i.y, code }
  }))
  instances.sort((a,b) => (order.get(a.nativeId) ?? Infinity) - (order.get(b.nativeId) ?? Infinity))
  p.instances.push(...instances)
  // Keep transform data for the renderer. The editable model owns all creation code.
  return { ...room, creationCodeFile: '', instanceCreationOrder: room.instanceCreationOrder ?? [],
    layers: layers.map(l => ({ ...l, layers: [], instances: l.instances?.map(i => ({ ...i, hasCreationCode: false })) })) }
}

export function settingsFor(project: Project) {
  const { gml, bpm, beatOffsetSec, seed, markers } = project
  return { room: gml.room, durationSec: gml.durationSec, bpm, beatOffsetSec, seed, markers:
    markers.map(({ id, timeSec, name, color }) => ({ id, timeSec, name, color, events: [] })) }
}
function applySettings(project: Project, settings: Partial<ReturnType<typeof settingsFor>>, rooms: string[]) {
  const p = project.gml
  if (settings.room && rooms.includes(settings.room)) p.room = settings.room
  if (Number.isFinite(settings.bpm) && settings.bpm! > 0 && settings.bpm! <= 1000) project.bpm = settings.bpm!
  if (Number.isFinite(settings.beatOffsetSec) && settings.beatOffsetSec! >= 0 && settings.beatOffsetSec! <= 1) project.beatOffsetSec = settings.beatOffsetSec
  if (Number.isInteger(settings.seed) && settings.seed! >= 0 && settings.seed! <= 0xffffffff) project.seed = settings.seed
  if (Number.isFinite(settings.durationSec) && settings.durationSec! >= 1 && settings.durationSec! <= 7200) p.durationSec = settings.durationSec!
  const { markers } = settings
  if (Array.isArray(markers) && markers.length && markers.length <= 5000 && markers.every(m =>
    m && typeof m.name === 'string' && typeof m.id === 'string' && m.id && Number.isFinite(m.timeSec) && m.timeSec >= 0 &&
    (m.color === undefined || typeof m.color === 'string' && /^#[0-9a-f]{6}$/i.test(m.color))) &&
    new Set(markers.map(m => m.id)).size === markers.length) {
    project.markers = markers.map(({id, name, timeSec, color}) => ({ id, name, timeSec, color, events: [] }))
  }
}

export function openProject(input: string, profile: string) {
  const file = findProject(input)
  const disk = new ProjectDisk(file)
  const base = basename(file).slice(0,-4)
  const key = digest(process.platform === 'win32' ? file.toLowerCase() : file).slice(0,24)
  const settings = join(profile, 'workspaces', key, 'settings.json')
  const backups = join(profile, 'backups', key)
  const project = createGmlProject(base) as Project
  const p: GmlProject = {
    version: 1, room: '', durationSec: 90, objects: [], scripts: [], shaders: [], instances: [], roomCodes: {},
  }
  project.gml = p
  const index = parseYY<NativeIndex>(disk.text(disk.index)!)
  if (!Array.isArray(index.resources) || index.resources.length > 8192) throw new Error('GameMaker 리소스 목록을 확인해 주세요.')
  disk.read(disk.order, true)
  const files: SourceFiles = Object.create(null)
  const resources: ProjectYY['resources'] = []
  const rooms: string[] = []
  const warnings: string[] = []
  const budget = { pixels: 0 }
  const taken = new Set<string>()
  for (const { id } of index.resources) {
    const { name } = id
    const path = id.path.replaceAll('\\','/')
    const kind = path.split('/')[0]
    if (!['objects','scripts','rooms','shaders','sprites','sounds','fonts','particles'].includes(kind)) continue
    if (!validAssetName(name) || path !== assetRef(kind, name).path || taken.has(name.toLowerCase())) {
      throw new Error('중복되거나 잘못된 리소스 이름 또는 경로입니다. ' + path)
    }
    taken.add(name.toLowerCase())
    const raw = disk.text(path)!
    const yy = parseYY<{ name: string; soundFile?: string; isDnD?: boolean }>(raw)
    if (yy.name !== name) throw new Error('등록된 리소스 이름과 파일 내용이 다릅니다. ' + path)
    if (kind === 'objects') readObject(disk, p, yy as ObjectYY, warnings)
    else if (kind === 'scripts') {
      if (yy.isDnD) { warnings.push(name + ' · DnD 스크립트는 원본만 보존합니다.'); continue }
      p.scripts.push({ name, code: disk.text(scriptPath(name))! })
    } else if (kind === 'shaders') {
      p.shaders.push({ name, vertex: disk.text(shaderPath(name,'vertex'))!, fragment: disk.text(shaderPath(name,'fragment'))! })
    } else {
      resources.push({ id: assetRef(kind, name) })
      if (kind === 'rooms') {
        rooms.push(name)
        files[path] = strToU8(JSON.stringify(readRoom(disk,p,yy as RoomYY)))
      } else {
        files[path] = strToU8(raw)
        if (kind === 'sprites') readSprite(disk, files, name, yy as SpriteYY, budget)
        if (kind === 'sounds' && yy.soundFile && /^[^/\\:]+$/.test(yy.soundFile) && !/^mus/i.test(name)) {
          const data = disk.read('sounds/' + name + '/' + yy.soundFile, true, true)
          if (data) files['sounds/' + name + '/' + name] = data
        }
      }
    }
  }
  if (!rooms.length) throw new Error('프로젝트에 등록된 룸이 없습니다. GameMaker에서 룸을 하나 추가해 주세요.')
  const sorted = [...new Set([...(index.RoomOrderNodes ?? []).map(i => i.roomId.name).filter(n => rooms.includes(n)), ...rooms])]
  p.room = sorted.includes('rAvoidance') ? 'rAvoidance' : sorted.includes('rSample01') ? 'rSample01' : sorted[0]
  try {
    if (existsSync(settings)) applySettings(project, JSON.parse(readFileSync(settings, 'utf8')), sorted)
    else {
      const metadata = disk.text('avoidance-studio.json', true)
      if (metadata) {
        const meta = JSON.parse(metadata)
        applySettings(project, { ...meta, room: meta.gml?.room, durationSec: meta.gml?.durationSec }, sorted)
      }
    }
  } catch { warnings.push('미리보기 설정을 읽을 수 없어 기본값으로 열었습니다.') }
  disk.finishScan()
  validateGmlProject(p)
  files['_local/project.yyp'] = strToU8(JSON.stringify({ name: base, resources,
    RoomOrderNodes: sorted.map(name => ({ roomId: assetRef('rooms',name) })) }))
  // Only the renderer's data goes over loopback. No project archive is written.
  const pack = zipSync(files, { level: 0 })
  const roomLayers = new Map(rooms.map(name => [name, layersOf(parseYY<RoomYY>(
    new TextDecoder().decode(files[assetRef('rooms',name).path]))).filter(l => l.instances).map(l => l.name)]))
  return { file, disk, project, pack, settings, backups, warnings, roomLayers,
    session: randomUUID(), revision: randomUUID() }
}
