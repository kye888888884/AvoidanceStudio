export type MusicSectionKind = 'intro' | 'buildup' | 'drop' | 'break' | 'outro'
export type MusicOnsetBand = 'low' | 'mid' | 'high'

export interface MusicSection {
  startSec: number
  endSec: number
  kind: MusicSectionKind
  avgEnergy: number
}

export interface MusicOnset {
  timeSec: number
  band: MusicOnsetBand
  strength: number
}

export interface MusicSilence {
  startSec: number
  endSec: number
  durationSec: number
}

export interface MusicSustain {
  startSec: number
  endSec: number
  band: MusicOnsetBand
}

export interface MusicAnalysis {
  bpm: number
  beatSec: number
  beatConfidence: number
  beats: number[]
  downbeats: number[]
  sections: MusicSection[]
  onsets: MusicOnset[]
  silences: MusicSilence[]
  sustains: MusicSustain[]
}

export interface MusicAnalyzerOptions {
  signal?: AbortSignal
  onProgress?: (progress: number, stage: string) => void
}

interface AnalysisWindow {
  timeSec: number
  rms: number
  low: number
  mid: number
  high: number
  flux: number
}

const FFT_SIZE = 1024
const WINDOW_SEC = 0.1
const SECTION_WINDOW_COUNT = 5
const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value))
const percentile = (values: number[], fraction: number) => {
  if (!values.length) return 0
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * fraction))]
}

function fft(real: Float64Array, imaginary: Float64Array) {
  const size = real.length
  for (let i = 1, j = 0; i < size; i++) {
    let bit = size >> 1
    for (; j & bit; bit >>= 1) j ^= bit
    j ^= bit
    if (i < j) {
      ;[real[i], real[j]] = [real[j], real[i]]
      ;[imaginary[i], imaginary[j]] = [imaginary[j], imaginary[i]]
    }
  }
  for (let length = 2; length <= size; length <<= 1) {
    const angle = -2 * Math.PI / length
    const stepReal = Math.cos(angle), stepImaginary = Math.sin(angle)
    for (let offset = 0; offset < size; offset += length) {
      let factorReal = 1, factorImaginary = 0
      for (let index = 0; index < length / 2; index++) {
        const even = offset + index, odd = even + length / 2
        const oddReal = real[odd] * factorReal - imaginary[odd] * factorImaginary
        const oddImaginary = real[odd] * factorImaginary + imaginary[odd] * factorReal
        real[odd] = real[even] - oddReal
        imaginary[odd] = imaginary[even] - oddImaginary
        real[even] += oddReal
        imaginary[even] += oddImaginary
        const nextReal = factorReal * stepReal - factorImaginary * stepImaginary
        factorImaginary = factorReal * stepImaginary + factorImaginary * stepReal
        factorReal = nextReal
      }
    }
  }
}

function getSpectrum(channels: Float32Array[], start: number, end: number, sampleRate: number) {
  const real = new Float64Array(FFT_SIZE)
  const imaginary = new Float64Array(FFT_SIZE)
  const sampleCount = Math.max(0, end - start)
  const stride = Math.max(1, Math.floor(sampleCount / FFT_SIZE))
  const usable = Math.min(FFT_SIZE, Math.ceil(sampleCount / stride))
  for (let index = 0; index < usable; index++) {
    const sourceIndex = Math.min(end - 1, start + index * stride)
    let sample = 0
    for (const channel of channels) sample += channel[sourceIndex] ?? 0
    sample /= Math.max(1, channels.length)
    const window = usable > 1 ? 0.5 - 0.5 * Math.cos(2 * Math.PI * index / (usable - 1)) : 1
    real[index] = sample * window
  }
  fft(real, imaginary)
  const bands = [0, 0, 0]
  const counts = [0, 0, 0]
  const magnitudes = new Float64Array(FFT_SIZE / 2)
  for (let index = 1; index < magnitudes.length; index++) {
    const frequency = index * sampleRate / (stride * FFT_SIZE)
    const magnitude = Math.hypot(real[index], imaginary[index])
    magnitudes[index] = magnitude
    const band = frequency < 250 ? 0 : frequency < 4000 ? 1 : 2
    bands[band] += magnitude
    counts[band]++
  }
  for (let index = 0; index < bands.length; index++) bands[index] /= Math.max(1, counts[index])
  return { bands, magnitudes }
}

