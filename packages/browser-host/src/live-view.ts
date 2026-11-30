/**
 * The live view of the cloud browser (RUN-14 step 4): pictures of a browser for the clients that
 * watch it, with flow control.
 *
 * Each watched browser runs one screencast (`BrowserCDP.startScreencast`), started with its first
 * watcher and stopped `lingerMs` (5 s) after its last one left, so a page reload of the panel reuses
 * it; while nobody watches none runs. Each watcher gets the next frame only after it acknowledged the
 * one before (`frame-ack` with its `seq`), and at most `framesPerSecond` (10) a second, 2 a second
 * once 20 or more watch one browser. A frame that comes while a watcher waits is not queued for it:
 * the browser keeps only its newest frame (one picture, in memory, while someone watches), and a
 * watcher that acknowledges late gets that one. Frames are never written anywhere.
 *
 * Who may see the picture is asked of `mayView` for each frame (RUN-14 step 5: while a member signs
 * in, only their clients get it); `refreshViewers` sends the newest frame to those who may see it
 * again.
 */

import {
  BROWSER_LIVE_VIEW_LIMITS,
  BROWSER_LIVE_VIEW_MESSAGES,
  fitFrame,
  frameBox,
  type BrowserPanelFrame,
  type BrowserPanelWatchOptions,
  type BrowserPanelWatchResult,
} from '@nexgile/shared/protocol'
import { SILENT_LOG, type BrowserHostLog } from './log'

/** What the live view needs of the browser host. */
export interface LiveViewSource {
  /** Whether the browser is open (not closed or gone). */
  exists(instanceId: string): boolean
  /** The page's size in CSS pixels now. */
  pageSize(instanceId: string): { width: number; height: number } | null
  /** Starts (or starts again, with a new box) the browser's screencast, opening its page if needed. */
  start(instanceId: string, onFrame: (frame: { data: string; width: number; height: number; at: number }) => void, options: { maxWidth: number; maxHeight: number; quality: number }): Promise<void>
  stop(instanceId: string): Promise<void>
}

export interface LiveViewClock {
  now(): number
  setTimeout(run: () => void, ms: number): unknown
  clearTimeout(handle: unknown): void
}

const REAL_CLOCK: LiveViewClock = {
  now: () => Date.now(),
  setTimeout: (run, ms) => {
    const timer = setTimeout(run, ms)
    ;(timer as { unref?: () => void }).unref?.()
    return timer
  },
  clearTimeout: handle => clearTimeout(handle as ReturnType<typeof setTimeout>),
}

/** The counters RUN-12 exports (`runner_browser_watchers`, `…_frames_sent_total`, `…_frames_dropped_total`). */
export interface LiveViewMetrics {
  setWatchers(count: number): void
  frameSent(): void
  frameDropped(): void
}

export type LiveViewLimits = Pick<typeof BROWSER_LIVE_VIEW_LIMITS, 'quality' | 'framesPerSecond' | 'crowdedWatchers' | 'crowdedFramesPerSecond' | 'lingerMs' | 'watchersPerBrowser' | 'watchedPerClient'>

export interface BrowserLiveViewOptions {
  source: LiveViewSource
  /** Sends a frame to one client (`browser-pane:frame`, `{ to: 'client', clientId }`). */
  push(clientId: string, instanceId: string, frame: BrowserPanelFrame): void
  /** Whether the client may see the browser's picture now (step 5's sign-in privacy); yes by default. */
  mayView?(instanceId: string, clientId: string): boolean
  clock?: LiveViewClock
  limits?: Partial<LiveViewLimits>
  log?: BrowserHostLog
  metrics?: LiveViewMetrics
}

interface Watcher {
  clientId: string
  asked: BrowserPanelWatchOptions
  /** The seq of the frame sent and not yet acknowledged. */
  awaiting: number | null
  /** The seq of the last frame sent to it (0: none yet). */
  sentSeq: number
  lastSentAt: number
  /** A send waiting for the frame rate. */
  timer: unknown
}

interface Frame {
  seq: number
  data: string
  /** The JPEG's own size. */
  width: number
  height: number
  /** The page's size in CSS pixels the frame shows (input scales from one to the other). */
  pageWidth: number
  pageHeight: number
  at: number
}

