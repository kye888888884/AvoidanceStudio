import { unpackBase } from './resources.ts'
import { gameMakerArchive, gameMakerFiles } from './export.ts'
import { importGameMaker, MAX_ARCHIVE_BYTES } from './import.ts'
import type { ArchiveRequest } from './archive'

const port = globalThis as unknown as {
  onmessage: (event: MessageEvent<ArchiveRequest & { base: ArrayBuffer }>) => void
  postMessage: (payload: object) => void
}

port.onmessage = async ({ data }) => {
  try {
    const base = unpackBase(new Uint8Array(data.base))
    if (data.action === 'import') {
      if (data.file.size > MAX_ARCHIVE_BYTES) throw new Error('압축 파일 크기는 275MB를 넘을 수 없습니다.')
      const bytes = new Uint8Array(await data.file.arrayBuffer())
      port.postMessage({ result: importGameMaker(base,bytes) })
    } else {
      const bytes = gameMakerArchive(gameMakerFiles(base,data.project,data.audio))
      port.postMessage({ result: new Blob([bytes as Uint8Array<ArrayBuffer>],{ type:'application/zip' }) })
    }
  } catch (error) {
    port.postMessage({ error: error instanceof Error ? error.message : String(error) })
  }
}
