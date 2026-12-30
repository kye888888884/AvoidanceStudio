import test from 'node:test'
import assert from 'node:assert/strict'
import { GmlBridge, codeToKeys } from '../src/gml/bridge.ts'
import { emptyStatus } from '../src/gml/messages.ts'
import { defaultGml } from '../src/gml/defaults.ts'

const source = { project:defaultGml(), bpm:120, seed:1 }
function setup(t, readBase) {
  const original = globalThis.Worker
  const workers = []
  const seen = []
  let closed = 0
  globalThis.Worker = class {
    messages = []
    constructor() { workers.push(this) }
    postMessage(message) { this.messages.push(message) }
    frame(index,extra = {}) {
      const { frame,id } = this.messages.at(index)
      this.onmessage({ data:{ kind:'frame', id, sounds:[],
        state:{ ...emptyStatus(),phase:'ready',frame,...extra }, bitmap:{ id, close:() => closed++ } } })
    }
    terminate() { this.stopped = true }
  }
  const bridge = new GmlBridge({ drawImage(bitmap) { seen.push(bitmap.id) } }, readBase)
  t.after(() => {
    bridge.dispose()
    if (original) globalThis.Worker = original
    else delete globalThis.Worker
  })
  bridge.setCode(source,0,false)
  return { bridge, workers, worker:workers[0], seen, closed:() => closed }
}

test('worker cancels obsolete seeks, releases stale bitmaps and coalesces busy ticks to the newest frame', t => {
  const { bridge, worker, seen, closed } = setup(t)
  bridge.seek(4500)
  bridge.seek(500)
  assert.equal(worker.messages[0].revision, 1)
  assert.deepEqual(worker.messages.map(m => m.revision), [1, 1, 1])
  worker.frame(0)
  worker.frame(1)
  assert.deepEqual(seen,[])
  assert.equal(closed(),2)
  worker.frame(2)
  assert.equal(bridge.state.frame,500)
  assert.equal(seen.length,1)
  bridge.advance(501,{},true)
  bridge.advance(502,{},true)
  bridge.advance(525,{},true)
  assert.equal(worker.messages.at(-1).frame,501)
  worker.frame(-1)
  assert.equal(worker.messages.at(-1).frame,525)
  worker.frame(-1)
  assert.equal(bridge.state.frame,525)
  bridge.dispose()
  worker.frame(-1)
  assert.equal(seen.length,3)
  assert.equal(closed(),6)
})

test('inspect requests preserve edge events, mouse teleport and temporary protection for a single tick', t => {
  const { bridge, worker } = setup(t)
  worker.frame(0)
  bridge.setKey('ShiftLeft',true)
  bridge.setKey('ShiftRight',true)
  bridge.setKey('ShiftLeft',false)
  bridge.setKey('KeyZ',true)
  bridge.setKey('KeyZ',false)
  bridge.setMouse(67,70,1,true)
  bridge.setMouse(67,70,0)
  bridge.revivePlayer(50)
  bridge.inspect('objWorld')
  worker.frame(-1)
  bridge.advance(1,{},true)
  const { input,grace } = worker.messages.at(-1)
  assert.deepEqual(input.keys,[161,16])
  assert.deepEqual(input.released,[160,90])
  assert.ok(input.pressed.includes(90))
  assert.equal(input.teleport,true)
  assert.equal(input.mousePressed,1)
  assert.equal(input.mouseReleased,1)
  assert.equal(input.mouse.buttons,0)
  assert.equal(input.revive,true)
  assert.equal(grace,50)
  worker.frame(-1)
  bridge.advance(2,{},true)
  assert.deepEqual(worker.messages.at(-1).input.pressed,[])
  assert.equal(worker.messages.at(-1).input.revive,false)
  assert.equal(worker.messages.at(-1).grace,0)
  assert.deepEqual(codeToKeys('Numpad2'),[98])
  assert.deepEqual(codeToKeys('F12'),[123])
})

test('worker crashes are recoverable and late messages from terminated workers cannot replace a new session', t => {
  const { bridge, worker, workers, seen } = setup(t)
  worker.onerror({ message:'worker failed', preventDefault() {} })
  assert.equal(bridge.state.phase,'error')
  assert.equal(worker.stopped,true)
  worker.frame(0)
  assert.equal(seen.length,0)
  bridge.seek(200)
  assert.equal(workers[1].messages[0].load,source)
  worker.onmessageerror()
  workers[1].frame(0)
  assert.equal(bridge.state.phase,'ready')
  assert.equal(bridge.state.frame,200)
  assert.equal(seen.length,1)
})

test('a missing worker script is retried once with the latest load, never after execution starts', async t => {
  const bytes = new ArrayBuffer(8)
  let copies = 0
  const { bridge, workers, worker } = setup(t, async () => { copies++; return bytes })
  bridge.seek(408)
  const failed = { preventDefault() {} }
  worker.onerror(failed)
  assert.equal(worker.stopped, true)
  const next = workers[1]
  assert.equal(next.messages[0].frame, 408)
  assert.equal(next.messages[0].load, source)
  worker.onmessage({ data:{ kind:'requestBase' } })
  next.onmessage({ data:{ kind:'requestBase' } })
  next.onmessage({ data:{ kind:'requestBase' } })
  await Promise.resolve()
  assert.equal(copies, 1)
  assert.equal(next.messages.at(-1), bytes)
  next.onmessage({ data:{ kind:'initialized' } })
  next.frame(0)
  assert.equal(bridge.state.phase, 'ready')
  next.onerror(failed)
  assert.equal(bridge.state.phase, 'error')
  assert.equal(workers.length, 2)
})

test('a persistent worker script failure stops after two attempts and a fresh request can recover', t => {
  const { bridge, workers } = setup(t)
  const failure = { preventDefault() {} }
  workers[0].onerror(failure)
  workers[1].onerror(failure)
  assert.equal(workers.length, 2)
  assert.equal(bridge.state.phase, 'error')
  bridge.seek(0)
  workers[2].frame(0)
  assert.equal(bridge.state.phase, 'ready')
})

test('closing or replacing a worker cancels its pending asset delivery', async t => {
  let complete
  const { bridge, worker } = setup(t, () => new Promise(resolve => { complete = resolve }))
  worker.onmessage({ data:{ kind:'requestBase' } })
  bridge.dispose()
  complete(new ArrayBuffer(8))
  await Promise.resolve()
  assert.equal(worker.messages.length, 1)
})