interface Cast {
  instanceId: string
  watchers: Map<string, Watcher>
  /** The screencast runs (or is starting) with this box. */
  box: { maxWidth: number; maxHeight: number } | null
  starting: Promise<void> | null
  latest: Frame | null
  seq: number
  linger: unknown
  /** Frames that come from a screencast started before `generation` are not shown. */
  generation: number
}

/** The size of a JPEG (its first SOF marker), or null when the data is no JPEG. */
export function jpegSize(base64: string): { width: number; height: number } | null {
  // The SOF marker comes after the quantisation and Huffman tables; Chromium's frames carry no EXIF
  const head = Buffer.from(base64.slice(0, 8192), 'base64')
  const size = sofSize(head)
  return size ?? (base64.length > 8192 ? sofSize(Buffer.from(base64, 'base64')) : null)
}

function sofSize(bytes: Buffer): { width: number; height: number } | null {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null
  let at = 2
  while (at + 4 <= bytes.length) {
    if (bytes[at] !== 0xff) return null
    const marker = bytes[at + 1]!
    if (marker === 0xff) { at++; continue }
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { at += 2; continue }
    const length = bytes.readUInt16BE(at + 2)
    // SOF0 to SOF15, without DHT (C4), JPG (C8) and DAC (CC)
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      if (at + 9 > bytes.length) return null
      return { height: bytes.readUInt16BE(at + 5), width: bytes.readUInt16BE(at + 7) }
    }
    if (marker === 0xda) return null
    at += 2 + length
  }
  return null
}

export class BrowserLiveView {
  private readonly casts = new Map<string, Cast>()
  private readonly clock: LiveViewClock
  private readonly limits: LiveViewLimits
  private readonly log: BrowserHostLog

  constructor(private readonly options: BrowserLiveViewOptions) {
    this.clock = options.clock ?? REAL_CLOCK
    this.limits = { ...BROWSER_LIVE_VIEW_LIMITS, ...options.limits }
    this.log = options.log ?? SILENT_LOG
  }

  /**
   * Starts sending the browser's frames to the client (again, with new sizes, when it already
   * watches). Throws "This browser is no longer open." or "Too many people are watching this browser."
   */
  async watch(clientId: string, instanceId: string, asked: BrowserPanelWatchOptions = {}): Promise<BrowserPanelWatchResult> {
    if (!this.options.source.exists(instanceId)) throw new Error(BROWSER_LIVE_VIEW_MESSAGES.closed)
    const cast = this.casts.get(instanceId) ?? this.newCast(instanceId)
    let watcher = cast.watchers.get(clientId)
    if (!watcher) {
      const watching = [...this.casts.values()].filter(other => other.watchers.has(clientId)).length
      if (cast.watchers.size >= this.limits.watchersPerBrowser || watching >= this.limits.watchedPerClient) {
        if (cast.watchers.size === 0) this.dropCast(cast)
        throw new Error(BROWSER_LIVE_VIEW_MESSAGES.tooManyWatchers)
      }
      watcher = { clientId, asked: {}, awaiting: null, sentSeq: 0, lastSentAt: Number.NEGATIVE_INFINITY, timer: null }
      cast.watchers.set(clientId, watcher)
      this.countWatchers()
      this.log.info(`browser.watch instance=${instanceId} watchers=${cast.watchers.size}`)
    }
    watcher.asked = { ...asked }
    if (cast.linger !== null) {
      this.clock.clearTimeout(cast.linger)
      cast.linger = null
    }
    try {
      await this.ensureRunning(cast)
    } catch (error) {
      if (cast.watchers.get(clientId) === watcher) this.removeWatcher(cast, watcher)
      throw error
    }
    if (cast.watchers.get(clientId) !== watcher) throw new Error(BROWSER_LIVE_VIEW_MESSAGES.closed)
    // A still page sends no new frame: the newest one is the picture now
    this.offer(cast, watcher)
    const page = this.options.source.pageSize(instanceId) ?? BROWSER_LIVE_VIEW_LIMITS.view
    return { ok: true, ...fitFrame(page, cast.box ?? frameBox(page, asked)) }
  }

  unwatch(clientId: string, instanceId: string): void {
    const cast = this.casts.get(instanceId)
    const watcher = cast?.watchers.get(clientId)
    if (!cast || !watcher) return
    this.removeWatcher(cast, watcher)
  }