function estimateBeat(envelope: number[], step: number) {
  // Use a finer onset envelope than the 100 ms FFT windows. Quantizing to FFT
  // windows would make the only choices near 140 BPM be 120 or 150 BPM.
  const minLag = Math.ceil(60 / 200 / step)
  const maxLag = Math.min(Math.floor(60 / 80 / step), Math.floor(envelope.length / 2))
  const novelty = envelope.map((value, index) => Math.max(0, value - (envelope[index - 1] ?? 0)))
  const mean = novelty.reduce((sum, value) => sum + value, 0) / Math.max(1, novelty.length)
  const centered = novelty.map(value => value - mean)
  const scoreLag = (lag: number) => {
    let correlation = 0, leftEnergy = 0, rightEnergy = 0
    for (let i = lag; i < centered.length; i++) {
      const left = centered[i], right = centered[i - lag]
      correlation += left * right
      leftEnergy += left * left
      rightEnergy += right * right
    }
    return correlation / Math.sqrt(leftEnergy * rightEnergy + 1e-12)
  }
  let bestLag = 0, beatConfidence = 0
  for (let lag = minLag; lag <= maxLag; lag++) {
    const score = scoreLag(lag)
    if (score > beatConfidence) { beatConfidence = score; bestLag = lag }
  }
  if (beatConfidence < 0.02) return { beatSec: 0.5, phase: 0, beatConfidence: 0 }

  // Refine the lag over multiple periods so fractional frame errors do not accumulate.
  let period = bestLag
  for (let n = 2; n <= 32 && n * period < centered.length * 0.7; n *= 2) {
    const center = Math.round(period * n)
    let score = 0
    for (let lag = center - 2; lag <= center + 2; lag++) {
      const match = scoreLag(lag)
      if (match > score) { score = match; period = lag / n }
    }
  }
  const bpm = clamp(Math.round(60 / (period * step)), 80, 200)
  const beatSec = 60 / bpm
  let phase = 0, phaseScore = -Infinity
  for (let candidate = 0; candidate < beatSec; candidate += step) {
    let score = 0
    for (let time = candidate; time < Math.min(envelope.length * step, 30); time += beatSec) {
      score += novelty[Math.round(time / step)] ?? 0
    }
    if (score > phaseScore) { phaseScore = score; phase = candidate }
  }
  return { beatSec, phase, beatConfidence }
}

function extractOnsets(windows: AnalysisWindow[]): MusicOnset[] {
  const bands: MusicOnsetBand[] = ['low', 'mid', 'high']
  const result: MusicOnset[] = []
  for (const band of bands) {
    const values = windows.map(window => window[band])
    for (let index = 2; index < windows.length - 2; index++) {
      const baselineStart = Math.max(0, index - 8)
      const baseline = values.slice(baselineStart, index).reduce((sum, value) => sum + value, 0) /
        Math.max(1, index - baselineStart)
      const current = values[index]
      const localMaximum = current >= values[index - 1] && current > values[index + 1]
      const ratio = current / Math.max(baseline, 1e-9)
      if (!localMaximum || ratio < 1.4 || current <= percentile(values, 0.25) * 0.35) continue
      result.push({
        timeSec: windows[index].timeSec,
        band,
        strength: clamp((ratio - 1) / 4, 0, 1),
      })
    }
  }
  return result
}

function extractSilences(windows: AnalysisWindow[], duration: number): MusicSilence[] {
  if (!windows.length) return []
  const peakEnergy = Math.max(...windows.map(window => window.rms))
  if (peakEnergy < 1e-8) return []
  const threshold = Math.max(peakEnergy * 0.06, 1e-7)
  const silences: MusicSilence[] = []
  let startIndex = -1
  const append = (endIndex: number) => {
    if (startIndex < 0) return
    const startSec = windows[startIndex].timeSec
    const endSec = Math.min(duration, windows[endIndex]?.timeSec ?? duration)
    if (endSec - startSec >= 0.25) {
      silences.push({ startSec, endSec, durationSec: endSec - startSec })
    }
    startIndex = -1
  }
  for (let index = 0; index < windows.length; index++) {
    if (windows[index].rms <= threshold) {
      if (startIndex < 0) startIndex = index
    } else append(index)
  }
  append(windows.length)
  return silences
}

