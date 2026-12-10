import type { MusicAnalysis } from './MusicAnalyzer'

export type AudioLoadPhase = 'idle' | 'decoding' | 'analyzing' | 'ready'
export interface AudioLoadStatus {
  loadPhase: AudioLoadPhase
  analyzeProgress: number
  analyzeStage: string
}

export interface AudioLoopRange {
  startSec: number
  endSec: number
}

interface CachedAudio {
  buffer: AudioBuffer
  originalAudio: ArrayBuffer
  peaks: number[]
}

const decodedAudioCache = new Map<string, CachedAudio>()

export class AudioTimeline {
  static clearDecodedCache() {
    decodedAudioCache.clear()
  }

  private context: AudioContext | null = null
  private gainNode: GainNode | null = null
  private buffer: AudioBuffer | null = null
  private originalAudio: ArrayBuffer | null = null
  private source: AudioBufferSourceNode | null = null
  private position = 0
  private startedAt = 0
  private playing = false
  private rate = 1
  private volume = 1
  private loopRange: AudioLoopRange | null = null
  private loadToken = 0
  private listeners = new Set<(status: AudioLoadStatus) => void>()
  loadPhase: AudioLoadPhase = 'idle'
  analyzeProgress = 0
  analyzeStage = ''
  virtualDuration = 25
  peaks: number[] = []
  musicAnalysis: MusicAnalysis | null = null
  filename = ''

  get duration() { return Math.max(this.virtualDuration, this.buffer?.duration ?? 0) }
  get audioDuration() { return this.buffer?.duration ?? 0 }
  get hasAudio() { return this.buffer !== null }
  get decodedBuffer() { return this.buffer }
  get originalAudioData() { return this.originalAudio?.slice(0) ?? null }
  get loadStatus(): AudioLoadStatus {
    return { loadPhase: this.loadPhase, analyzeProgress: this.analyzeProgress, analyzeStage: this.analyzeStage }
  }
  get currentTime() {
    if (!this.playing) return this.position
    const now = this.context?.currentTime ?? performance.now() / 1000
    const elapsedTime = this.position + (now - this.startedAt) * this.rate
    if (this.loopRange && elapsedTime >= this.loopRange.endSec) {
      const length = this.loopRange.endSec - this.loopRange.startSec
      return this.loopRange.startSec + (elapsedTime - this.loopRange.startSec) % length
    }
    return Math.min(this.duration, elapsedTime)
  }

  beginLoading(filename = '') {
    this.loadToken++
    this.stop()
    this.buffer = null
    this.originalAudio = null
    this.filename = filename
    this.peaks = []
    this.musicAnalysis = null
    this.setLoadStatus('decoding', 0, 'BGM 로딩')
  }

