import { strToU8, zipSync } from 'fflate'
import { gmlEnabled } from '../types/gml.ts'
import type { GmlObject } from '../types/gml'
import type { TimelineProject } from '../types/timeline'
import { appendRoomInstance, assetRef, eventTypes, makeArena, readYY, resolveProject, TEMPLATE } from './resources.ts'
import type { GmlPack, ProjectYY, RoomYY, SourceFiles } from './resources'
import { eventPath, scriptPath, shaderPath } from './paths.ts'

export const FIRST_PLACEMENT = 10_000
interface ResourceOrder { ResourceOrderSettings: { name: string; path: string; order: number }[] }
const ref = (folder: string, name?: string) => name ? assetRef(folder,name) : null
const parent = (name: string) => ({ name, path:'folders/'+name+'.yy' })

// Two Music resources are referenced by engine code even in an empty project.
// Keep those references valid without bundling any song with the Studio template.
function silence() {
  const bytes = new Uint8Array(44 + 8820)
  const data = new DataView(bytes.buffer)
  bytes.set(strToU8('RIFF'))
  data.setUint32(4, bytes.length - 8, true)
  bytes.set(strToU8('WAVEfmt '),8)
  data.setUint32(16,16,true)
  data.setUint16(20,1,true)
  data.setUint16(22,1,true)
  data.setUint32(24,44100,true)
  data.setUint32(28,88200,true)
  data.setUint16(32,2,true)
  data.setUint16(34,16,true)
  bytes.set(strToU8('data'),36)
  data.setUint32(40,bytes.length-44,true)
  return bytes
}
export function studioWorld(world: GmlObject, room: string, bpm: number, offset: number, music: boolean) {
  const events = { ...world.events }
  const menu = ['rTitle','rMenu','rOptions','rDifficultySelect'].includes(room)
  if (room !== 'rInit') {
    events.Other_2 = `// Avoidance Studio · start at the selected room
scrInitGlobals();
scrLoadConfig();
${menu ? '' : `global.gameStarted = true;
global.difficulty = 1;
global.autosave = true;
global.startRoom = ${room};`}
room_goto(${room});`
  }
  events.Create_0 = `#macro studio_frame global.__studio_frame
#macro studio_bpm ${bpm}
#macro studio_time (studio_frame / 50)
#macro studio_beat ((studio_time - ${offset}) * studio_bpm / 60)
global.__studio_frame = 0;
${events.Create_0 ?? ''}`
  events.Step_1 = 'global.__studio_frame += 1;\n' + (events.Step_1 ?? '')
  if (music) events.Other_4 = (events.Other_4 ?? '') + `\nif (room == ${room}) scrPlayMusic(musGuyRock, false);\n`
  return { ...world, events }
}

export function gameMakerFiles(pack: GmlPack, project: TimelineProject, audio?: ArrayBuffer | null): SourceFiles {
  if (!gmlEnabled(project)) throw new Error('GML 프로젝트가 필요합니다.')
  const p = project.gml, a = resolveProject(pack.assets,p)
  const files: SourceFiles = { ...pack.files }
  const yypPath = TEMPLATE+'.yyp', orderPath = TEMPLATE+'.resource_order'
  const index = readYY<ProjectYY>(files,yypPath)
  const order = readYY<ResourceOrder>(files,orderPath)
  const json = (path: string,data: unknown) => { files[path] = strToU8(JSON.stringify(data,null,2)+'\n') }
  const add = (kind: string,name: string) => {
    const id = assetRef(kind,name)
    if (!index.resources.some(r => r.id.path === id.path)) {
      index.resources.push({ id })
      order.ResourceOrderSettings.push({ ...id, order:order.ResourceOrderSettings.length+1 })
    }
    return id.path
  }
  const world = a.objects.find(o => o.name === 'objWorld')!
  const objects = [...p.objects.filter(o => o.name !== 'objWorld'),
    studioWorld(world,p.room,project.bpm,project.beatOffsetSec ?? 0,!!audio?.byteLength)]
  for (const o of objects) {
    const path = add('objects',o.name)
    const template = files[path] ? readYY<object>(files,path) :
      { ...readYY<object>(files,'objects/objCherry/objCherry.yy'), parent:parent('Objects') }
    const eventList = Object.entries(o.events).map(([key,source]) => {
      const split = key.indexOf('_')
      const type = key.slice(0,split), sub = key.slice(split+1)
      files[eventPath(o.name,key)] = strToU8(source)
      return {
        '$GMEvent':'v1','%Name':'',collisionObjectId:type === 'Collision' ? assetRef('objects',sub) : null,
        eventNum:type === 'Collision' ? 0 : Number(sub), eventType:eventTypes.indexOf(type),
        isDnD:false, name:'', resourceType:'GMEvent', resourceVersion:'2.0',
      }
    })
    for (const key of Object.keys(pack.assets.objects.find(b => b.name === o.name)?.events ?? {})) {
      if (!Object.hasOwn(o.events,key)) delete files[eventPath(o.name,key)]
    }
    json(path,{
      ...template, name:o.name, '%Name':o.name, parentObjectId:ref('objects',o.parent),
      spriteId:ref('sprites',o.sprite), spriteMaskId:ref('sprites',o.mask),
      visible:o.visible !== false, persistent:!!o.persistent, solid:!!o.solid, eventList,
    })
  }
  for (const script of p.scripts) {
    const path = add('scripts',script.name)
    json(path,{ ...readYY<object>(files,'scripts/scrAvoidance/scrAvoidance.yy'), name:script.name, '%Name':script.name })
    files[scriptPath(script.name)] = strToU8(script.code)
  }
  for (const shader of p.shaders) {
    json(add('shaders',shader.name),{
      '$GMShader':'', '%Name':shader.name, name:shader.name, parent:parent('Shaders'),
      resourceType:'GMShader', resourceVersion:'2.0', type:1,
    })
    for (const stage of ['vertex','fragment'] as const) files[shaderPath(shader.name,stage)] = strToU8(shader[stage])
  }
  const arena = makeArena(files)
  add('rooms',arena.name)
  index.RoomOrderNodes.push({roomId:assetRef('rooms',arena.name)})
  const rooms = new Map([[arena.name,arena]])
  p.instances.forEach((item,i) => {
    if (!rooms.has(item.room)) rooms.set(item.room,readYY<RoomYY>(files,assetRef('rooms',item.room).path))
    const name = appendRoomInstance(rooms.get(item.room)!,item,i + FIRST_PLACEMENT)
    if (item.code) files['rooms/'+item.room+'/InstanceCreationCode_'+name+'.gml'] = strToU8(item.code)
  })
  for (const room of rooms.values()) json(assetRef('rooms',room.name).path,room)
  files['sounds/musGuyRock/musGuyRock'] = audio?.byteLength ? new Uint8Array(audio) : silence()
  files['sounds/musOnDeath/musOnDeath'] = silence()
  json(yypPath,index)
  json(orderPath,order)
  json('avoidance-studio.json', { ...project,bgmFile:undefined,bgmName:undefined,updatedAt:undefined })
  return files
}

export function gameMakerArchive(files: SourceFiles) {
  // fflate uses instanceof Uint8Array to distinguish files from directories.
  // Rewrap views from other JS realms without copying sprites or large audio.
  const entries: SourceFiles = Object.create(null)
  for (const [path, bytes] of Object.entries(files)) {
    entries[path] = new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  }
  return zipSync(entries, { level: 0, mtime: new Date(2000,0,1) })
}
