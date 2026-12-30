import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { parse } from '@bscotch/gml-syntax'
import { strToU8, unzipSync, zipSync } from 'fflate'
import { createGmlProject, newShader } from '../src/gml/defaults.ts'
import { eventKey, parseYY, readYY, textFile, unpackBase } from '../src/gml/resources.ts'
import { gameMakerArchive, gameMakerFiles } from '../src/gml/export.ts'
import { importGameMaker } from '../src/gml/import.ts'
import { validateProject } from '../src/types/timeline.ts'

const pack = unpackBase(new Uint8Array(readFileSync(new URL('../src/gml/assets/yoyoyo.zip', import.meta.url))))
const world = pack.assets.objects.find(o => o.name === 'objWorld')
const project = () => {
  const p = createGmlProject('라운드 트립')
  p.seed = 5
  p.bpm = 127
  p.beatOffsetSec = 0.135
  p.gml.shaders.push(newShader('shdTrail'))
  p.gml.scripts.push({ name:'turn', code:'function turn(_r) { return _r * 2; }' })
  p.gml.objects[1].events.Collision_objBlock = 'instance_destroy();'
  p.gml.instances[0].code = 'bullet_speed = 4;'
  p.gml.instances.push({ object:'objPetal', layer:'World', x:-0.125, y:99, room:'rTest', code:'speed=1;' })
  p.gml.instances.push({ object:'objPetal', layer:'World', x:8, y:5, room:'rAvoidance' })
  return p
}

test('Studio ZIP is a complete GameMaker resource graph with parseable GML and no bundled music', () => {
  const original = textFile(pack.files,'YoYoYo_test.yyp')
  const files = unzipSync(gameMakerArchive(gameMakerFiles(pack,project())))
  const index = readYY(files,'YoYoYo_test.yyp')
  assert.equal(new Set(index.resources.map(r => r.id.name)).size,index.resources.length)
  assert.ok(!index.resources.some(r => r.id.path.startsWith('extensions/')))
  assert.ok(!Object.keys(files).some(name => name.startsWith('_preview/')))
  for (const { id:{ name,path } } of index.resources) {
    const resource = readYY(files,path)
    assert.equal(resource.name,name)
    for (const e of resource.eventList ?? []) {
      const key = eventKey(e.eventType,e.eventNum,e.collisionObjectId?.name)
      assert.ok(files[`objects/${name}/${key}.gml`],key)
      if (e.collisionObjectId) assert.ok(files[e.collisionObjectId.path])
    }
    if (resource.resourceType === 'GMSound') assert.ok(files[`sounds/${name}/${resource.soundFile}`])
    if (resource.resourceType === 'GMRoom') {
      const order = new Set(resource.instanceCreationOrder.map(ref => ref.name))
      for (const i of resource.layers.flatMap(l => l.instances ?? [])) {
        assert.ok(order.delete(i.name),i.name)
        assert.ok(files[i.objectId.path])
        if (i.hasCreationCode) assert.ok(files[`rooms/${name}/InstanceCreationCode_${i.name}.gml`])
      }
      assert.equal(order.size,0)
    }
  }
  for (const path of Object.keys(files).filter(p => p.endsWith('.gml'))) {
    assert.deepEqual(parse(textFile(files,path)).diagnostics,[],path)
  }
  for (const name of ['musGuyRock','musOnDeath']) {
    const path = `sounds/${name}/${name}`
    assert.ok(files[path].slice(44).every(v => v === 0))
    assert.equal(pack.files[path],undefined)
  }
  assert.equal(textFile(pack.files,'YoYoYo_test.yyp'),original)
  assert.equal(pack.files['objects/objPattern/Step_0.gml'],undefined)
})

test('ZIP round trips preserve user code, multiple-room order, engine edits and metadata without extra startup code', () => {
  const p = project()
  const audio = new Uint8Array([82,73,70,70,0,0,0,0])
  p.bgmFile = 'bgm.wav'
  p.bgmName = 'sample.wav'
  p.gml.objects.push({ ...world, events: { ...world.events, Step_1:'foo = 7;', Create_0:'event_inherited();' } })
  for (const room of ['rAvoidance','rInit']) {
    p.gml.room = room
    const files = gameMakerFiles(pack,p,audio.buffer)
    assert.deepEqual(files['sounds/musGuyRock/musGuyRock'],audio)
    const reopened = importGameMaker(pack,gameMakerArchive(files))
    assert.equal(reopened.title,p.title)
    assert.equal(reopened.bgmFile,undefined)
    assert.equal(reopened.bgmName,undefined)
    assert.equal(reopened.beatOffsetSec,p.beatOffsetSec)
    assert.equal(reopened.seed,p.seed)
    assert.deepEqual(reopened.gml,JSON.parse(JSON.stringify(p.gml)))
    const again = gameMakerFiles(pack,reopened,audio.buffer)
    for (const key of ['Step_1','Create_0','Other_2','Other_4']) {
      const path = `objects/objWorld/${key}.gml`
      assert.equal(textFile(again,path),textFile(files,path))
    }
  }
})

