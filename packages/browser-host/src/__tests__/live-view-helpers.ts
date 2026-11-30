/**
 * Test helpers for RUN-14's live view: a clock whose timers run only when the test moves it, a JPEG
 * header of a given size, and a screencast source that sends frames when told to.
 */

import type { BrowserPanelFrame } from '@nexgile/shared/protocol'
import type { LiveViewClock, LiveViewSource } from '../live-view'

export class FakeClock implements LiveViewClock {
  private at = 1_000_000
  private nextId = 1
  private readonly timers = new Map<number, { due: number; run: () => void }>()

  now(): number {
    return this.at
  }

  setTimeout(run: () => void, ms: number): unknown {
    const id = this.nextId++
    this.timers.set(id, { due: this.at + Math.max(0, ms), run })
    return id
  }

  clearTimeout(handle: unknown): void {
    this.timers.delete(handle as number)
  }

  /** Moves time on, running each timer that falls due, in order. */
  advance(ms: number): void {
    const end = this.at + ms
    for (;;) {
      const next = [...this.timers.entries()].filter(([, t]) => t.due <= end).sort((a, b) => a[1].due - b[1].due)[0]
      if (!next) break
      this.timers.delete(next[0])
      this.at = Math.max(this.at, next[1].due)
      next[1].run()
    }
    this.at = end
  }

  pending(): number {
    return this.timers.size
  }
}

/** The start of a baseline JPEG of `width` x `height` (enough for its size to be read). */
export function jpegOf(width: number, height: number, tag = 0): string {
  return Buffer.from([
    0xff, 0xd8,
    // An APP0 segment first, as real encoders write
    0xff, 0xe0, 0x00, 0x05, 0x4a, 0x46, tag & 0xff,
    0xff, 0xc0, 0x00, 0x11, 0x08, height >> 8, height & 0xff, width >> 8, width & 0xff, 0x03, 0x01, 0x22, 0x00, 0x02, 0x11, 0x01, 0x03, 0x11, 0x01,
    0xff, 0xd9,
  ]).toString('base64')
}

export interface FakeCast {
  instanceId: string
  box: { maxWidth: number; maxHeight: number; quality: number }
  onFrame: (frame: { data: string; width: number; height: number; at: number }) => void
  stopped: boolean
}

/** A source of screencasts the test drives: `paint` sends a frame of the current cast. */
export class FakeSource implements LiveViewSource {
  readonly open = new Set<string>()
  readonly sizes = new Map<string, { width: number; height: number }>()
  readonly casts: FakeCast[] = []
  starts = 0
  stops = 0
  failNextStart: Error | null = null
  /** Resolves a start when set (a slow page). */
  hold: Promise<void> | null = null

  constructor(ids: string[] = ['b1']) {
    for (const id of ids) this.open.add(id)
  }

  exists(id: string): boolean {
    return this.open.has(id)
  }

  pageSize(id: string): { width: number; height: number } | null {
    return this.open.has(id) ? this.sizes.get(id) ?? { width: 1280, height: 800 } : null
  }

  async start(instanceId: string, onFrame: FakeCast['onFrame'], box: FakeCast['box']): Promise<void> {
    this.starts++
    if (this.hold) await this.hold
    if (this.failNextStart) {
      const error = this.failNextStart
      this.failNextStart = null
      throw error
    }
    for (const cast of this.casts) if (cast.instanceId === instanceId) cast.stopped = true
    this.casts.push({ instanceId, box, onFrame, stopped: false })
  }

  async stop(instanceId: string): Promise<void> {
    this.stops++
    for (const cast of this.casts) if (cast.instanceId === instanceId) cast.stopped = true
  }

  current(instanceId = 'b1'): FakeCast | undefined {
    return [...this.casts].reverse().find(cast => cast.instanceId === instanceId && !cast.stopped)
  }

  /** The page paints: a frame of `width` x `height` (the cast's box by default). */
  paint(instanceId = 'b1', size?: { width: number; height: number }, at = Date.now()): void {
    const cast = this.current(instanceId)
    if (!cast) throw new Error(`no screencast runs for ${instanceId}`)
    const page = this.pageSize(instanceId)!
    const scale = Math.min(1, cast.box.maxWidth / page.width, cast.box.maxHeight / page.height)
    const width = size?.width ?? Math.round(page.width * scale)
    const height = size?.height ?? Math.round(page.height * scale)
    cast.onFrame({ data: jpegOf(width, height, this.casts.length), width: page.width, height: page.height, at })
  }
}

export interface Pushed {
  clientId: string
  instanceId: string
  frame: BrowserPanelFrame
}