  /** The client acknowledged frame `seq`; an old seq, another browser's or one never sent is ignored. */
  ack(clientId: string, instanceId: string, seq: unknown): void {
    const cast = this.casts.get(instanceId)
    const watcher = cast?.watchers.get(clientId)
    if (!cast || !watcher || typeof seq !== 'number' || watcher.awaiting === null || seq !== watcher.awaiting) return
    watcher.awaiting = null
    this.offer(cast, watcher)
  }

  /** The client went away: it watches nothing any more. */
  releaseClient(clientId: string): void {
    for (const cast of [...this.casts.values()]) {
      const watcher = cast.watchers.get(clientId)
      if (watcher) this.removeWatcher(cast, watcher)
    }
  }

  /** The browser closed or was lost: its watchers are let go of and its screencast is over. */
  instanceGone(instanceId: string): void {
    const cast = this.casts.get(instanceId)
    if (!cast) return
    for (const watcher of cast.watchers.values()) if (watcher.timer !== null) this.clock.clearTimeout(watcher.timer)
    const hadWatchers = cast.watchers.size
    cast.watchers.clear()
    this.dropCast(cast)
    this.countWatchers()
    if (hadWatchers > 0) this.log.info(`browser.watch instance=${instanceId} watchers=0 reason=closed`)
  }

  /**
   * The page's size changed (a person's view size, the agent's window size or device): the
   * screencast starts again, so the next frame has the new size; frames of the old size are not sent.
   */
  async restart(instanceId: string): Promise<void> {
    const cast = this.casts.get(instanceId)
    if (!cast || cast.watchers.size === 0) return
    cast.box = null
    cast.latest = null
    for (const watcher of cast.watchers.values()) {
      if (watcher.timer !== null) this.clock.clearTimeout(watcher.timer)
      watcher.timer = null
    }
    await this.ensureRunning(cast).catch((error) => {
      this.log.warn(`[browser-host] live view not started again instance=${instanceId}: ${error instanceof Error ? error.message : String(error)}`)
    })
  }

  /** Who may see the browser changed: the newest frame goes to each watcher that may see it now. */
  refreshViewers(instanceId: string): void {
    const cast = this.casts.get(instanceId)
    if (!cast) return
    for (const watcher of cast.watchers.values()) this.offer(cast, watcher)
  }

  isWatched(instanceId: string): boolean {
    return (this.casts.get(instanceId)?.watchers.size ?? 0) > 0
  }

  watcherCount(instanceId: string): number {
    return this.casts.get(instanceId)?.watchers.size ?? 0
  }

  /** The clients watching the browser. */
  watchersOf(instanceId: string): string[] {
    return [...(this.casts.get(instanceId)?.watchers.keys() ?? [])]
  }

  /** The browsers a client watches. */
  watchedBy(clientId: string): string[] {
    return [...this.casts.values()].filter(cast => cast.watchers.has(clientId)).map(cast => cast.instanceId)
  }

  /** The newest frame's JPEG size and the page size it shows, for scaling input; null before any frame. */
  frameGeometry(instanceId: string): { width: number; height: number; pageWidth: number; pageHeight: number } | null {
    const latest = this.casts.get(instanceId)?.latest
    return latest ? { width: latest.width, height: latest.height, pageWidth: latest.pageWidth, pageHeight: latest.pageHeight } : null
  }

  // -- Inside ----------------------------------------------------------------

  private newCast(instanceId: string): Cast {
    const cast: Cast = { instanceId, watchers: new Map(), box: null, starting: null, latest: null, seq: 0, linger: null, generation: 0 }
    this.casts.set(instanceId, cast)
    return cast
  }

  private dropCast(cast: Cast): void {
    if (this.casts.get(cast.instanceId) !== cast) return
    this.casts.delete(cast.instanceId)
    if (cast.linger !== null) this.clock.clearTimeout(cast.linger)
    cast.linger = null
    cast.latest = null
    cast.generation++
    if (cast.box !== null || cast.starting !== null) {
      cast.box = null
      // A screencast still starting is stopped once it has started
      void (cast.starting ?? Promise.resolve()).then(() => this.options.source.stop(cast.instanceId)).catch(() => {})
    }
  }

  private countWatchers(): void {
    let count = 0
    for (const cast of this.casts.values()) count += cast.watchers.size
    this.options.metrics?.setWatchers(count)
  }

