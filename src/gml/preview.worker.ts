import { unpackBase } from './resources.ts'
import { diagnostic } from './values.ts'
import { Playback } from './playback.ts'
import { loadImages, WebRenderer } from './renderer.ts'
import { CanvasRenderer } from './canvasRenderer.ts'
import type { PreviewRenderer } from './renderer'
import type { WorkerReply, PreviewRequest } from './messages'

const port = globalThis as unknown as {
  onmessage: (e: MessageEvent<PreviewRequest | ArrayBuffer>) => void
  postMessage: (message: WorkerReply, transfer?: Transferable[]) => void
}
let provideBase: (bytes: ArrayBuffer) => void
const base = new Promise<ArrayBuffer>(resolve => { provideBase = resolve })
let latest = 0
let session: Promise<{ player: Playback; renderer: PreviewRenderer }> | undefined

async function initialize() {
  const pack = unpackBase(new Uint8Array(await base))
  const images = await loadImages(pack)
  const canvas = new OffscreenCanvas(800,608)
  const gl = canvas.getContext('webgl2', { alpha: false, antialias: false, preserveDrawingBuffer: true })
  const renderer = gl ? new WebRenderer(canvas, gl, images) : new CanvasRenderer(canvas, images)
  canvas.addEventListener('webglcontextlost', () => {
    session = undefined
    port.postMessage({ id: latest, kind: 'error', problem: diagnostic(new Error('그래픽 컨텍스트가 중단되었습니다. 다시 실행하세요.')) })
  })
  port.postMessage({ kind: 'initialized' })
  return { player: new Playback(pack.assets, renderer), renderer }
}

async function processRequest(message: PreviewRequest) {
  const id = latest = message.id
  let current: Playback | undefined
  try {
    const { player, renderer } = await (session ??= initialize())
    if (id !== latest) return
    current = player
    const before = player.rt
    player.start(message)
    let changed = before !== player.rt
    let last = performance.now()
    while (!player.done) {
      const deadline = performance.now() + 14
      do {
        player.advance(message)
        changed = true
      } while (!player.done && performance.now() < deadline)
      if (player.done) break
      if (performance.now() - last > 100) {
        last = performance.now()
        port.postMessage({ id, kind: 'progress', frame: player.rt.frame, progress: player.progress })
      }
      // Keep the worker responsive to newer code and scrub requests.
      await new Promise<void>(resolve => setTimeout(resolve, 0))
      if (id !== latest) return
    }
    const bitmap = changed ? renderer.canvas.transferToImageBitmap() : undefined
    port.postMessage({ id, kind: 'frame', state: { ...player.status(), symbols: message.load ? player.rt.symbols() : undefined }, bitmap, sounds: player.sounds }, bitmap ? [bitmap] : [])
  } catch (error) {
    if (latest !== id) return
    if (!current) session = undefined
    port.postMessage({ id, kind: 'error', problem: diagnostic(error, current?.rt?.frame) })
  }
}
port.onmessage = ({ data }) => {
  if (data instanceof ArrayBuffer) provideBase(data)
  else void processRequest(data)
}
port.postMessage({ kind: 'requestBase' })