function extractSustains(windows: AnalysisWindow[], duration: number): MusicSustain[] {
  const peakRms = Math.max(...windows.map(window => window.rms), 0)
  if (peakRms < 1e-8) return []
  const bands: MusicOnsetBand[] = ['low', 'mid', 'high']
  const sustains: MusicSustain[] = []
  for (const band of bands) {
    const values = windows.map(window => window[band])
    const reference = percentile(values, 0.8)
    if (reference < 1e-9) continue
    const threshold = reference * 0.42
    let startIndex = -1
    const append = (endIndex: number) => {
      if (startIndex < 0) return
      const startSec = windows[startIndex].timeSec
      const endSec = Math.min(duration, windows[endIndex]?.timeSec ?? duration)
      if (endSec - startSec >= 0.6) sustains.push({ startSec, endSec, band })
      startIndex = -1
    }
    for (let index = 0; index < windows.length; index++) {
      const sustained = values[index] >= threshold && windows[index].rms >= peakRms * 0.04
      if (sustained) {
        if (startIndex < 0) startIndex = index
      } else append(index)
    }
    append(windows.length)
  }
  return sustains.sort((left, right) => left.startSec - right.startSec || left.band.localeCompare(right.band))
}

function extractSections(windows: AnalysisWindow[], duration: number): MusicSection[] {
  if (!windows.length) return []
  const sectionWindows: AnalysisWindow[] = []
  for (let start = 0; start < windows.length; start += SECTION_WINDOW_COUNT) {
    const items = windows.slice(start, start + SECTION_WINDOW_COUNT)
    sectionWindows.push({
      timeSec: items[0].timeSec,
      rms: Math.sqrt(items.reduce((sum, item) => sum + item.rms ** 2, 0) / items.length),
      low: items.reduce((sum, item) => sum + item.low, 0) / items.length,
      mid: items.reduce((sum, item) => sum + item.mid, 0) / items.length,
      high: items.reduce((sum, item) => sum + item.high, 0) / items.length,
      flux: items.reduce((sum, item) => sum + item.flux, 0) / items.length,
    })
  }
  const energies = sectionWindows.map(window => window.rms)
  const median = percentile(energies, 0.5)
  const low = percentile(energies, 0.25)
  const high = percentile(energies, 0.7)
  const fluxHigh = percentile(windows.map(window => window.flux), 0.65)
  const kinds: MusicSectionKind[] = sectionWindows.map((window, index) => {
    const progress = window.timeSec / Math.max(duration, 0.001)
    if (progress < 0.08) return 'intro'
    if (progress >= 0.92) return 'outro'
    const previous = sectionWindows.slice(Math.max(0, index - 4), index)
    const previousEnergy = previous.reduce((sum, item) => sum + item.rms, 0) / Math.max(1, previous.length)
    if (window.rms <= low && window.rms < median * 0.8) return 'break'
    if (window.rms >= high && (window.flux >= fluxHigh || window.rms > previousEnergy * 1.2)) return 'drop'
    if (window.rms > previousEnergy * 1.08 || window.flux >= fluxHigh) return 'buildup'
    return window.rms >= median ? 'drop' : 'break'
  })

  const groups: Array<{ start: number; end: number; kind: MusicSectionKind }> = []
  for (let index = 0; index < kinds.length; index++) {
    const last = groups[groups.length - 1]
    if (last?.kind === kinds[index]) last.end = index + 1
    else groups.push({ start: index, end: index + 1, kind: kinds[index] })
  }
  for (let index = groups.length - 1; index > 0; index--) {
    const group = groups[index]
    if ((group.end - group.start) * WINDOW_SEC * SECTION_WINDOW_COUNT < 1) {
      const neighbor = groups[index - 1]
      neighbor.end = group.end
      groups.splice(index, 1)
    }
  }
  const maxEnergy = Math.max(energies.reduce((maximum, energy) => Math.max(maximum, energy), 0), 1e-9)
  return groups.map(group => {
    const items = sectionWindows.slice(group.start, group.end)
    return {
      startSec: sectionWindows[group.start].timeSec,
      endSec: Math.min(duration, sectionWindows[group.end - 1].timeSec + WINDOW_SEC * SECTION_WINDOW_COUNT),
      kind: group.kind,
      avgEnergy: clamp(items.reduce((sum, item) => sum + item.rms, 0) / items.length / maxEnergy, 0, 1),
    }
  })
}

