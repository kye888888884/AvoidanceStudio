export class SeededRng {
  private state: number

  constructor(seed = 0x6d2b79f5) {
    this.state = seed >>> 0
  }

  next(): number {
    let value = this.state += 0x6d2b79f5
    value = Math.imul(value ^ (value >>> 15), value | 1)
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61)
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296
  }

  range(min: number, max: number): number {
    return min + this.next() * (max - min)
  }

  snapshot(): number {
    return this.state >>> 0
  }

  restore(state: number) {
    this.state = state >>> 0
  }
}
