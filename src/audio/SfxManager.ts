import type { SoundEvent } from '../gml/audio'

interface EngineChannel {
  state: SoundEvent
  source?: AudioBufferSourceNode
  volume?: GainNode
}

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
  private readonly engineBuffers = new Map<string, Promise<AudioBuffer>>()
  private readonly channels = new Map<number, EngineChannel>()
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

  async unlock(legacy = true): Promise<void> {
    const context = this.getContext()
    if (context.state !== 'running') await context.resume()
    if (!legacy) return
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

  // Each presented frame carries the current voices. Do not replay every
  // skipped tick after a scrub, or restart a looping effect on every frame.
  syncEngine(sounds: SoundEvent[], rate = 1) {
    if (!sounds.length && !this.channels.size) return
    const active = new Set(sounds.map(s => s.id))
    for (const [id, channel] of this.channels) if (!active.has(id)) this.stopChannel(id, channel)
    for (const sound of sounds) {
      if (!/^snd\w+$/.test(sound.name)) continue
      const state = rate === 1 ? sound : { ...sound, pitch: sound.pitch * rate }
      const channel = this.channels.get(state.id)
      if (channel && channel.state.name === state.name && channel.state.revision === state.revision) {
        if (channel.volume && state.gain !== channel.state.gain) channel.volume.gain.value = state.gain
        if (channel.source && state.pitch !== channel.state.pitch) channel.source.playbackRate.value = state.pitch
        channel.state = state
        continue
      }
      if (channel) this.stopChannel(state.id, channel)
      if (this.muted || this.volume === 0) continue
      const next: EngineChannel = { state }
      this.channels.set(state.id, next)
      void this.startChannel(next).catch(error => {
        if (this.channels.get(state.id) === next) this.onError('엔진 효과음 재생 실패 · ' + String(error))
      })
    }
  }

  private stopChannel(id: number, channel: EngineChannel) {
    this.channels.delete(id)
    channel.source?.stop()
    channel.source?.disconnect()
    channel.volume?.disconnect()
  }

  pauseEngine(allowDeathSound = false) {
    for (const [id, channel] of this.channels) {
      if (!allowDeathSound || channel.state.name !== 'sndDeath' || channel.state.loop) this.stopChannel(id, channel)
    }
  }

  private async startChannel(channel: EngineChannel) {
    const { id, name } = channel.state
    const context = this.getContext()
    if (context.state !== 'running') await context.resume()
    if (this.channels.get(id) !== channel) return
    let promise = this.engineBuffers.get(name)
    if (!promise) {
      promise = import('../gml/load').then(async ({ loadBase }) => {
        const bytes = (await loadBase()).files['sounds/' + name + '/' + name]
        if (!bytes) throw new Error('엔진 효과음을 찾을 수 없습니다. ' + name)
        return context.decodeAudioData(bytes.slice().buffer)
      })
      this.engineBuffers.set(name, promise)
      void promise.catch(() => {
        if (this.engineBuffers.get(name) === promise) this.engineBuffers.delete(name)
      })
    }
    const buffer = await promise
    if (context !== this.context || !this.gain || this.channels.get(id) !== channel) return
    const { gain, pitch, loop, offset } = channel.state
    const source = context.createBufferSource()
    source.buffer = buffer
    source.playbackRate.value = pitch
    source.loop = loop
    const volume = context.createGain()
    volume.gain.value = gain
    source.connect(volume)
    volume.connect(this.gain)
    source.onended = () => {
      source.disconnect()
      volume.disconnect()
      channel.source = channel.volume = undefined
    }
    source.start(0, offset)
    channel.source = source
    channel.volume = volume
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
    this.pauseEngine()
    if (this.context) void this.context.close()
    this.context = null
    this.gain = null
    this.buffers.clear()
    this.engineBuffers.clear()
    this.decodePromise = null
  }
}