  private removeWatcher(cast: Cast, watcher: Watcher): void {
    if (watcher.timer !== null) this.clock.clearTimeout(watcher.timer)
    watcher.timer = null
    cast.watchers.delete(watcher.clientId)
    this.countWatchers()
    this.log.info(`browser.watch instance=${cast.instanceId} watchers=${cast.watchers.size}`)
    if (cast.watchers.size > 0 || cast.linger !== null) return
    // The last one left: the screencast goes on a while, for a panel that opens again
    cast.linger = this.clock.setTimeout(() => {
      cast.linger = null
      if (cast.watchers.size === 0) this.dropCast(cast)
    }, this.limits.lingerMs)
  }

  /** The box every watcher's frames fit: the largest any of them asked for, within the limit. */
  private wantedBox(cast: Cast): { maxWidth: number; maxHeight: number } {
    const page = this.options.source.pageSize(cast.instanceId) ?? BROWSER_LIVE_VIEW_LIMITS.view
    let maxWidth = 0
    let maxHeight = 0
    for (const watcher of cast.watchers.values()) {
      const box = frameBox(page, watcher.asked)
      maxWidth = Math.max(maxWidth, box.maxWidth)
      maxHeight = Math.max(maxHeight, box.maxHeight)
    }
    return maxWidth > 0 ? { maxWidth, maxHeight } : frameBox(page)
  }

  private async ensureRunning(cast: Cast): Promise<void> {
    while (cast.starting) await cast.starting
    const wanted = this.wantedBox(cast)
    if (cast.box && cast.box.maxWidth === wanted.maxWidth && cast.box.maxHeight === wanted.maxHeight) return
    const generation = ++cast.generation
    cast.box = wanted
    const starting = this.options.source.start(cast.instanceId, frame => this.onFrame(cast, generation, frame), { ...wanted, quality: this.limits.quality })
    const settled = starting.then(() => {}, () => {})
    cast.starting = settled
    try {
      await starting
    } catch (error) {
      if (cast.generation === generation) cast.box = null
      throw error
    } finally {
      if (cast.starting === settled) cast.starting = null
    }
  }

  private onFrame(cast: Cast, generation: number, frame: { data: string; width: number; height: number; at: number }): void {
    if (cast.generation !== generation || this.casts.get(cast.instanceId) !== cast) return
    const size = jpegSize(frame.data)
    if (!size) return
    // A frame a watcher never got is replaced: dropped for it, never queued
    const previous = cast.latest
    if (previous) for (const watcher of cast.watchers.values()) if (watcher.sentSeq < previous.seq) this.options.metrics?.frameDropped()
    cast.latest = {
      seq: ++cast.seq,
      data: frame.data,
      width: size.width,
      height: size.height,
      pageWidth: frame.width > 0 ? frame.width : size.width,
      pageHeight: frame.height > 0 ? frame.height : size.height,
      at: frame.at,
    }
    for (const watcher of cast.watchers.values()) this.offer(cast, watcher)
  }

  private interval(cast: Cast): number {
    const perSecond = cast.watchers.size >= this.limits.crowdedWatchers ? this.limits.crowdedFramesPerSecond : this.limits.framesPerSecond
    return 1000 / perSecond
  }

  /** Sends the newest frame to the watcher if it has not had it, acknowledged the last one and may see it. */
  private offer(cast: Cast, watcher: Watcher): void {
    const latest = cast.latest
    if (!latest || latest.seq <= watcher.sentSeq || watcher.awaiting !== null || watcher.timer !== null) return
    if (this.options.mayView && !this.options.mayView(cast.instanceId, watcher.clientId)) return
    const wait = watcher.lastSentAt + this.interval(cast) - this.clock.now()
    if (wait > 0) {
      watcher.timer = this.clock.setTimeout(() => {
        watcher.timer = null
        if (cast.watchers.get(watcher.clientId) === watcher) this.offer(cast, watcher)
      }, wait)
      return
    }
    watcher.awaiting = latest.seq
    watcher.sentSeq = latest.seq
    watcher.lastSentAt = this.clock.now()
    this.options.metrics?.frameSent()
    this.options.push(watcher.clientId, cast.instanceId, { seq: latest.seq, data: latest.data, width: latest.width, height: latest.height, at: latest.at })
  }
}
