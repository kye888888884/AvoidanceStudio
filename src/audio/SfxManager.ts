export type SfxName = 'jump' | 'doubleJump' | 'shoot'

const soundFiles: Record<SfxName, string> = {
  jump: '/assets/audio/sndJump.wav',
  doubleJump: '/assets/audio/sndDJump.wav',
  shoot: '/assets/audio/sndShoot.wav',
}

export class SfxManager {
  private context: AudioContext | null = null
  private gain: GainNode | null = null
  private readonly buffers = new Map<SfxName, AudioBuffer>()
  private audioData: Promise<Partial<Record<SfxName, ArrayBuffer>>> | null = null
  private decodePromise: Promise<void> | null = null
  private volume = 0.7
  private muted = false
  onError: (message: string) => void = message => console.error(message)

  preload(): Promise<void> {
    if (!this.audioData) this.audioData = this.fetchFiles()
    return this.audioData.then(() => undefined)
  }

  private async fetchFiles(): Promise<Partial<Record<SfxName, ArrayBuffer>>> {
    const entries = Object.entries(soundFiles) as [SfxName, string][]
    const data: Partial<Record<SfxName, ArrayBuffer>> = {}
    await Promise.all(entries.map(async ([name, path]) => {
      try {
        const response = await fetch(path)
        if (!response.ok) throw new Error(`HTTP ${response.status}`)
        data[name] = await response.arrayBuffer()
      } catch (error) {
        this.onError(`효과음을 불러오지 못했습니다 (${path}): ${error instanceof Error ? error.message : String(error)}`)
      }
    }))
    return data
  }

  private getContext(): AudioContext {
    if (this.context) return this.context
    if (typeof window === 'undefined' || !window.AudioContext) {
      throw new Error('이 브라우저는 Web Audio API를 지원하지 않습니다.')
    }
    this.context = new window.AudioContext()
    this.gain = this.context.createGain()
    this.gain.connect(this.context.destination)
    this.updateGain()
    return this.context
  }

  async unlock(): Promise<void> {
    const context = this.getContext()
    if (context.state !== 'running') await context.resume()
    if (!this.decodePromise) this.decodePromise = this.decodeBuffers(context)
    await this.decodePromise
  }

  private async decodeBuffers(context: AudioContext): Promise<void> {
    const data = await (this.audioData ??= this.fetchFiles())
    await Promise.all(Object.entries(data).map(async ([name, bytes]) => {
      if (!bytes) return
      try {
        this.buffers.set(name as SfxName, await context.decodeAudioData(bytes.slice(0)))
      } catch (error) {
        this.onError(`효과음을 디코딩하지 못했습니다 (${soundFiles[name as SfxName]}): ${error instanceof Error ? error.message : String(error)}`)
      }
    }))
  }

  async play(name: SfxName): Promise<boolean> {
    if (this.muted || this.volume === 0) return false
    await this.unlock()
    const context = this.context
    const buffer = this.buffers.get(name)
    if (!context || !this.gain || !buffer) return false
    const source = context.createBufferSource()
    source.buffer = buffer
    source.connect(this.gain)
    source.onended = () => source.disconnect()
    source.start()
    return true
  }

  setVolume(volume: number) {
    if (!Number.isFinite(volume)) throw new Error('효과음 볼륨은 유한한 숫자여야 합니다.')
    this.volume = Math.max(0, Math.min(1, volume))
    this.updateGain()
  }

  setMuted(muted: boolean) {
    this.muted = muted
    this.updateGain()
  }

  private updateGain() {
    if (this.gain) this.gain.gain.value = this.muted ? 0 : this.volume
  }

  dispose() {
    if (this.context) void this.context.close()
    this.context = null
    this.gain = null
    this.buffers.clear()
    this.decodePromise = null
  }
}
