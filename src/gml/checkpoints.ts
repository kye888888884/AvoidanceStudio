import { Instance } from './geometry.ts'
import { Method, Source } from './values.ts'
import type { GmlRuntime } from './runtime'

// Snapshots keep shared references (including cyclic structs and bound methods).
// ASTs are immutable, while geometry caches and GPU resources are rebuilt.
function copyFrame<T>(root: T): { value: T; size: number } | undefined {
  const seen = new Map<object, object>()
  const limit = 12 * 1024 * 1024
  let size = 0
  const oversized = new Error('checkpoint capacity')
  function clone(value: unknown, depth = 0): unknown {
    if (depth > 128 || size > limit) throw oversized
    if (!value || typeof value !== 'object' || value instanceof Source) {
      size += 8 + (typeof value === 'string' ? value.length * 2 : 0)
      return value
    }
    if (seen.has(value)) return seen.get(value)
    size += 64
    if (Array.isArray(value)) {
      const dest: unknown[] = []
      seen.set(value, dest)
      for (const item of value) dest.push(clone(item, depth + 1))
      return dest
    }
    if (value instanceof Map) {
      const dest = new Map()
      seen.set(value, dest)
      for (const [key, item] of value) dest.set(key, clone(item, depth + 1))
      return dest
    }
    if (value instanceof Set) {
      const dest = new Set(value)
      seen.set(value, dest)
      size += dest.size * 16
      return dest
    }
    const dest = Object.create(Object.getPrototypeOf(value))
    seen.set(value, dest)
    for (const key of Object.keys(value)) {
      if (value instanceof Instance && key === 'box') continue
      const item = (value as Record<string, unknown>)[key]
      dest[key] = value instanceof Method && key === 'node' ? item : clone(item, depth + 1)
      size += 16 + key.length * 2
    }
    return dest
  }
  try {
    const value = clone(root)
    return { value: value as T, size }
  } catch (error) {
    if (error === oversized) return
    throw error
  }
}

function exportState(rt: GmlRuntime) {
  return { world: rt.state, vm: rt.vm.state, names: rt.vm.names,
    draw: rt.draw.state, particles: rt.particles.state, rng: rt.rng.snapshot() }
}
type State = ReturnType<typeof exportState>
export class Checkpoints {
  private frames = new Map<number, { value: State; size: number }>()
  private size = 0
  get count() { return this.frames.size }
  clear() { this.frames.clear(); this.size = 0 }
  store(rt: GmlRuntime) {
    if (this.frames.has(rt.frame) || !rt.draw.snapshotSafe) return
    const snap = copyFrame(exportState(rt))
    if (!snap) return
    this.frames.set(rt.frame, snap)
    this.size += snap.size
    while (this.size > 48 * 1024 * 1024 || this.frames.size > 40) {
      const [frame, evicted] = this.frames.entries().next().value!
      this.size -= evicted.size
      this.frames.delete(frame)
    }
  }
  // The requested frame itself must run once to produce its pixels.
  restoreBefore(rt: GmlRuntime, target: number, after = -1) {
    let best = after
    for (const frame of this.frames.keys()) if (frame < target && frame > best) best = frame
    if (best === after) return false
    const snap = this.frames.get(best)
    if (!snap) return false
    const state = copyFrame(snap.value)?.value
    if (!state) return false
    // Recently used markers stay warm even on long songs.
    this.frames.delete(best)
    this.frames.set(best, snap)
    rt.state = state.world
    rt.vm.state = state.vm
    Object.assign(rt.vm.names, state.names)
    rt.rng.restore(state.rng)
    rt.particles.state = state.particles
    rt.draw.state = state.draw
    rt.installBuiltins()
    return true
  }
}