export class MusicAnalyzer {
  static async analyze(buffer: AudioBuffer, options: MusicAnalyzerOptions = {}): Promise<MusicAnalysis> {
    const channels = Array.from({ length: buffer.numberOfChannels }, (_, index) => buffer.getChannelData(index))
    return this.analyzeChannels(channels, buffer.sampleRate, buffer.duration, options)
  }

  static async analyzeChannels(
    channels: Float32Array[],
    sampleRate: number,
    duration: number,
    options: MusicAnalyzerOptions = {},
  ): Promise<MusicAnalysis> {
    const hopSize = Math.max(1, Math.floor(sampleRate * WINDOW_SEC))
    const windows: AnalysisWindow[] = []
    let previousSpectrum: Float64Array | null = null
    const sampleCount = channels[0]?.length ?? 0
    const total = Math.ceil(sampleCount / hopSize)
    const beatHop = Math.max(1, Math.round(sampleRate / 100))
    const envelope = new Float64Array(Math.ceil(sampleCount / beatHop))

    for (let windowIndex = 0; windowIndex < total; windowIndex++) {
      if (options.signal?.aborted) throw new DOMException('음악 분석이 취소되었습니다.', 'AbortError')
      const start = windowIndex * hopSize
      const end = Math.min(sampleCount, start + hopSize)
      let squares = 0, samples = 0
      for (const channel of channels) {
        for (let index = start; index < end; index++) {
          const power = channel[index] * channel[index]
          squares += power
          envelope[Math.floor(index / beatHop)] += power
          samples++
        }
      }
      const spectrum = getSpectrum(channels, start, end, sampleRate)
      let flux = 0, spectrumEnergy = 0
      for (let index = 1; index < spectrum.magnitudes.length; index++) {
        const magnitude = spectrum.magnitudes[index]
        if (previousSpectrum) flux += Math.max(0, magnitude - previousSpectrum[index])
        spectrumEnergy += magnitude
      }
      windows.push({
        timeSec: start / sampleRate,
        rms: samples ? Math.sqrt(squares / samples) : 0,
        low: spectrum.bands[0],
        mid: spectrum.bands[1],
        high: spectrum.bands[2],
        flux: previousSpectrum ? flux / Math.max(spectrumEnergy, 1e-9) : 0,
      })
      previousSpectrum = spectrum.magnitudes
      if (windowIndex === 0 || windowIndex % 16 === 0 || windowIndex === total - 1) {
        options.onProgress?.(Math.round((windowIndex + 1) / Math.max(1, total) * 90), '스펙트럼 분석')
      }
      if (windowIndex > 0 && windowIndex % 16 === 0) {
        await new Promise<void>(resolve => setTimeout(resolve, 0))
      }
    }

    if (options.signal?.aborted) throw new DOMException('음악 분석이 취소되었습니다.', 'AbortError')
    options.onProgress?.(95, '박자·구간 계산')
    const { beatSec, phase, beatConfidence } = estimateBeat(Array.from(envelope, Math.sqrt), beatHop / sampleRate)
    const beats: number[] = []
    for (let time = phase; time < duration; time += beatSec) beats.push(Math.round(time * 1000) / 1000)
    const analysis = {
      bpm: Math.round(60 / beatSec),
      beatSec,
      beatConfidence,
      beats,
      downbeats: beats.filter((_, index) => index % 4 === 0),
      sections: extractSections(windows, duration),
      onsets: extractOnsets(windows),
      silences: extractSilences(windows, duration),
      sustains: extractSustains(windows, duration),
    }
    if (options.signal?.aborted) throw new DOMException('음악 분석이 취소되었습니다.', 'AbortError')
    options.onProgress?.(100, '분석 완료')
    return analysis
  }
}
