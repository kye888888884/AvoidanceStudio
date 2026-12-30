import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { createGmlProject, defaultGml } from '../src/gml/defaults.ts'
import { unpackBase, resolveProject } from '../src/gml/resources.ts'
import { GmlRuntime } from '../src/gml/runtime.ts'
import { ParseCache } from '../src/gml/vm.ts'
import { GmlFault, Method, Struct } from '../src/gml/values.ts'
import { contains } from '../src/gml/geometry.ts'

const { assets } = unpackBase(new Uint8Array(readFileSync(new URL('../src/gml/assets/yoyoyo.zip', import.meta.url))))
const cache = new ParseCache()
const play = (edits = {}, options = {}) => new GmlRuntime(assets, { ...defaultGml(), ...edits }, { cache, ...options })
const tick = (rt, count = 1, keys = [], invincible = false) => {
  for (let n = 0; n < count; n++) rt.tick({ keys, invincible }, false)
}
function sample(code, step = '', extra = {}) {
  return play({ objects: [{ name: 'objPattern', events: { Create_0: code, Step_0: step } }], ...extra })
}

test('loads registered YoYoYo resources only, including precise collision masks', () => {
  assert.equal(assets.objects.length, 81)
  assert.equal(assets.objects.reduce((count, o) => count + Object.keys(o.events).length, 0), 122)
  assert.equal(assets.sprites.filter(sp => sp.masks).length, 24)
  assert.equal(assets.sprites.find(sp => sp.name === 'sprCherry').masks.length, 2)
  assert.equal(assets.objects.find(o => o.name === 'objPlayer').events.Collision_objBlock, undefined)
  assert.equal(assets.rooms.at(-1).tiles.length, 84)
  const rt = play()
  const spike = rt.create(rt.id('objSpikeUp'), 0, 0, rt.layer('World'))
  assert.equal(contains(rt.box(spike), 1, 1), false)
  assert.equal(contains(rt.box(spike), 16, 16), true)
  assert.equal(rt.box(rt.player).bottom, 576)
})

test('every direct function name in the unmodified engine resolves to a registered builtin or script', () => {
  const rt = play({ room:'rInit', objects:[], instances:[] })
  const functions = new Set(rt.symbols().functions)
  const calls = new Set()
  const unresolved = new Set()
  for (const { path, ast } of rt.vm.sources.values()) {
    const pending = [ast]
    while (pending.length) {
      const item = pending.pop()
      if (item.kind === 'CallExpression' && item.callee.kind === 'Identifier') {
        const name = item.callee.name
        calls.add(name)
        if (!functions.has(name) && !(rt.vm.names[name] instanceof Method)) unresolved.add(path + ' · ' + name)
      }
      for (const child of Object.values(item)) if (child && typeof child === 'object') pending.push(child)
    }
  }
  assert.equal(rt.vm.sources.size, 180)
  assert.equal(calls.size, 135)
  assert.deepEqual([...unresolved], [])
})

test('all base rooms boot, including the rInit menu redirect and original instance code', () => {
  for (const { name } of assets.rooms) {
    const rt = play({ room: name, instances: [] })
    tick(rt, 20, [], true)
    assert.equal(rt.room.name, name === 'rInit' ? 'rTitle' : name)
    if (name === 'rTest') assert.deepEqual(rt.of('objSlideBlock').slice(0, 3).map(i => i.fields.slide), [0, 2, -2])
  }
})

test('original scripts create circle and polygon bursts, update motion and inherit outside-room cleanup', () => {
  const rt = play()
  assert.equal(rt.vm.macros.size, 13)
  assert.equal(rt.of('objCherry').length, 12)
  const first = rt.of('objPetal')[0]
  assert.equal(first.fields.direction, 0)
  tick(rt)
  assert.ok(Math.abs(first.fields.direction - 0.55) < 1e-8)
  assert.ok(first.fields.y < 184)
  assert.equal(rt.of('objPattern')[0].fields.t, 1)
  rt.writeField(first, 'x', -200)
  tick(rt)
  assert.equal(rt.targets(first.id).length, 0)
  tick(rt, 198, [], true)
  assert.equal(rt.of('objCherry').filter(i => i.fields.object_index === rt.id('objCherry')).length, 30)
  assert.equal(rt.global.time, 4)
  assert.equal(rt.frame, 200)
})