test('YYZ re-import reads actual GameMaker edits, including instance code, and ignores orphan event files', () => {
  const files = gameMakerFiles(pack,project())
  const body = 'value = turn(123);'
  files['objects/objPattern/Step_0.gml'] = strToU8(body)
  files['objects/objPattern/Alarm_9.gml'] = strToU8('never = true;')
  files['scripts/turn/turn.gml'] = strToU8('function turn(x) { return x * 3; }')
  files['shaders/shdTrail/shdTrail.fsh'] = strToU8('void main(){}')
  files['objects/objWorld/Step_1.gml'] = strToU8('global.__studio_frame += 1;\nfoo = 42;')
  const room = readYY(files,'rooms/rAvoidance/rAvoidance.yy')
  const instance = room.layers.flatMap(l => l.instances ?? []).find(i => i.objectId.name === 'objPattern')
  instance.x = 77
  files[`rooms/rAvoidance/InstanceCreationCode_${instance.name}.gml`] = strToU8('interval = 5;')
  files['rooms/rAvoidance/rAvoidance.yy'] = strToU8(JSON.stringify(room))
  const zip = zipSync(Object.fromEntries(Object.entries(files).map(([k,v]) => ['inner/'+k,v])))
  const { gml } = importGameMaker(pack,zip)
  assert.equal(gml.objects.find(o => o.name === 'objPattern').events.Step_0,body)
  assert.equal(gml.objects.find(o => o.name === 'objPattern').events.Alarm_9,undefined)
  assert.equal(gml.objects.find(o => o.name === 'objWorld').events.Step_1,'foo = 42;')
  assert.equal(gml.instances[0].x,77)
  assert.equal(gml.instances[0].code,'interval = 5;')
  assert.match(gml.scripts[0].code,/x \* 3/)
  assert.equal(gml.shaders[0].fragment,'void main(){}')
})

test('native base opens as rInit, malformed archives and incompatible room changes are rejected', () => {
  const fromBase = importGameMaker(pack,gameMakerArchive(pack.files))
  assert.equal(fromBase.gml.room,'rInit')
  assert.deepEqual(fromBase.gml.objects,[])
  assert.throws(() => importGameMaker(pack,zipSync({ '../test.yyp': strToU8('{}') })),/경로/)
  assert.throws(() => importGameMaker(pack,zipSync({ 'a.yyp': strToU8('{}'),'b.yyp': strToU8('{}') })),/하나/)
  assert.throws(() => importGameMaker(pack,new Uint8Array(0)))
  const files = gameMakerFiles(pack,project())
  const path = 'rooms/rAvoidance/rAvoidance.yy'
  const room = readYY(files,path)
  room.layers.find(l => l.instances?.length > 80).instances[0].x++
  files[path] = strToU8(JSON.stringify(room))
  assert.throws(() => importGameMaker(pack,gameMakerArchive(files)),/기본 인스턴스/)
  delete files['objects/objPattern/Step_0.gml']
  assert.throws(() => importGameMaker(pack,gameMakerArchive(files)),/Step_0/)
})

test('draft validation limits source sizes and resource names without losing partially typed code', () => {
  assert.equal(parseYY('{"k":"abc,}",}').k,'abc,}')
  const p = project()
  p.gml.objects[0].events.Step_0 = 'if ('
  validateProject(p)
  const invalid = fields => () => validateProject({ ...p,gml:{ ...p.gml,...fields } })
  assert.throws(invalid({ scripts:[{ name:'constructor', code:'' }] }),/이름/)
  assert.throws(invalid({ scripts:[{ name:'objPATTERN', code:'' }] }),/중복/)
  assert.throws(invalid({ scripts:[{ name:'test', code:'a'.repeat(200001) }] }),/20만/)
  assert.throws(invalid({ instances:[{ ...p.gml.instances[0], x:NaN }] }),/위치/)
  assert.throws(invalid({ objects:[{ name:'a', events:{ '../Step_0':'bad' } }] }),/이벤트/)
})

test('archive entries from a different JS realm stay single files with the original view bounds', async () => {
  const { runInNewContext } = await import('node:vm')
  const ForeignBytes = runInNewContext('Uint8Array')
  const source = new ForeignBytes([70, 71, 72, 73]).subarray(1, 3)
  assert.equal(source instanceof Uint8Array, false)
  const data = unzipSync(gameMakerArchive({ 'objects/sample.bin': source }))
  assert.deepEqual(Object.keys(data), ['objects/sample.bin'])
  assert.deepEqual([...data['objects/sample.bin']], [71, 72])
})
