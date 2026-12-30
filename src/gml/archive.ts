import { copyBaseBytes } from './load.ts'
import type { TimelineProject } from '../types/timeline'

export type ArchiveRequest =
  | { action: 'export'; project: TimelineProject; audio: ArrayBuffer | null }
  | { action: 'import'; file: File }

async function run<T>(message: ArchiveRequest): Promise<T> {
  const base = await copyBaseBytes()
  const worker = new Worker(new URL('./archive.worker.ts',import.meta.url),{ type:'module', name:'YoYoYo · ZIP' })
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await new Promise<T>((resolve,reject) => {
      timer = setTimeout(() => reject(new Error('GameMaker 프로젝트 처리 시간이 초과되었습니다.')), 60_000)
      worker.onerror = event => {
        event.preventDefault()
        reject(new Error(event.message || '압축 파일을 처리하지 못했습니다.'))
      }
      worker.onmessageerror = () => reject(new Error('프로젝트를 전달하지 못했습니다.'))
      worker.onmessage = ({ data }) => data.error ? reject(new Error(data.error)) : resolve(data.result)
      // AudioTimeline.originalAudioData returns an independent copy.
      worker.postMessage({ ...message, base }, message.action === 'export' && message.audio ? [base, message.audio] : [base])
    })
  } finally {
    clearTimeout(timer)
    worker.terminate()
  }
}

export const openGameMaker = (file: File) => run<TimelineProject>({ action:'import',file })

export async function downloadGameMaker(project: TimelineProject, audio: ArrayBuffer | null) {
  if (project.bgmFile && !audio) throw new Error('저장된 BGM 로딩을 마친 후 다시 시도하세요.')
  const archive = await run<Blob>({ action:'export',project,audio })
  const url = URL.createObjectURL(archive)
  const link = document.createElement('a')
  link.href = url
  link.download = (project.title.replace(/[\\/:*?"<>|]/g,'_') || 'Avoidance') + '-GameMaker.zip'
  link.click()
  setTimeout(() => URL.revokeObjectURL(url),10000)
}