test('original controls, double jump, release, shooting, death, save and restart', () => {
  const rt = play()
  tick(rt, 1, [39, 16, 90])
  assert.equal(rt.player.fields.x, 403)
  assert.equal(rt.player.fields.vspeed, -8.1)
  assert.deepEqual(rt.sounds.map(s => s.name), ['sndJump', 'sndShoot'])
  assert.equal(rt.of('objBullet').length, 1)
  tick(rt)
  assert.ok(Math.abs(rt.player.fields.vspeed + 3.245) < 1e-5)
  tick(rt, 1, [16])
  assert.equal(rt.player.fields.djump, 0)
  tick(rt, 1, [81])
  assert.equal(rt.player, undefined)
  assert.equal(rt.global.deaths, 1)
  assert.equal(rt.of('objGameOver').length, 1)
  tick(rt)
  assert.equal(rt.of('objBlood').length, 40)
  tick(rt, 1, [82])
  assert.equal(rt.player.fields.x, 400)
  assert.equal(rt.of('objGameOver').length, 0)
  assert.equal(rt.global.deaths, 1)
})

test('a real collision with a child of objPlayerKiller kills exactly once, invincibility is optional', () => {
  const rt = play()
  rt.create(rt.id('objPetal'), 400, 566, rt.layer('World'))
  tick(rt, 1, [], true)
  assert.ok(rt.player)
  tick(rt)
  assert.equal(rt.global.deaths, 1)
  assert.equal(rt.player, undefined)
  tick(rt, 25)
  assert.equal(rt.of('objBloodEmitter').length, 0)
})

test('GML arrays, function defaults, static variables, structs, constructors, macros and nested with', () => {
  const rt = sample(`var a;
    a[2] = 7;
    total = a[0] + a[2];
    state = new Counter(4);
    state.inc();
    with (objBlock) { with (other) { total += 1; } }
    alarm[0] = 3;
    global.list = [1, 2];
    array_push(global.list, 3);`, 'sum = sequence();', {
    scripts: [{ name: 'helpers', code: `#macro ONE 1
      function Counter(v) constructor { n = v; inc = function() { n += ONE; }; }
      function sequence(k = 2) { static n = 0; n += k; return n; }` }],
  })
  tick(rt, 3)
  const p = rt.of('objPattern')[0].fields
  assert.equal(p.total, 91)
  assert.ok(p.state instanceof Struct)
  assert.equal(p.state.fields.n, 5)
  assert.equal(p.sum, 6)
  assert.deepEqual(rt.global.list, [1,2,3])
})

test('bad code reports source location, recursive execution and resource usage are bounded', () => {
  assert.throws(() => sample('a = 1;\nvar missing = ;'), e => e instanceof GmlFault && e.diagnostic.line === 2)
  assert.throws(() => sample('while (true) {}'), /실행 한도/)
  assert.throws(() => sample('array_create(900000);'), /배열 범위/)
  assert.throws(() => sample('doSomethingMissing();'), /doSomethingMissing/)
  assert.throws(() => sample('global.foo = window.location;'), /window/)
  assert.throws(() => sample('test = 0;', '', { scripts: [{ name: 'bad', code: 'function rec() {rec();} rec();' }] }), /호출 깊이/)
  assert.throws(() => resolveProject(assets, { ...defaultGml(), objects: [{ name: 'objLoop', parent: 'objLoop', events: {} }] }), /순환/)
})

