import assert from 'node:assert/strict'
import test from 'node:test'
import { statSync, utimesSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { pathToFileURL, fileURLToPath } from 'node:url'
import { once } from 'node:events'
import { createSample } from '../local/desktop.ts'
import { dropCandidates } from '../local/drop.ts'
import { commit, Conflict, digest, findProject, safePath } from '../local/disk.ts'
import { openProject } from '../local/project.ts'
import { planSave, saveProject } from '../local/save.ts'
import { localServer } from '../local/server.ts'
import { assetRef, parseYY, unpackBase } from '../src/gml/resources.ts'
import { newShader } from '../src/gml/defaults.ts'
import { GmlRuntime } from '../src/gml/runtime.ts'

const template = fileURLToPath(new URL('../src/gml/assets/yoyoyo.zip',import.meta.url))
const copy = p => JSON.parse(JSON.stringify(p))
const text = file => readFileSync(file,'utf8')
const yy = file => parseYY(text(file))
const obj = p => p.gml.objects.find(o => o.name === 'objPattern')
function setup(t, full = false) {
  const root = mkdtempSync(join(tmpdir(),'AS-local-'))
  t.after(() => { if (dirname(root) === resolve(tmpdir())) rmSync(root,{recursive:true,force:true,maxRetries:3}) })
  const profile = join(root,'설정')
  let file
  if (full) file = createSample(profile,template)
  else {
    file = join(root,'한글 폴더','Test Game.yyp')
    const write = (path,data) => {
      const target = join(dirname(file),path)
      mkdirSync(dirname(target),{recursive:true})
      writeFileSync(target,typeof data === 'string' ? data : JSON.stringify(data,null,2))
    }
    const object = assetRef('objects','objPattern'), room = assetRef('rooms','rmOne')
    write('Test Game.yyp',{name:'Test Game',resources:[{id:object},{id:room}],RoomOrderNodes:[{roomId:room}]})
    write(object.path,`{\r\n  "name":"objPattern", "unknown":9007199254740993976,\r\n  "eventList":[{"eventType":3,"eventNum":0,"extension":true,},],\r\n  "solid":false,\r\n}`)
    write('objects/objPattern/Step_0.gml','\uFEFFx += 1;\r\n// 한글\r\n')
    write('objects/objPattern/Draw_0.gml','// orphan')
    write(room.path,{
      name:'rmOne',roomSettings:{Width:800,Height:608},instanceCreationOrder:[{name:'inst_A',path:room.path}],
      layers:[{name:'Actors',depth:5,visible:true,instances:[{
        name:'inst_A',objectId:object,x:14,y:20,rotation:15,scaleX:2,scaleY:3,imageSpeed:1,imageIndex:0,
        colour:4294967295,properties:[{custom:'anything'}],
      }]},{name:'Front',depth:0,visible:true,instances:[]}],
    })
  }
  const dir = dirname(file)
  const path = name => join(dir,name)
  return { root,dir,profile,file,path,open:() => openProject(file,profile) }
}

test('native project reads only registered events and preserves BOM, CRLF and unrelated metadata',t => {
  const f = setup(t)
  const space = f.open(), next = copy(space.project)
  assert.equal(findProject(f.dir),space.file)
  assert.equal(findProject('"'+f.file+'"'),space.file)
  assert.deepEqual(Object.keys(obj(next).events),['Step_0'])
  assert.equal(planSave(space,next).size,0)
  const step = 'objects/objPattern/Step_0.gml', meta = 'objects/objPattern/objPattern.yy'
  const prior = text(f.path(step)), previous = text(f.path(meta)), index = text(f.file)
  obj(next).events.Step_0 = 'x += 2;\n// 저장\n'
  const { backup,paths } = saveProject(space,space.revision,next)
  assert.deepEqual(paths,[step])
  assert.equal(text(f.path(step)),'\uFEFFx += 2;\r\n// 저장\r\n')
  assert.equal(text(join(backup,step)),prior)
  assert.equal(text(f.path(meta)),previous)
  assert.equal(text(f.file),index)
  assert.equal(planSave(space,copy(next)).size,0)
  const props = copy(next)
  obj(props).solid = true
  assert.deepEqual(saveProject(space,space.revision,props).paths,[meta])
  assert.equal(text(f.path(meta)),previous.replace('"solid":false','"solid":true'))
})

test('existing instance retains transform, properties, layer and creation order across code changes', t => {
  const f = setup(t), space = f.open()
  const p = copy(space.project)
  p.gml.roomCodes.rmOne = 'global.ready = 123;'
  Object.assign(p.gml.instances[0],{x:40,layer:'Front',code:'y += 80;'})
  const change = saveProject(space,space.revision,p)
  assert.equal(change.paths.length,3)
  const room = yy(f.path('rooms/rmOne/rmOne.yy'))
  assert.equal(room.layers[0].instances.length,0)
  assert.equal(room.layers[1].instances[0].rotation,15)
  assert.deepEqual(room.layers[1].instances[0].properties,[{custom:'anything'}])
  const w = f.open(), rt = new GmlRuntime(unpackBase(w.pack).assets,w.project.gml)
  assert.equal(rt.of('objPattern').length,1)
  rt.tick()
  const [i] = rt.of('objPattern')
  assert.equal(i.fields.x,41)
  assert.equal(i.fields.y,100)
  assert.equal(i.fields.image_angle,15)
  assert.equal(i.fields.image_xscale,2)
  assert.equal(rt.global.ready,123)
  const code = copy(w.project)
  code.gml.instances[0].code = 'y -= 24;'
  assert.deepEqual(saveProject(w,w.revision,code).paths,['rooms/rmOne/InstanceCreationCode_inst_A.gml'])
})

test('new scripts, shaders, events, objects and placements survive a full YoYoYo round trip and deletion',t => {
  const f = setup(t,true), s = f.open(), next = copy(s.project)
  const original = copy(s.project)
  const p = next.gml
  const before = yy(f.file)
  assert.equal(s.warnings.length,0)
  assert.equal(p.instances.filter(i => i.room === 'rAvoidance').length,86)
  p.scripts.push({name:'scrMyBullet',code:'function scrMyBullet(){ return 7; }'})
  p.shaders.push(newShader('shdLocal'))
  p.objects.push({name:'objLocal',events:{Create_0:'n = scrMyBullet();',Step_0:'n++;',Collision_objPlayer:'y -= 8;'}})
  obj(next).events.Alarm_0 = 't += 7;'
  p.instances.push({room:'rAvoidance',layer:'World',nativeId:'inst_F11CABCD',object:'objLocal',x:30,y:42,code:'n += 2;'})
  next.bpm = 171
  const { paths } = saveProject(s,s.revision,next)
  assert.ok(paths.includes('YoYoYo_test.yyp'))
  assert.ok(paths.includes('YoYoYo_test.resource_order'))
  assert.equal(yy(f.file).resources.length,before.resources.length+3)
  const second = f.open()
  assert.equal(second.project.bpm,171)
  const rt = new GmlRuntime(unpackBase(second.pack).assets,second.project.gml)
  rt.tick({invincible:true})
  assert.equal(rt.of('objLocal')[0].fields.n,10)
  assert.equal(rt.of('objWorld').length,1)
  assert.equal(rt.of('objPattern').length,1)
  saveProject(second,second.revision,original)
  assert.deepEqual(yy(f.file),before)
  assert.equal(existsSync(f.path('objects/objLocal/Step_0.gml')),false)
  assert.equal(f.open().project.gml.instances.length,original.gml.instances.length)
})

test('multiple tabs, lost updates, orphan files and missing revisions fail closed',t => {
  const f = setup(t), first = f.open(), second = f.open()
  const edit = copy(first.project)
  obj(edit).events.Draw_0 = 'draw_self();'
  assert.throws(() => saveProject(first,first.revision,edit),Conflict)
  assert.equal(text(f.path('objects/objPattern/Draw_0.gml')),'// orphan')
  delete obj(edit).events.Draw_0
  obj(edit).events.Step_0 = 'x += 6;'
  const previous = first.revision
  saveProject(first,previous,edit)
  assert.throws(() => saveProject(first,previous,edit),Conflict)
  assert.throws(() => saveProject(second,second.revision,second.project),Conflict)
  const script = f.path('objects/objPattern/Step_0.gml')
  writeFileSync(script,'x += 7;')
  assert.match(first.disk.changed(),/Step_0/)
  assert.throws(() => saveProject(first,first.revision,edit),Conflict)
  assert.equal(text(script),'x += 7;')
})

test('saving a transaction rolls back replaced, created and deleted files on failure',t => {
  const f = setup(t), { disk } = f.open()
  const existing = 'objects/objPattern/Step_0.gml', added = 'objects/objPattern/Alarm_1.gml'
  const original = text(f.path(existing)), project = text(f.file)
  assert.throws(() => commit(disk,new Map([
    [existing, Buffer.from('x = 1;')], [added,Buffer.from('y = 1;')], [disk.index,null],
  ]),join(f.root,'bak'),() => { throw new Error('write failed') }),/write failed/)
  assert.equal(text(f.file),project)
  assert.equal(text(f.path(existing)),original)
  assert.equal(existsSync(f.path(added)),false)
})

test('a workspace cannot escape through resource names, metadata or a newly added junction',t => {
  const f = setup(t), s = f.open()
  const next = copy(s.project)
  next.gml.scripts.push({name:'../outside',code:'// invalid'})
  assert.throws(() => planSave(s,next), /리소스/)
  for (const file of ['../out.gml','scripts/../../../out.gml','C:/x.yy','scripts/a:stream','/absolute']) {
    assert.throws(() => safePath(s.disk.root,file))
  }
  const outside = join(f.root,'outside')
  mkdirSync(outside)
  symlinkSync(outside,f.path('scripts'),process.platform === 'win32' ? 'junction' : 'dir')
  next.gml.scripts[0].name = 'scrSafe'
  assert.throws(() => saveProject(s,s.revision,next),/링크/)
  assert.equal(existsSync(join(outside,'scrSafe')),false)
  const yyp = yy(f.file)
  yyp.resources[0].id.path = 'objects/../../outside/file.yy'
  writeFileSync(f.file,JSON.stringify(yyp))
  assert.throws(() => f.open(),/경로/)
})

test('loopback server isolates sessions, requires a token and matching origin, and serves only UI assets',async t => {
  const f = setup(t), dist = join(f.root,'app')
  mkdirSync(dist)
  writeFileSync(join(dist,'index.html'),'<head></head>')
  let picks = 0
  const server = localServer({dist,profile:f.profile,template,lookupDrop:async () => [f.file],browse: async () => ++picks === 1 ? '' : f.file})
  t.after(() => server.close())
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  const origin = 'http://127.0.0.1:' + server.address().port
  const index = await fetch(origin)
  const token = (await index.text()).match(/content="([a-f0-9]{64})"/)[1]
  const headers = { 'X-Avoidance-Local':token,Origin:origin,'Content-Type':'application/json' }
  const post = (path, data, extra = {}) => fetch(origin+'/local/'+path,{
    method:'POST',headers:{...headers,...extra},body:JSON.stringify(data),
  })
  assert.match(index.headers.get('content-security-policy'),/connect-src 'self'/)
  assert.equal((await fetch(origin+'/local/status')).status,403)
  assert.equal((await fetch(origin+'/api/storage')).status,404)
  assert.equal((await fetch(origin+'/assets/../Test%20Game.yyp')).status,404)
  assert.equal((await post('open',{path:f.file},{Origin:'http://unrelated.example'})).status,403)
  assert.equal((await post('open',{browse:true},{'X-Avoidance-Local':'bad'})).status,403)
  const drop = fingerprint(f.file)
  assert.equal((await post('open',{drop:{...drop,name:'../Test Game.yyp'}})).status,400)
  assert.deepEqual(await (await post('open',{drop:{...drop,hash:'1'.repeat(64)}})).json(),{choices:[]})
  const dropped = await (await post('open',{drop})).json()
  assert.equal(dropped.file,findProject(f.file))
  assert.equal(dropped.project.gml.objects[0].name,'objPattern')
  assert.equal(picks,0)
  assert.deepEqual(await (await post('open',{browse:true})).json(),{cancelled:true})
  const opened = await (await post('open',{browse:true})).json()
  const { session, revision, project } = opened
  assert.equal(opened.file,findProject(f.file))
  const pack = await fetch(origin+'/local/pack?session='+session,{headers})
  assert.equal(unpackBase(new Uint8Array(await pack.arrayBuffer())).assets.native,true)
  obj(project).events.Step_0 = 'x -= 1;'
  assert.equal((await post('save',{session:'invalid',revision,project})).status,409)
  assert.equal((await post('save',{session,revision,project})).status,200)
  assert.equal((await post('save',{session,revision,project})).status,409)
  assert.equal((await post('close',{session})).status,200)
  assert.equal((await fetch(origin+'/local/pack?session='+session,{headers})).status,409)
})

function fingerprint(file) {
  const stat = statSync(file)
  return {name:'Test Game.yyp',size:stat.size,modified:Math.floor(stat.mtimeMs),hash:digest(readFileSync(file))}
}

test('file drops resolve exact matches and surface indistinguishable copies without guessing',async t => {
  const f = setup(t)
  const drop = fingerprint(f.file)
  const file = findProject(f.file)
  const other = join(f.root,'Test Game.yyp')
  writeFileSync(other,readFileSync(file))
  utimesSync(other,new Date(),new Date(drop.modified))
  const lookup = async name => { assert.equal(name,drop.name); return [file,file,other] }
  assert.deepEqual(await dropCandidates(drop,f.profile,lookup),[file,findProject(other)])
  assert.deepEqual(await dropCandidates({...drop,path:pathToFileURL(file).href},f.profile,lookup),[file])
  assert.deepEqual(await dropCandidates({...drop,modified:drop.modified+5000},f.profile,lookup),[])
  writeFileSync(other,text(other).replace('rmOne','rmTwo'))
  utimesSync(other,new Date(),new Date(drop.modified))
  assert.deepEqual(await dropCandidates(drop,f.profile,lookup),[file])
  await assert.rejects(dropCandidates({...drop,path:other},f.profile,lookup),/일치/)
  await assert.rejects(dropCandidates({...drop,name:'..\\Test Game.yyp'},f.profile,lookup),/유효/)
})
