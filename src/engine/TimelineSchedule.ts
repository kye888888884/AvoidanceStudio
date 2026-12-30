import type { TimelineEvent, TimelineMarker } from '../types/timeline'

interface ScheduledEvent {
  event: TimelineEvent
  order: number
  interval: number
  remaining: number
}

function timing(event: TimelineEvent) {
  const interval = Math.max(1, Math.round((event.params.interval ?? 0.1) * 50))
  const repeats = (event.type === 'spiral' ? event.params.count : event.params.repeat) ?? 1
  return { interval, repeats }
}

export function timelineDuration(markers: TimelineMarker[]) {
  let lastMarker = 0, lastEvent = 0
  for (const marker of markers) {
    const tick = Math.round(marker.timeSec * 50)
    lastMarker = Math.max(lastMarker, tick)
    for (const event of marker.events) {
      const { interval, repeats } = timing(event)
      lastEvent = Math.max(lastEvent, tick + event.delayTicks + interval * (repeats - 1))
    }
  }
  // Keep the original preview tail and allow one second after a late event.
  return Math.max(25, lastMarker / 50 + 9, lastEvent / 50 + 1)
}

// Only the next occurrence is queued, even for very long repeat sequences.
export class TimelineSchedule {
  private pending = new Map<number, ScheduledEvent[]>()

  rebuild(markers: TimelineMarker[], fromTick: number) {
    this.pending.clear()
    let order = 0
    for (const marker of markers) {
      const markerTick = Math.round(marker.timeSec * 50)
      for (const event of marker.events) {
        const start = markerTick + event.delayTicks
        const { interval, repeats } = timing(event)
        const skipped = Math.max(0, Math.ceil((fromTick - start) / interval))
        if (skipped >= repeats) continue
        this.enqueue(start + skipped * interval, { event, interval, order: order++, remaining: repeats - skipped })
      }
    }
  }

  private enqueue(tick: number, entry: ScheduledEvent) {
    const due = this.pending.get(tick)
    if (due) due.push(entry)
    else this.pending.set(tick, [entry])
  }

  run(tick: number, emit: (event: TimelineEvent) => void) {
    const due = this.pending.get(tick)
    if (!due) return
    this.pending.delete(tick)
    // Repetitions can join a bucket after events from later markers.
    if (due.length > 1) due.sort((a, b) => a.order - b.order)
    for (const entry of due) {
      emit(entry.event)
      if (--entry.remaining > 0) this.enqueue(tick + entry.interval, entry)
    }
  }
}