test('particle types, emitter stream, manual updates, deterministic motion and cleanup', () => {
  const src = `ps = part_system_create();
    pt = part_type_create();
    part_type_life(pt, 4, 4);
    part_type_shape(pt, pt_shape_flare);
    part_type_speed(pt, 2, 2, 0, 0);
    part_type_direction(pt, 90, 90, 0, 0);
    part_type_colour2(pt, c_red, c_yellow);
    part_type_alpha2(pt, 1, 0);
    em = part_emitter_create(ps);
    part_emitter_region(ps, em, 0, 0, 0, 0, ps_shape_rectangle, ps_distr_linear);
    part_emitter_stream(ps, em, pt, 2);`
  const rt = sample(src, `if (studio_frame == 5) part_emitter_destroy(ps, em);`)
  tick(rt, 4)
  assert.equal(rt.particles.count, 8)
  const particles = Array.from(rt.particles.state.systems.values())[0].particles
  assert.equal(particles[0].y, -6)
  tick(rt, 4)
  assert.equal(rt.particles.count, 0)
  const preset = sample('ps = part_system_create(ParticleSystem1); part_system_automatic_update(ps, false);', 'part_system_update(ps);')
  tick(preset, 5)
  assert.equal(preset.particles.count, 5)
})

test('draw callbacks execute during seeks and surface, shader and blend state stay isolated', () => {
  const calls = []
  const sink = {
    prepare() {}, surface() {}, release() {}, clear() {}, flush() {},
    triangles(texture, vertices, p) { calls.push([p.target, p.shader, texture, vertices.length]) },
  }
  const rt = play({
    shaders: [{ name: 'shTest', vertex: '', fragment: 'uniform float u_time;' }],
    objects: [{ name: 'objPattern', events: {
      Create_0: 'surf = surface_create(32, 32); n = 0;',
      Draw_0: `n++; surface_set_target(surf);
        draw_clear_alpha(c_black, 0);
        draw_rectangle(0, 0, 30, 30, false);
        surface_reset_target();
        shader_set(shTest);
        shader_set_uniform_f(shader_get_uniform(shTest, "u_time"), studio_time);
        draw_surface(surf, x, y);
        shader_reset();`,
    } }],
  }, { renderer: sink })
  tick(rt, 2)
  assert.equal(rt.of('objPattern')[0].fields.n, 3)
  assert.equal(calls.filter(c => c[0] === 1).length, 3)
  assert.equal(calls.filter(c => c[1] === rt.id('shTest')).length, 1)
  assert.deepEqual(rt.draw.pipeline.uniforms.get(rt.id('shTest')).get('u_time'), [0.04])
})

test('seek checkpoints restore variable aliases, RNG, instance references, frame timing and particles', async () => {
  const { Playback } = await import('../src/gml/playback.ts')
  const player = new Playback(assets)
  const project = defaultGml()
  project.objects[0].events.Create_0 += '\na = { n: 1 }; b = a; a.loop = a; ps = part_system_create(ParticleSystem1);'
  project.objects[0].events.Step_0 += '\na.n += random(1);'
  const stepTo = (frame, load) => {
    const req = { frame, seek: true, input: {}, grace: 0, load }
    player.start(req)
    while (!player.done) player.advance(req)
    const self = player.rt.of('objPattern')[0].fields
    assert.equal(self.a.loop, undefined)
    assert.equal(self.a, self.a.fields.loop)
    assert.equal(self.a, self.b)
    return [self.a.fields.n, player.rt.global.time, player.rt.rng.snapshot(), player.rt.particles.count,
      player.rt.of('objCherry').map(i => [i.id, i.fields.x, i.fields.y])]
  }
  const expected = stepTo(242, { project, seed: 333, bpm: 120 })
  assert.ok(player.checkpoints.count >= 3)
  stepTo(120)
  assert.deepEqual(stepTo(242), expected)
  stepTo(0)
  assert.deepEqual(stepTo(242), expected)
})

