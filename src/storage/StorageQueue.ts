// A project file and its audio metadata share a commit order. Other projects
// remain independent, and a failed write must not block the next attempt.
export class StorageQueue {
  private readonly pending = new Map<string, { result: Promise<unknown>; fingerprint?: string }>()

  run<T>(key: string, operation: () => Promise<T>, fingerprint?: string): Promise<T> {
    const previous = this.pending.get(key)
    if (fingerprint !== undefined && previous?.fingerprint === fingerprint) {
      return previous.result as Promise<T>
    }
    const result = previous ? previous.result.then(operation, operation) : Promise.resolve().then(operation)
    const entry = { result, fingerprint }
    this.pending.set(key, entry)
    const cleanup = () => {
      if (this.pending.get(key) === entry) this.pending.delete(key)
    }
    void result.then(cleanup, cleanup)
    return result
  }
}
