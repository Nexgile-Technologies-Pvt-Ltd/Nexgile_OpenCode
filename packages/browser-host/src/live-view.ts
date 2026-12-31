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
 * watcher that acknowledges late gets that one. Frames are never written anywhere. When every watcher
 * has left its frame unacknowledged for `STALLED_PAUSE_MS` (2 s) and the page still paints, the
 * screencast stops (Chromium encodes no pictures for nobody) and starts again with the next
 * acknowledgement, which gets the newest frame at once.
 *
 * Who may see the picture is asked of `mayView` for each frame (RUN-14 step 5: while a member signs
 * in, only their clients get it); `refreshViewers` sends the newest frame to those who may see it
 * again.
 *
 * A recording (RUN-18) takes its frames from the same screencast with `tap`: while it lasts the
 * screencast runs (watched or not, and never stopped as stalled), in a box that fits the recording's
 * size as well as the watchers', and each whole frame reaches it as it comes. `untap` lets it go.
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

/** The JPEG's size, and the size in CSS pixels of the page it shows (input scales from one to the other). */
export interface FrameShape { width: number; height: number; pageWidth: number; pageHeight: number }

interface Watcher {
  clientId: string
  asked: BrowserPanelWatchOptions
  /** The seq of the frame sent and not yet acknowledged. */
  awaiting: number | null
  /** The shape of that frame, and of the last one the client said it drew: its input is measured on that picture. */
  sent: FrameShape | null
  drawn: FrameShape | null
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

/** A frame as a tap gets it: the JPEG, its size, and the page's size in CSS pixels it shows. */
export interface LiveViewTapFrame {
  data: string
  width: number
  height: number
  pageWidth: number
  pageHeight: number
  at: number
}

interface Tap {
  box: { maxWidth: number; maxHeight: number }
  onFrame(frame: LiveViewTapFrame): void
}

interface Cast {
  instanceId: string
  watchers: Map<string, Watcher>
  /** Recordings that take every frame (RUN-18), by their id. */
  taps: Map<string, Tap>
  /** The screencast runs (or is starting) with this box. */
  box: { maxWidth: number; maxHeight: number } | null
  starting: Promise<void> | null
  latest: Frame | null
  seq: number
  linger: unknown
  /** Frames that come from a screencast started before `generation` are not shown. */
  generation: number
  /** Faulty frames (`frameFault`) dropped since the last whole one, and the screencast's start again they asked for. */
  cutFrames: number
  recapture: unknown
  /** Stopped because every watcher stalled (`STALLED_PAUSE_MS`); the next ack starts it again. */
  paused: boolean
}

/**
 * Why a frame is not a whole picture of the page in the running screencast's box, or null when it is.
 * `cut`: Chromium cut it while the page changed size, so the picture does not have the shape of the
 * page it says it shows (a 390 x 844 page came as 390 x 757, a 1920 x 1200 one as 1280 x 742).
 * `other-box`: it was made for the box of the screencast before (a 390 x 844 page as 370 x 800, fitted
 * into 1280 x 800 after the box became 800 x 1280); a frame is never smaller than its page fitted into
 * the box at one device pixel per CSS pixel, nor larger than the box. Rounding to whole pixels is
 * neither, and a frame that names no page size is taken as it is.
 */
export function frameFault(
  picture: { width: number; height: number },
  page: { width: number; height: number },
  box: { maxWidth: number; maxHeight: number } | null,
): 'cut' | 'other-box' | null {
  if (!(page.width > 0 && page.height > 0 && picture.width > 0 && picture.height > 0)) return null
  const expected = picture.width * page.height / page.width
  if (Math.abs(picture.height - expected) > Math.max(2, expected * 0.01)) return 'cut'
  if (!box) return null
  if (picture.width > box.maxWidth + 1 || picture.height > box.maxHeight + 1) return 'other-box'
  const least = Math.min(1, box.maxWidth / page.width, box.maxHeight / page.height)
  return picture.width < Math.floor(page.width * least) - 2 ? 'other-box' : null
}

/** At most this many faulty frames in a row are dropped, each starting the screencast again after `CUT_FRAME_RECAPTURE_MS`; after that frames are sent as they come. */
export const CUT_FRAMES_DROPPED = 3
export const CUT_FRAME_RECAPTURE_MS = 100
/** A painting page's screencast stops once every watcher has left a frame unacknowledged this long. */
export const STALLED_PAUSE_MS = 2_000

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
        if (!this.inUse(cast)) this.dropCast(cast)
        throw new Error(BROWSER_LIVE_VIEW_MESSAGES.tooManyWatchers)
      }
      watcher = { clientId, asked: {}, awaiting: null, sent: null, drawn: null, sentSeq: 0, lastSentAt: Number.NEGATIVE_INFINITY, timer: null }
      cast.watchers.set(clientId, watcher)
      this.countWatchers()
      this.log.info(`browser.watch instance=${instanceId} watchers=${cast.watchers.size}`)
    }
    watcher.asked = { ...asked }
    cast.paused = false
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

  /**
   * A recording takes the browser's frames (RUN-18): the screencast runs, in a box that fits `box`
   * too, until `untap`. Throws "This browser is no longer open." like `watch`.
   */
  async tap(instanceId: string, tapId: string, onFrame: (frame: LiveViewTapFrame) => void, box: { maxWidth: number; maxHeight: number }): Promise<void> {
    if (!this.options.source.exists(instanceId)) throw new Error(BROWSER_LIVE_VIEW_MESSAGES.closed)
    const cast = this.casts.get(instanceId) ?? this.newCast(instanceId)
    const tap: Tap = { box: { ...box }, onFrame }
    cast.taps.set(tapId, tap)
    cast.paused = false
    if (cast.linger !== null) {
      this.clock.clearTimeout(cast.linger)
      cast.linger = null
    }
    try {
      await this.ensureRunning(cast)
    } catch (error) {
      if (cast.taps.get(tapId) === tap) this.untap(instanceId, tapId)
      throw error
    }
  }

  /** The recording is over: it takes no more frames, and the screencast stops once nobody watches. */
  untap(instanceId: string, tapId: string): void {
    const cast = this.casts.get(instanceId)
    if (!cast || !cast.taps.delete(tapId)) return
    this.lingerIfUnused(cast)
  }

  isTapped(instanceId: string): boolean {
    return (this.casts.get(instanceId)?.taps.size ?? 0) > 0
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
    watcher.drawn = watcher.sent
    this.offer(cast, watcher)
    if (cast.paused) this.resume(cast)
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
    cast.taps.clear()
    this.dropCast(cast)
    this.countWatchers()
    if (hadWatchers > 0) this.log.info(`browser.watch instance=${instanceId} watchers=0 reason=closed`)
  }

  /**
   * The page is being resized: frames of the running screencast are dropped (they show it mid-resize)
   * until `restart`, or the next watcher, starts another one.
   */
  hold(instanceId: string): void {
    const cast = this.casts.get(instanceId)
    if (!cast) return
    cast.generation++
    cast.latest = null
    cast.box = null
    cast.cutFrames = 0
  }

  /**
   * The page's size changed (a person's view size, the agent's window size or device): the
   * screencast starts again, so the next frame has the new size; frames of the old size are not sent.
   */
  async restart(instanceId: string): Promise<void> {
    const cast = this.casts.get(instanceId)
    if (!cast || !this.inUse(cast)) return
    cast.box = null
    cast.latest = null
    cast.cutFrames = 0
    cast.paused = false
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

  /**
   * The shape of the frame that `clientId` sees, for scaling its input: the last one it said it drew, since the newest one may have
   * another size while it is on its way. Without either, the newest frame's; null before any frame.
   */
  frameGeometry(instanceId: string, clientId?: string): FrameShape | null {
    const cast = this.casts.get(instanceId)
    const drawn = clientId === undefined ? null : cast?.watchers.get(clientId)?.drawn
    if (drawn) return { ...drawn }
    const latest = cast?.latest
    return latest ? { width: latest.width, height: latest.height, pageWidth: latest.pageWidth, pageHeight: latest.pageHeight } : null
  }

  // -- Inside ----------------------------------------------------------------

  private newCast(instanceId: string): Cast {
    const cast: Cast = { instanceId, watchers: new Map(), taps: new Map(), box: null, starting: null, latest: null, seq: 0, linger: null, generation: 0, cutFrames: 0, recapture: null, paused: false }
    this.casts.set(instanceId, cast)
    return cast
  }

  private dropCast(cast: Cast): void {
    if (this.casts.get(cast.instanceId) !== cast) return
    this.casts.delete(cast.instanceId)
    if (cast.linger !== null) this.clock.clearTimeout(cast.linger)
    cast.linger = null
    if (cast.recapture !== null) this.clock.clearTimeout(cast.recapture)
    cast.recapture = null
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
    this.lingerIfUnused(cast)
  }

  /** A watcher or a recording takes the screencast's frames. */
  private inUse(cast: Cast): boolean {
    return cast.watchers.size > 0 || cast.taps.size > 0
  }

  /** The last one left: the screencast goes on a while, for a panel that opens again. */
  private lingerIfUnused(cast: Cast): void {
    if (this.inUse(cast) || cast.linger !== null) return
    cast.linger = this.clock.setTimeout(() => {
      cast.linger = null
      if (!this.inUse(cast)) this.dropCast(cast)
    }, this.limits.lingerMs)
  }

  /** The box every watcher's (and recording's) frames fit: the largest any of them asked for, within the limit. */
  private wantedBox(cast: Cast): { maxWidth: number; maxHeight: number } {
    const page = this.options.source.pageSize(cast.instanceId) ?? BROWSER_LIVE_VIEW_LIMITS.view
    let maxWidth = 0
    let maxHeight = 0
    for (const asked of [...[...cast.watchers.values()].map(watcher => watcher.asked), ...[...cast.taps.values()].map(tap => tap.box)]) {
      const box = frameBox(page, asked)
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
    // A cut frame, or one of the box before, is not sent: the screencast starts again for a whole one
    // (a still page paints no other)
    const cut = frameFault(size, frame, cast.box) !== null
    if (cut && cast.cutFrames < CUT_FRAMES_DROPPED) {
      cast.cutFrames++
      this.recapture(cast)
      return
    }
    if (!cut) cast.cutFrames = 0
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
    const { data, width, height, pageWidth, pageHeight, at } = cast.latest
    for (const tap of cast.taps.values()) {
      try {
        tap.onFrame({ data, width, height, pageWidth, pageHeight, at })
      } catch (error) {
        this.log.warn(`[browser-host] a recording's frame failed instance=${cast.instanceId}: ${error instanceof Error ? error.message : String(error)}`)
      }
    }
    this.pauseIfStalled(cast)
  }

  /**
   * Stops the screencast while every watcher has left a frame unacknowledged for `STALLED_PAUSE_MS`
   * (a stalled or hidden client): the newest frame is kept for the first one to acknowledge.
   */
  private pauseIfStalled(cast: Cast): void {
    // A recording never stalls: it takes each frame as it comes
    if (cast.paused || cast.watchers.size === 0 || cast.taps.size > 0 || cast.box === null || cast.starting !== null) return
    const now = this.clock.now()
    for (const watcher of cast.watchers.values()) {
      if (watcher.awaiting === null || now - watcher.lastSentAt < STALLED_PAUSE_MS) return
    }
    cast.paused = true
    cast.generation++
    cast.box = null
    if (cast.recapture !== null) this.clock.clearTimeout(cast.recapture)
    cast.recapture = null
    void this.options.source.stop(cast.instanceId).catch(() => {})
  }

  /** A watcher acknowledged while the screencast was stopped for stalled watchers: it starts again. */
  private resume(cast: Cast): void {
    cast.paused = false
    void this.ensureRunning(cast).catch((error) => {
      this.log.warn(`[browser-host] live view not started again instance=${cast.instanceId}: ${error instanceof Error ? error.message : String(error)}`)
    })
  }

  /** Starts the screencast again a moment after a cut frame, so the page sends a whole one. */
  private recapture(cast: Cast): void {
    if (cast.recapture !== null) return
    cast.recapture = this.clock.setTimeout(() => {
      cast.recapture = null
      if (this.casts.get(cast.instanceId) !== cast || !this.inUse(cast) || cast.paused) return
      cast.box = null
      void this.ensureRunning(cast).catch((error) => {
        this.log.warn(`[browser-host] live view not started again instance=${cast.instanceId}: ${error instanceof Error ? error.message : String(error)}`)
      })
    }, CUT_FRAME_RECAPTURE_MS)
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
    watcher.sent = { width: latest.width, height: latest.height, pageWidth: latest.pageWidth, pageHeight: latest.pageHeight }
    watcher.sentSeq = latest.seq
    watcher.lastSentAt = this.clock.now()
    this.options.metrics?.frameSent()
    this.options.push(watcher.clientId, cast.instanceId, { seq: latest.seq, data: latest.data, width: latest.width, height: latest.height, at: latest.at })
  }
}