test('live changes to Step keep existing state, invalid edits do not replace good event handlers', () => {
  const rt = play()
  tick(rt, 5, [39])
  const after = rt.player.fields.x
  const proj = defaultGml()
  proj.objects[0].events.Step_0 = 't += 10;'
  assert.equal(rt.patchEvents(proj), true)
  tick(rt)
  assert.equal(rt.of('objPattern')[0].fields.t, 15)
  assert.equal(rt.player.fields.x, after)
  const invalid = defaultGml()
  invalid.objects[0].events.Step_0 = 't += ;'
  assert.throws(() => rt.patchEvents(invalid), GmlFault)
  tick(rt)
  assert.equal(rt.of('objPattern')[0].fields.t, 25)
  assert.equal(rt.patchEvents({ ...proj, room: 'rSample01' }), false)
})

test('continue in place starts the real player with grace and leaves pattern variables, positions and clock intact', async () => {
  const { Playback } = await import('../src/gml/playback.ts')
  const player = new Playback(assets)
  const until = (frame,input,opts = {}) => {
    const req = { frame, input, grace:0, stopOnDeath:true, ...opts }
    player.start(req)
    while (!player.done) player.advance(req)
  }
  until(0,{}, { load:{ project:defaultGml(),bpm:100,seed:12 } })
  until(12,{ keys:[39] })
  const { rt } = player
  const x = rt.player.fields.x
  assert.ok(x > 421)
  const pattern = rt.of('objPattern')[0]
  until(16,{ keys:[81] })
  assert.equal(player.status().dead,true)
  assert.equal(rt.frame,13)
  assert.equal(rt.state.lastPlayer.x,x)
  rt.create(rt.id('objPetal'), x, 566, rt.layer('World'))
  until(16,{ keys:[], revive:true, invincible:false },{ grace:3 })
  assert.equal(player.status().dead,false)
  assert.equal(rt.player.fields.x,x)
  assert.equal(rt.player.fields.jump,8.5)
  assert.equal(rt.of('objPattern')[0],pattern)
  assert.equal(pattern.fields.t,16)
  assert.equal(rt.global.deaths,1)
  assert.equal(rt.global.debugNoDeath,1)
  until(17,{ keys:[], invincible:false })
  assert.equal(rt.global.debugNoDeath,0)
  assert.equal(player.status().dead,true)
  assert.equal(rt.global.deaths,2)
})

test('room dimensions and beat are available in scripts and constructors, large template expansion fails before allocation', () => {
  const project = defaultGml()
  project.scripts.push({ name:'scrCheck', code:`global.mid = room_width / 2;
    function Meter() constructor { now = studio_beat; }` })
  project.objects[0].events.Step_0 = 'meter = new Meter(); rgb = #23a7f9;'
  const rt = play(project,{ bpm:120,offset:0.12 })
  assert.equal(rt.global.mid,400)
  tick(rt,11)
  const f = rt.of('objPattern')[0].fields
  assert.ok(Math.abs(f.meter.fields.now - 0.2) < 1e-10)
  assert.equal(f.rgb,0xf9a723)
  assert.throws(() => sample('msg = string(string_repeat("{0}", 12000),string_repeat("a",12000));'),/문자열/)
})

test('seeks in both directions use a pre-target checkpoint without losing deterministic state', async () => {
  const { Playback } = await import('../src/gml/playback.ts')
  const player = new Playback(assets)
  const seek = (frame,load) => {
    const req = { frame,seek:true,input:{},grace:0,load }
    player.start(req)
    const from = player.rt.frame
    while (!player.done) player.advance(req)
    return from
  }
  seek(247,{ project:defaultGml(),seed:100,bpm:100 })
  const expected = player.status()
  assert.equal(seek(100),99)
  assert.equal(seek(200),199)
  assert.equal(seek(247),246)
  assert.deepEqual(player.status(),expected)
})

test('variable_clone preserves cycles, references, method owners and shallow depth', () => {
  const rt = sample(`a = { n: 3, values: [1], get: function() { return n; } };
    a.loop = a;
    b = variable_clone(a);
    shallow = variable_clone(a, 0);
    b.n = 9;
    b.values[0] = 7;
    answer = b.get() * 10 + a.get();`)
  const f = rt.of('objPattern')[0].fields
  assert.equal(f.answer,93)
  assert.equal(f.a.fields.values[0],1)
  assert.equal(f.b.fields.loop,f.b)
  assert.equal(f.shallow.fields.values,f.a.fields.values)
})

