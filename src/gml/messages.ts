import type { GmlProject } from '../types/gml'
import type { GmlInput, SoundEvent } from './runtime'
import type { Diagnostic } from './values'

export interface PreviewCode { project: GmlProject; seed: number; bpm: number; offset?: number; musicDuration?: number }
export interface PreviewRequest {
  id: number
  frame: number
  load?: PreviewCode
  revision?: number
  hot?: boolean
  seek?: boolean
  input: GmlInput
  stopOnDeath: boolean
  grace: number
  watch?: string
}
export interface GmlStatus {
  phase: 'starting' | 'seeking' | 'ready' | 'error'
  frame: number
  room: string
  count: number
  particles: number
  instances: number
  dead: boolean
  ended?: boolean
  backend?: string
  symbols?: { functions: string[]; names: string[] }
  problem?: Diagnostic
  logs: string[]
  fields: [string, string][]
  subject?: string
  player?: { x: number; y: number }
  progress?: number
}
export const emptyStatus = (): GmlStatus => ({
  phase: 'starting', frame: 0, room: '', count: 0, particles: 0, instances: 0, dead: false, logs: [], fields: [],
})
export type WorkerReply = PreviewReply | { kind: 'requestBase' } | { kind: 'initialized' }
export type PreviewReply =
  | { id: number; kind: 'frame'; state: GmlStatus; bitmap?: ImageBitmap; sounds: SoundEvent[] }
  | { id: number; kind: 'progress'; frame: number; progress: number }
  | { id: number; kind: 'error'; problem: Diagnostic }
