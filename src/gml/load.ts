import baseURL from './assets/yoyoyo.zip?url'
import { unpackBase } from './resources.ts'
import type { GmlPack } from './resources'

let download: Promise<ArrayBuffer> | undefined
let cached: Promise<GmlPack> | undefined

let local: { session: string; token: string } | undefined

export function selectLocalProject(session?: string, token?: string) {
  local = session && token ? { session, token } : undefined
  cached = undefined
  download = undefined
}

async function requestBase(source = local) {
  for (let attempt = 0; ; attempt++) {
    let response: Response | undefined
    try {
      response = await fetch(source ? '/local/pack?session=' + encodeURIComponent(source.session) : baseURL, {
        headers: source ? { 'x-avoidance-local':source.token } : undefined,
        signal: AbortSignal.timeout(source ? 60_000 : 12_000),
      })
      if (!response.ok) throw new Error(`YoYoYo_test 엔진을 불러오지 못했습니다. HTTP ${response.status}`)
      const bytes = await response.arrayBuffer()
      if (bytes.byteLength < 22 || new DataView(bytes).getUint32(0) !== 0x504b0304) {
        throw new Error('YoYoYo_test 엔진 파일이 올바르지 않습니다.')
      }
      return bytes
    } catch (error) {
      if (attempt >= 1 || response && response.status >= 400 && response.status < 500 &&
          response.status !== 408 && response.status !== 429) throw error
      await new Promise(resolve => setTimeout(resolve, 350))
    }
  }
}

// One download per page. Give each worker a private transferable copy so
// terminating a worker never detaches the editor's buffer or forces a refetch.
function baseBytes() {
  const source = local
  return download ??= requestBase(source).catch(error => {
    if (local === source) download = undefined
    throw error
  })
}
export async function copyBaseBytes() {
  return (await baseBytes()).slice(0)
}

export function loadBase() {
  const source = local
  return cached ??= baseBytes().then(bytes => unpackBase(new Uint8Array(bytes))).catch(error => {
    if (local === source) { cached = undefined; download = undefined }
    throw error
  })
}
