import type { Registry } from './builtins'
import type { GmlRuntime } from './runtime'
import { SOUND } from './geometry.ts'
import { clamp, int, num, truth } from './values.ts'
import type { Value } from './values'

export interface Voice {
  sound: number
  paused: boolean
  loop: boolean
  gain: number
  pitch: number
  position: number
  revision: number
  fade?: { target: number; ticks: number }
}
export interface SoundEvent {
  id: number
  name: string
  gain: number
  pitch: number
  loop: boolean
  offset: number
  revision: number
}

function length(rt: GmlRuntime, sound: number) {
  const index = sound - SOUND
  if (rt.assets.sounds[index] === 'musGuyRock') return rt.musicDuration || rt.project.durationSec
  if (rt.assets.sounds[index] === 'musOnDeath') return 0.1 // The ZIP has a silent placeholder.
  return rt.assets.soundLengths[index] ?? 0
}

// Voice positions, unlike Web Audio nodes, participate in deterministic seeks.
export function advanceVoices(rt: GmlRuntime) {
  const voices = rt.state.voices
  for (const [id, v] of voices) {
    if (v.paused) continue
    if (v.fade) {
      v.gain += (v.fade.target - v.gain) / v.fade.ticks
      if (--v.fade.ticks === 0) v.fade = undefined
    }
    v.position += v.pitch / 50
    const end = length(rt, v.sound)
    if (v.position >= end) {
      if (v.loop && end > 0) v.position %= end
      else voices.delete(id)
    }
  }
}

export function activeSounds(rt: GmlRuntime) {
  const out: SoundEvent[] = []
  for (const [id, v] of rt.state.voices) {
    const name = rt.assets.sounds[v.sound - SOUND]
    if (!v.paused && name?.startsWith('snd')) {
      out.push({ id, name, gain: v.gain * rt.state.volume, pitch: v.pitch, loop: v.loop,
        offset: v.position, revision: v.revision })
    }
  }
  return out
}

export function audioBuiltins(rt: GmlRuntime): Registry {
  const s = rt.state, voices = s.voices
  function voice(target: Value) {
    const v = voices.get(int(target))
    if (v) return v
    for (const item of voices.values()) if (item.sound === target) return item
  }
  function change(target: Value, apply: (v: Voice, id: number) => void, all = false) {
    rt.vm.spend(voices.size)
    for (const [id, v] of voices) {
      if (all || id === target || v.sound === target) apply(v, id)
    }
    return undefined
  }
  function paused(target: Value, paused: boolean) {
    for (const [id, v] of voices) if ((id === target || v.sound === target) && v.paused === paused) return 1
    return 0
  }
  return {
    audio_play_sound: a => {
      const sound = int(a[0]), end = length(rt, sound)
      if (!end) return -1
      const loop = truth(a[2])
      const gain = clamp(num(a[3] ?? 1), 0, 4), pitch = clamp(num(a[5] ?? 1), 0.1, 4)
      const offset = Math.max(0, num(a[4] ?? 0))
      if (!loop && offset >= end) return -1
      if (voices.size >= 128) voices.delete(voices.keys().next().value!)
      const id = 1_000_000_000 + s.audioSerial++
      voices.set(id, { sound, gain, pitch, paused: false, loop, position: offset % end, revision: 0 })
      return id
    },
    audio_master_gain: a => { s.volume = clamp(num(a[0]), 0, 1); return undefined },
    audio_stop_sound: a => change(a[0], (_, id) => voices.delete(id)),
    audio_stop_all: () => { voices.clear(); return undefined },
    audio_pause_sound: a => change(a[0], v => { v.paused = true }),
    audio_resume_sound: a => change(a[0], v => { v.paused = false }),
    audio_pause_all: () => change(undefined, v => { v.paused = true }, true),
    audio_resume_all: () => change(undefined, v => { v.paused = false }, true),
    audio_is_playing: a => paused(a[0], false),
    audio_is_paused: a => paused(a[0], true),
    audio_sound_get_gain: a => voice(a[0])?.gain ?? 1,
    audio_sound_gain: a => change(a[0], v => {
      const target = clamp(num(a[1]), 0, 4), ticks = Math.ceil(num(a[2] ?? 0) / 20)
      if (ticks > 0) v.fade = { target, ticks }
      else { v.gain = target; v.fade = undefined }
    }),
    audio_sound_get_pitch: a => voice(a[0])?.pitch ?? 1,
    audio_sound_pitch: a => change(a[0], v => { v.pitch = clamp(num(a[1]), 0.1, 4) }),
    audio_sound_set_track_position: a => change(a[0], (v, id) => {
      const offset = Math.max(0, num(a[1])), end = length(rt, v.sound)
      if (offset >= end && !v.loop) { voices.delete(id); return }
      v.position = offset % end
      v.revision++
    }),
    audio_sound_get_track_position: a => {
      const v = voice(a[0])
      if (v) return v.position
      return a[0] === rt.id('musGuyRock') ? rt.frame / 50 : 0
    },
    audio_sound_length: a => length(rt, voice(a[0])?.sound ?? int(a[0])),
  }
}