test('call_later uses frame clock, cancellation and repeat are stable across checkpoint restore', async () => {
  const { Playback } = await import('../src/gml/playback.ts')
  const player = new Playback(assets)
  const project = defaultGml()
  project.objects[0].events = {
    Create_0: `hits = 0;
      timer = call_later(10, time_source_units_frames, function() { hits++; }, true);
      call_later(2.5, time_source_units_seconds, function() { call_cancel(timer); });`,
  }
  function to(frame,load) {
    const req = { frame,seek:true,grace:0,input:{},load }
    player.start(req)
    while (!player.done) player.advance(req)
    return player.rt.of('objPattern')[0].fields.hits
  }
  assert.equal(to(140,{ project,seed:1,bpm:150 }),12)
  assert.equal(player.rt.state.timers.size,0)
  assert.equal(to(103),10)
  assert.equal(to(126),12)
  assert.equal(player.rt.state.timers.size,0)
})

test('particle streams support per-axis size, delayed start and intervals in seconds or frames', () => {
  const rt = sample(`ps = part_system_create();
    pt = part_type_create();
    part_type_size_x(pt,2,2,-0.1,0);
    part_type_size_y(pt,1,1,0.2,0);
    em = part_emitter_create(ps);
    part_emitter_interval(ps,em,0.06,0.06,time_source_units_seconds);
    part_emitter_delay(ps,em,2,2,time_source_units_frames);
    part_emitter_stream(ps,em,pt,2);`)
  tick(rt,2)
  assert.equal(rt.particles.count,0)
  tick(rt,2)
  assert.equal(rt.particles.count,2)
  const { particles } = rt.particles.state.systems.values().next().value
  assert.equal(particles[0].size,1.9)
  assert.equal(particles[0].sizeY,1.2)
  tick(rt,2)
  assert.equal(rt.particles.count,4)
})

test('documented blank, frame-based and BPM examples run at the advertised ticks', () => {
  const guide = readFileSync(new URL('../docs/GML_PREVIEW.md',import.meta.url),'utf8')
  const [create,step,beat] = [...guide.matchAll(/\x60{3}gml\r?\n([\s\S]+?)\x60{3}/g)].map(m => m[1])
  const { gml } = createGmlProject('Empty','blank')
  const empty = play(gml)
  assert.equal(empty.hazards,0)
  assert.ok(empty.player)
  assert.equal(empty.of('objPattern').length,1)
  gml.objects[0].events = { Create_0:create, Step_0:step }
  const rt = play(gml)
  tick(rt,11)
  assert.equal(rt.hazards,0)
  tick(rt)
  assert.equal(rt.hazards,16)
  gml.objects[0].events = { Create_0:'last_beat = -1;', Step_0:beat }
  const sync = play(gml,{ bpm:120,offset:0.1 })
  tick(sync,4)
  assert.equal(sync.hazards,0)
  tick(sync)
  assert.equal(sync.hazards,12)
  tick(sync,25)
  assert.equal(sync.hazards,24)
})

test('voice duration uses the packaged WAV, while BGM uses the uploaded track or virtual timeline', () => {
  assert.equal(assets.soundLengths.filter(n => n > 0).length, 11)
  const rt = sample(`
    clip = audio_play_sound(sndJump, 0, false);
    ms = audio_sound_length(sndJump);
    voice_len = audio_sound_length(clip);
    bgm_len = audio_sound_length(musGuyRock);
  `, `
    active = audio_is_playing(sndJump);
    at = audio_sound_get_track_position(clip);
    bgm_at = audio_sound_get_track_position(musGuyRock);
  `)
  const f = rt.of('objPattern')[0].fields
  assert.equal(f.ms, 13312 / 88200)
  assert.equal(f.voice_len, f.ms)
  assert.equal(f.bgm_len, 90)
  tick(rt, 7)
  assert.equal(f.active, 1)
  assert.ok(Math.abs(f.at - 0.14) < 1e-10)
  tick(rt)
  assert.equal(f.active, 0)
  assert.equal(f.bgm_at, 0.16)
  assert.equal(rt.sounds.length, 0)
  const music = play({ objects: [{ name:'objPattern', events: { Create_0:'len = audio_sound_length(musGuyRock);' } }] },
    { musicDuration: 23.5 })
  assert.equal(music.of('objPattern')[0].fields.len, 23.5)
})

