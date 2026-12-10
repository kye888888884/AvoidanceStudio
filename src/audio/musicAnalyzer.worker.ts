import { MusicAnalyzer } from './MusicAnalyzer'

interface AnalyzeRequest {
  type: 'analyze'
  channels: ArrayBuffer[]
  sampleRate: number
  duration: number
}

type WorkerResponse =
  | { type: 'progress'; progress: number; stage: string }
  | { type: 'result'; analysis: Awaited<ReturnType<typeof MusicAnalyzer.analyzeChannels>> }
  | { type: 'error'; error: string }

interface AnalyzerWorkerScope {
  onmessage: ((event: MessageEvent<AnalyzeRequest>) => void) | null
  postMessage(message: WorkerResponse): void
}

const workerScope = self as unknown as AnalyzerWorkerScope

workerScope.onmessage = async event => {
  try {
    const channels = event.data.channels.map(channel => new Float32Array(channel))
    const analysis = await MusicAnalyzer.analyzeChannels(
      channels,
      event.data.sampleRate,
      event.data.duration,
      {
        onProgress: (progress, stage) => workerScope.postMessage({ type: 'progress', progress, stage }),
      },
    )
    workerScope.postMessage({ type: 'result', analysis })
  } catch (error) {
    workerScope.postMessage({
      type: 'error',
      error: error instanceof Error ? error.message : String(error),
    })
  }
}
