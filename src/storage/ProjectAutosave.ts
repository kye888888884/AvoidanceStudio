import type { TimelineProject } from '../types/timeline'

export type SaveStatus = 'idle' | 'saving' | 'saved' | 'error'

// One instance belongs to exactly one user/project. Save the captured revision,
// never a mutable selection read from a timer after the project has changed.
export class ProjectAutosave {
  private pending: TimelineProject | null = null
  private timer?: ReturnType<typeof setTimeout>
  private writing?: Promise<void>

  constructor(
    save: (project: TimelineProject) => Promise<unknown>,
    onStatus: (status: SaveStatus, error?: unknown) => void,
  ) {
    this.save = save
    this.onStatus = onStatus
  }

  private readonly save: (project: TimelineProject) => Promise<unknown>
  private readonly onStatus: (status: SaveStatus, error?: unknown) => void

  get dirty() { return this.pending !== null }

  schedule(project: TimelineProject) {
    this.pending = project
    clearTimeout(this.timer)
    if (this.writing) return
    this.onStatus('idle')
    this.timer = setTimeout(() => { void this.flush().catch(() => {}) }, 1000)
  }

  flush(): Promise<void> {
    clearTimeout(this.timer)
    if (this.writing) return this.writing
    if (!this.pending) return Promise.resolve()
    this.writing = this.drain().finally(() => { this.writing = undefined })
    return this.writing
  }

  private async drain() {
    this.onStatus('saving')
    try {
      while (this.pending) {
        const revision = this.pending
        await this.save(revision)
        if (this.pending === revision) this.pending = null
      }
      this.onStatus('saved')
    } catch (error) {
      // Keep the unsaved revision for retry and block project switching.
      this.onStatus('error', error)
      throw error
    }
  }
}