test('paused, faded and looped voices update once per tick and survive seeks without duplicate triggers', async () => {
  const { Playback } = await import('../src/gml/playback.ts')
  const player = new Playback(assets)
  const project = defaultGml()
  project.objects = [{ name: 'objPattern', events: {
    Create_0: `clip = audio_play_sound(sndJump, 0, true, 1, 0.02, 2);
               audio_sound_gain(clip, 0.25, 60);`,
    Step_0: `if (studio_frame == 2) audio_pause_sound(clip);
             if (studio_frame == 4) audio_resume_sound(clip);
             if (studio_frame == 6) {
               audio_sound_pitch(clip, 1);
               audio_sound_set_track_position(clip, 0.03);
             }
             if (studio_frame == 105) audio_stop_sound(clip);
             pos = audio_sound_get_track_position(clip);
             gain = audio_sound_get_gain(clip);
             paused = audio_is_paused(sndJump);`,
  } }]
  const go = (frame, seek = false, load) => {
    const req = { frame, seek, input:{ invincible: true }, grace:0, load }
    player.start(req)
    while (!player.done) player.advance(req)
    return player.rt.of('objPattern')[0].fields
  }
  assert.equal(go(1, false, { project, bpm:140, seed:42 }).gain, 0.75)
  assert.equal(go(2).paused, 1)
  assert.equal(player.sounds.length, 0)
  assert.ok(Math.abs(go(3).pos - 0.1) < 1e-10)
  assert.equal(go(4).paused, 0)
  assert.equal(go(5).gain, 0.25)
  assert.equal(go(6).pos, 0.03)
  assert.equal(player.sounds[0].pitch, 1)
  assert.equal(player.sounds[0].revision, 1)
  const before = go(102).pos
  assert.ok(before > 0 && before < 0.151)
  assert.equal(player.sounds.length, 1)
  assert.equal(go(105).pos, 0)
  assert.equal(player.sounds.length, 0)
  assert.equal(go(102, true).pos, before)
  assert.equal(player.sounds.length, 1)
  assert.equal(player.sounds[0].offset, before)
})

test('surface copies clip to both buffers, texture handles expire and generated sprites expose bounds', () => {
  const copies = []
  const renderer = {
    prepare() {}, surface() {}, release() {}, clear() {}, flush() {}, triangles() {},
    copy(...args) { copies.push(args) },
  }
  const rt = play({ objects: [{name: 'objPattern', events: {
    Create_0: `src = surface_create(8, 8);
      dst = surface_create(16, 16);
      tex = surface_get_texture(dst);
      surface_resize(dst, 32, 64);
      tex_w = texture_get_texel_width(tex);
      tex_h = texture_get_texel_height(tex);
      bounds_uv = texture_get_uvs(tex);
      surface_copy(dst, -2, -3, src);
      surface_copy_part(dst, 26, 60, src, 3, 1, 20, 20);
      clip = sprite_create_from_surface(dst, 4, 1, 18, 24, false, false, 3, 6);
      sprite_index = clip;
      dims = [sprite_width, sprite_height, sprite_get_width(clip), sprite_get_height(clip),
              sprite_get_xoffset(clip), sprite_get_yoffset(clip), sprite_get_number(clip)];
      box = [bbox_left, bbox_top, bbox_right, bbox_bottom];`,
    Step_0: `if (studio_frame == 1) {
        sprite_delete(clip); surface_free(src); surface_free(dst);
        still_exists = sprite_exists(clip);
      }`,
  } }] }, { renderer })
  const f = rt.of('objPattern')[0].fields
  assert.deepEqual(copies, [[2, 0, 0, 1, 2, 3, 6, 5], [2, 26, 60, 1, 3, 1, 5, 4], [3, 0, 0, 2, 4, 1, 18, 24]])
  assert.deepEqual(f.bounds_uv, [0, 0, 1, 1])
  assert.equal(f.tex_w, 1/32)
  assert.equal(f.tex_h, 1/64)
  assert.deepEqual(f.dims, [18, 24, 18, 24, 3, 6, 1])
  assert.deepEqual(f.box, [397, 178, 414, 201])
  assert.equal(rt.draw.snapshotSafe, false)
  tick(rt)
  assert.equal(f.still_exists, 0)
  assert.equal(rt.draw.state.textures.size, 0)
  assert.equal(rt.draw.snapshotSafe, true)
  assert.throws(() => sample('s = surface_create(1,1); surface_resize(s,5000,64);'), /서피스/)
  assert.throws(() => sample('s = surface_create(1,1); h = surface_get_texture(s); surface_free(s); t = texture_get_uvs(h);'), /텍스처/)
})

