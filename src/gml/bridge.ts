import type { GmlInput, SoundEvent } from './runtime'
import type { GmlStatus, PreviewCode, PreviewReply, PreviewRequest, WorkerReply } from './messages'
import { emptyStatus } from './messages.ts'
import type { Diagnostic } from './values'

const keyCodes: Record<string, number> = {
  Backspace:8, Tab:9, Enter:13, NumpadEnter:13, Space:32, Escape:27, Pause:19,
  ArrowUp:38, ArrowLeft:37, ArrowRight:39, ArrowDown:40, Home:36, End:35, Delete:46,
  Insert:45, PageUp:33, PageDown:34, PrintScreen:44,
  ShiftLeft:160, ShiftRight:161, ControlLeft:162, ControlRight:163, AltLeft:164, AltRight:165,
  NumpadMultiply:106, NumpadAdd:107, NumpadSubtract:109, NumpadDecimal:110, NumpadDivide:111,
  Comma:188, Period:190, Slash:191, Backquote:192, Minus:189, Equal:187, Semicolon:186, Quote:222,
  BracketLeft:219, Backslash:220, BracketRight:221,
}
export function codeToKeys(code: string): number[] {
  if (/^Key[A-Z]$/.test(code) || /^Digit\d$/.test(code)) return [code.charCodeAt(code.length - 1)]
  if (/^F(?:[1-9]|1[012])$/.test(code)) return [111 + Number(code.slice(1))]
  if (/^Numpad\d$/.test(code)) return [96 + Number(code.slice(-1))]
  const id = keyCodes[code]
  return !id ? [] : id >= 160 && id <= 165 ? [id, 16 + Math.floor((id-160)/2)] : [id]
}
export class GmlBridge {
  private ctx: CanvasRenderingContext2D
  private worker?: Worker
  private startup: 'script' | 'base' | 'running' = 'script'
  private startupRetried = false
  private readBase: () => Promise<ArrayBuffer>
  private timeout?: ReturnType<typeof setTimeout>
  private seq = 0
  private busy = false
  private request?: PreviewRequest
  private queued = false
  private code?: PreviewCode
  private revision = 0
  private target = 0
  private input: GmlInput = {}
  private stopOnDeath = true
  private grace = 0
  private held = new Set<string>()
  private pressed = new Set<number>()
  private released = new Set<number>()
  private mouse?: GmlInput['mouse']
  private mousePressed = 0
  private mouseReleased = 0
  private teleport = false
  private revive = false
  private watch?: string
  private lastStatusTime = 0
  state = emptyStatus()
  onState: (status: GmlStatus) => void = () => {}
  onPresented: (status: GmlStatus, sounds: SoundEvent[]) => void = () => {}