  subscribe(listener: (status: AudioLoadStatus) => void) {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  private setLoadStatus(loadPhase: AudioLoadPhase, analyzeProgress: number, analyzeStage: string) {
    this.loadPhase = loadPhase
    this.analyzeProgress = Math.max(0, Math.min(100, analyzeProgress))
    this.analyzeStage = analyzeStage
    const status = this.loadStatus
    for (const listener of this.listeners) listener(status)
  }

  setVolume(volume: number) {
    this.volume = Math.max(0, Math.min(1, volume))
    if (this.gainNode) this.gainNode.gain.value = this.volume
  }

  async setLoopRange(range: AudioLoopRange | null) {
    const wasPlaying = this.playing
    if (wasPlaying) this.pause()
    this.loopRange = range && Number.isFinite(range.startSec) && Number.isFinite(range.endSec) &&
      range.startSec >= 0 && range.endSec > range.startSec
      ? { startSec: range.startSec, endSec: Math.min(range.endSec, this.duration) }
      : null
    if (this.loopRange && this.loopRange.endSec <= this.loopRange.startSec) this.loopRange = null
    if (this.loopRange && (this.position < this.loopRange.startSec || this.position >= this.loopRange.endSec)) {
      this.position = this.loopRange.startSec
    }
    if (wasPlaying) await this.play()
  }

  private ensureGainNode(context: AudioContext) {
    if (this.gainNode) return this.gainNode
    this.gainNode = context.createGain()
    this.gainNode.gain.value = this.volume
    this.gainNode.connect(context.destination)
    return this.gainNode
  }

  async load(file: Blob, filename = 'audio', cacheKey?: string): Promise<boolean> {
    const token = ++this.loadToken
    this.stop()
    this.buffer = null
    this.originalAudio = null
    this.filename = ''
    this.peaks = []
    this.musicAnalysis = null
    this.setLoadStatus('decoding', 0, '오디오 디코딩')

    try {
      const cached = cacheKey ? decodedAudioCache.get(cacheKey) : undefined
      if (cached) {
        this.buffer = cached.buffer
        this.originalAudio = cached.originalAudio.slice(0)
        this.filename = filename
        this.peaks = cached.peaks
        this.position = 0
        this.setLoadStatus('ready', 100, '오디오 준비 완료')
        return true
      }
      const context = this.context ?? new AudioContext()
      this.context = context
      this.ensureGainNode(context)
      const data = await file.arrayBuffer()
      if (token !== this.loadToken) return false
      const decoded = await context.decodeAudioData(data.slice(0))
      if (token !== this.loadToken) return false
      const peaks: number[] = []
      const bins = 900
      const channels = Array.from({ length: decoded.numberOfChannels }, (_, channel) => decoded.getChannelData(channel))
      for (let i = 0; i < bins; i++) {
        const start = Math.floor(i * decoded.length / bins)
        const end = Math.max(start + 1, Math.floor((i + 1) * decoded.length / bins))
        let peak = 0
        for (const samples of channels) {
          const stride = Math.max(1, Math.ceil((end - start) / 64))
          for (let j = start; j < Math.min(end, samples.length); j += stride) {
            peak = Math.max(peak, Math.abs(samples[j]))
          }
        }
        peaks.push(peak)
      }

      this.buffer = decoded
      this.originalAudio = data.slice(0)
      this.filename = filename
      this.peaks = peaks
      this.position = 0
      this.musicAnalysis = null
      if (cacheKey) {
        decodedAudioCache.delete(cacheKey)
        decodedAudioCache.set(cacheKey, { buffer: decoded, originalAudio: data.slice(0), peaks })
        if (decodedAudioCache.size > 2) decodedAudioCache.delete(decodedAudioCache.keys().next().value!)
      }
      this.setLoadStatus('ready', 100, '오디오 준비 완료')
      return true
    } catch (error) {
      if (token !== this.loadToken) return false
      this.setLoadStatus('idle', 0, '오디오 로드 실패')
      throw error
    }
  }

  clear() {
    this.loadToken++
    this.pause()
    this.buffer = null
    this.originalAudio = null
    this.filename = ''
    this.peaks = []
    this.musicAnalysis = null
    this.position = 0
    this.setLoadStatus('idle', 0, '')
  }

  async play() {
    if (this.playing) return
    if (this.loopRange && (this.position < this.loopRange.startSec || this.position >= this.loopRange.endSec)) {
      this.position = this.loopRange.startSec
    } else if (this.position >= this.duration) this.position = 0
    if (this.context) await this.context.resume()
    this.startedAt = this.context?.currentTime ?? performance.now() / 1000
    if (this.buffer && this.context && this.position < this.buffer.duration) {
      const source = this.context.createBufferSource()
      source.buffer = this.buffer
      source.playbackRate.value = this.rate
      if (this.loopRange) {
        source.loop = true
        source.loopStart = this.loopRange.startSec
        source.loopEnd = this.loopRange.endSec
      }
      source.connect(this.ensureGainNode(this.context))
      source.start(0, this.position)
      this.source = source
    }
    this.playing = true
  }

  pause() {
    if (!this.playing) return
    this.position = this.currentTime
    this.playing = false
    this.source?.stop()
    this.source?.disconnect()
    this.source = null
  }

  stop() {
    this.playing = false
    this.position = 0
    const source = this.source
    this.source = null
    source?.stop()
    source?.disconnect()
  }

  async seek(time: number) {
    const resume = this.playing
    this.pause()
    this.position = Math.max(0, Math.min(this.duration, time))
    if (resume && this.position < this.duration) await this.play()
  }

  async setRate(rate: number) {
    const resume = this.playing
    this.pause()
    this.rate = rate
    if (resume) await this.play()
  }

  dispose() {
    this.pause()
    this.gainNode?.disconnect()
    this.gainNode = null
    void this.context?.close()
  }
}