test('short-lived surface textures are released and rEnd keeps its two tile depths', () => {
  const rt = sample('repeat (4250) { var s = surface_create(1, 1); tex = surface_get_texture(s); surface_free(s); }')
  assert.equal(rt.draw.state.textureIds.size, 0)
  assert.equal(rt.draw.state.textures.size, 0)
  assert.deepEqual(assets.rooms.find(r => r.name === 'rEnd').tileDepths, [400, 500])
})

test('direct-room startup uses real autosave and exposes selected music to subsequent Room Start handlers', () => {
  const rt = play({ objects: [{ name:'objPattern', events: {
    Other_4: 'song = global.currentMusicID; handle = global.currentMusic; len = audio_sound_length(handle);',
    Step_0: 'position = audio_sound_get_track_position(handle);',
  } }] }, { musicDuration:12.5 })
  const fields = rt.of('objPattern')[0].fields
  assert.equal(rt.global.autosave, 0)
  assert.equal(rt.global.startRoom, rt.id('rAvoidance'))
  assert.equal(rt.global.saveRoom, 'rAvoidance')
  assert.equal(rt.global.savePlayerX, 400)
  // objPlayerStart creates at y + 23. Gravity settles the player one pixel later.
  assert.equal(rt.global.savePlayerY, 567)
  assert.equal(fields.song, rt.id('musGuyRock'))
  assert.equal(fields.len, 12.5)
  tick(rt, 10)
  assert.ok(Math.abs(fields.position - 0.2) < 1e-10)
})

test('cancelled initial seeks reuse the current revision and a new edit still starts clean', async () => {
  const { Playback } = await import('../src/gml/playback.ts')
  const player = new Playback(assets)
  const project = defaultGml()
  const req = { frame:4500, revision:1, load:{ project, seed:73, bpm:100 }, input:{}, grace:0 }
  player.start(req)
  const initial = player.rt
  for (let n = 0; n < 140; n++) player.advance(req)
  const newer = { ...req, seek:true, frame:600 }
  player.start(newer)
  assert.equal(player.rt, initial)
  assert.equal(player.rt.frame, 140)
  const earlier = { ...newer, frame:100 }
  player.start(earlier)
  assert.equal(player.rt.frame, 99)
  player.advance(earlier)
  assert.equal(player.rt.of('objPattern')[0].fields.t, 100)
  const modified = defaultGml()
  modified.objects[0].events.Step_0 = 't += 3;'
  const edited = { ...earlier, revision:2, load:{ ...req.load, project:modified }, frame:1 }
  player.start(edited)
  assert.notEqual(player.rt, initial)
  assert.equal(player.rt.frame, 0)
  player.advance(edited)
  assert.equal(player.rt.of('objPattern')[0].fields.t, 3)
})