  constructor(ctx: CanvasRenderingContext2D, readBase = async () => (await import('./load.ts')).copyBaseBytes()) {
    this.ctx = ctx
    this.readBase = readBase
  }
  private ensureWorker() {
    if (this.worker) return this.worker
    const worker = new Worker(new URL('./preview.worker.ts', import.meta.url), { type: 'module', name: 'YoYoYo · GML' })
    this.startup = 'script'
    worker.onmessage = ({ data }: MessageEvent<WorkerReply>) => {
      if (worker !== this.worker) {
        if (data.kind === 'frame') data.bitmap?.close()
        return
      }
      if (data.kind === 'requestBase') {
        if (this.startup !== 'script') return
        this.startup = 'base'
        this.watchdog()
        void this.readBase().then(bytes => {
          if (worker === this.worker) worker.postMessage(bytes, [bytes])
        }).catch(error => {
          if (worker === this.worker) this.fail('엔진 파일 로딩 실패 · ' + String(error), true)
        })
        return
      }
      this.startup = 'running'
      this.startupRetried = false
      if (data.kind === 'initialized') {
        this.watchdog()
        return
      }
      this.receive(data)
    }
    worker.onerror = event => {
      event.preventDefault()
      if (worker !== this.worker) return
      if (!event.message && this.retryScript()) return
      this.fail(event.message || '미리보기 워커를 시작할 수 없습니다.', true)
    }
    worker.onmessageerror = () => {
      if (this.worker === worker) this.fail('미리보기 결과를 읽지 못했습니다.', true)
    }
    this.worker = worker
    return worker
  }
  private retryScript() {
    // A failed script fetch raises an ErrorEvent without a message. Do not
    // rerun user code, retry a parse error, or restart a stalled tick.
    if (this.startup !== 'script' || this.startupRetried || !this.request?.load) return false
    this.startupRetried = true
    this.worker?.terminate()
    this.worker = undefined
    this.request = { ...this.request, id: ++this.seq }
    try {
      this.ensureWorker().postMessage(this.request)
      this.watchdog()
    } catch (error) { this.fail(String(error), true) }
    return true
  }
  private watchdog() {
    clearTimeout(this.timeout)
    this.timeout = setTimeout(() => {
      if (this.retryScript()) return
      this.fail(this.startup === 'running' ? '미리보기가 응답하지 않아 중단했습니다. 코드를 수정한 뒤 다시 실행하세요.'
        : '미리보기 엔진을 불러오는 시간이 초과됐습니다. 연결을 확인하고 다시 실행하세요.', true)
    }, this.startup === 'base' ? 35_000 : this.startup === 'script' ? 20_000 : this.state.phase === 'starting' ? 15_000 : 6500)
  }
  private fail(error: string | Diagnostic, terminate = false) {
    clearTimeout(this.timeout)
    this.busy = this.queued = false
    this.request = undefined
    if (terminate) {
      this.startupRetried = false
      this.seq++
      this.worker?.terminate()
      this.worker = undefined
    }
    const problem = typeof error === 'string' ? { path: '', line: 1, column: 1, message: error } : error
    this.state = { ...this.state, phase: 'error', problem, progress: undefined }
    this.onState(this.state)
  }
  private receive(reply: PreviewReply) {
    if (reply.id !== this.seq) {
      if (reply.kind === 'frame') reply.bitmap?.close()
      return
    }
    if (reply.kind === 'error') {
      this.fail(reply.problem)
      return
    }
    if (reply.kind === 'progress') {
      this.watchdog()
      this.state = { ...this.state, phase: 'seeking', progress: reply.progress }
      this.onState(this.state)
      return
    }
    clearTimeout(this.timeout)
    this.request = undefined
    this.busy = false
    if (reply.bitmap) {
      this.ctx.drawImage(reply.bitmap, 0, 0)
      reply.bitmap.close()
    }
    const previous = this.state
    reply.state.symbols ??= previous.symbols
    this.state = reply.state
    this.onPresented(reply.state, reply.sounds)
    const now = performance.now()
    if (previous.phase !== 'ready' || now - this.lastStatusTime > 140 || reply.state.dead !== previous.dead ||
        reply.state.subject !== previous.subject || reply.state.ended || reply.state.room !== previous.room) {
      this.lastStatusTime = now
      this.onState(reply.state)
    }
    if (this.queued && !this.busy && !(reply.state.dead && this.stopOnDeath)) this.send()
  }
  private send(load?: PreviewCode, seek = false, hot = false) {
    this.queued = false
    const keys = Array.from(new Set(Array.from(this.held).flatMap(codeToKeys)))
    const message: PreviewRequest = {
      id: ++this.seq, frame: this.target, load, revision: this.revision, hot, seek, watch: this.watch,
      input: { ...this.input, keys, pressed: Array.from(this.pressed), released: Array.from(this.released),
        mouse: this.mouse, teleport: this.teleport },
      stopOnDeath: this.stopOnDeath, grace: this.grace,
    }
    // Selecting a different inspector at a paused frame must not consume
    // edge-triggered input intended for the next tick.
    if (!seek && !load && message.frame > this.state.frame) {
      message.input.mousePressed = this.mousePressed
      message.input.mouseReleased = this.mouseReleased
      this.mousePressed = this.mouseReleased = 0
      message.input.revive = this.revive
      this.revive = false
      this.pressed.clear()
      this.released.clear()
      this.teleport = false
      this.grace = 0
    }
    this.busy = true
    this.request = message
    if (load || seek) {
      this.state = { ...this.state, phase: load ? 'starting' : 'seeking', progress: 0, problem: undefined }
      this.onState(this.state)
    }
    try {
      this.ensureWorker().postMessage(message)
      this.watchdog()
    } catch (error) { this.fail(String(error), true) }
  }
  setCode(code: PreviewCode, frame: number, hot: boolean) {
    this.code = code
    this.revision++
    if (!hot) this.revive = false
    this.target = frame
    this.send(code, false, hot && this.state.phase === 'ready')
  }
  seek(frame: number) {
    this.revive = false
    this.grace = 0
    this.target = frame
    this.send(!this.worker || this.state.phase === 'error' || this.request?.load ? this.code : undefined, true)
  }
  advance(frame: number, input: GmlInput, stopOnDeath: boolean) {
    this.target = frame
    this.input = input
    this.stopOnDeath = stopOnDeath
    if (this.state.phase === 'error' || this.state.ended) return
    if (this.busy) { this.queued ||= frame !== this.request?.frame; return }
    if (this.state.frame !== frame) this.send()
  }
  inspect(name: string) {
    this.watch = name
    if (this.state.phase === 'error') return
    if (this.busy) this.queued = true
    else this.send()
  }
  setKey(code: string, down: boolean) {
    if (this.held.has(code) === down) return
    if (down) this.held.add(code)
    else this.held.delete(code)
    const remaining = Array.from(this.held).flatMap(codeToKeys)
    for (const key of codeToKeys(code)) {
      if (down) this.pressed.add(key)
      else if (!remaining.includes(key)) this.released.add(key)
    }
  }
  clearKeys() {
    this.held.clear()
    this.pressed.clear()
    this.released.clear()
    if (this.mouse) this.mouse.buttons = 0
    this.mousePressed = this.mouseReleased = 0
    this.teleport = false
  }
  setMouse(x: number, y: number, buttons: number, teleport = false) {
    const before = this.mouse?.buttons ?? 0
    this.mousePressed |= buttons & ~before
    this.mouseReleased |= before & ~buttons
    this.mouse = { x, y, buttons }
    this.teleport ||= teleport
  }
  revivePlayer(ticks: number) {
    this.revive = true
    this.protect(ticks)
  }
  protect(ticks: number) { this.grace = Math.max(this.grace, ticks) }
  dispose() {
    this.seq++
    clearTimeout(this.timeout)
    this.worker?.terminate()
    this.worker = undefined
    this.queued = this.busy = this.revive = false
    this.clearKeys()
  }
}
