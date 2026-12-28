/**
 * GIF and video recordings of the runner's browsers (RUN-18 step 5, BRW-08 on desktop).
 *
 * - The frames are the live view's: the recording taps the browser's one screencast (RUN-14), which
 *   runs while it records, watched or not, in a box that fits the recording. At most `fps` times a
 *   second the newest frame goes to the recorder page with the recording's clock and, for a GIF, the
 *   caption of the step under way.
 * - The recorder page is the desktop's (`RECORDER_PAGE_HTML`, `RECORDER_SCRIPT`), a hidden page in a
 *   browser context of its own whose network is cut off (offline, every request and WebSocket
 *   refused). It encodes the GIF itself or records a WebM with Chromium's MediaRecorder.
 * - While a person has the browser the recording pauses, as on desktop: no frame from then is kept,
 *   the paused time is cut, and the recording goes on from a fresh picture of the page.
 * - It stops at 10 minutes of recorded time or 200 MB, whichever comes first; the file is kept and
 *   the agent's next result says why. A recorder page that crashes ends the recording with an error;
 *   the browser goes on.
 * - Files go where `stepArtifactDir` puts a browser's step files (`<config>/browser/artifacts/<owner>/
 *   recordings`), never in the project, with the desktop's JSON sidecar of chapters, captions and the
 *   page. Every text that reaches them, or the GIF's captions, is redacted of values typed by name.
 */

import { closeSync, mkdirSync, openSync, rmSync, writeFileSync, writeSync } from 'node:fs'
import { join } from 'node:path'
import type { Browser, Page } from 'playwright-core'
import type { BrowserRecordingFormat, BrowserRecordingInfo, BrowserRecordingSummary, BrowserStepArtifact } from '@nexgile/shared/protocol'
import { nothingRecorded, RECORDER_PAGE_HTML, RECORDER_SCRIPT } from '@nexgile/server-core/browser/recorder-page'
import type { BrowserHostLog } from './log'

/** A recording stops at the first of these (RUN-18, Proposed). */
export const RECORDING_LIMITS = { maxMs: 10 * 60_000, maxBytes: 200 * 1024 * 1024, checkEveryMs: 1_000 } as const

/** The largest picture a recording keeps (the desktop's). */
export const GIF_MAX = { width: 800, height: 600 } as const
export const VIDEO_MAX = { width: 1280, height: 800 } as const
const DEFAULT_FPS = { gif: 4, webm: 10 } as const
const DEFAULT_CHAPTER_MS = 2_000
const MAX_CHAPTER_MS = 10_000
/** The file crosses from the recorder page in parts of this many bytes. */
const READ_PART_BYTES = 4 * 1024 * 1024
/** How long the recorder page may take to end the file. */
const FINISH_TIMEOUT_MS = 120_000

/** How a recording ended (`runner_browser_recordings_total{format,result}`, `browser.recording`). */
export type BrowserRecordingResultCode = 'saved' | 'time_limit' | 'size_limit' | 'failed' | 'discarded'

export interface BrowserRecordingEvent {
  format: BrowserRecordingFormat
  by: 'agent' | 'user'
  result: BrowserRecordingResultCode
  seconds: number
  bytes: number
}

/** The hidden recorder page, as a recording drives it. */
export interface RecorderPage {
  init(options: { format: BrowserRecordingFormat; fps: number; maxWidth: number; maxHeight: number }): Promise<void>
  frame(base64: string, at: number, caption: string): Promise<void>
  chapter(title: string, description: string, at: number, durationMs: number): Promise<void>
  pause(): Promise<void>
  resume(): Promise<void>
  /** The file's size so far, in bytes. */
  size(): Promise<number>
  /** Ends the file at `at` and keeps it in the page; answers what it holds. */
  finish(at: number): Promise<{ bytes: number; frames: number; width: number; height: number }>
  /** `length` bytes of the finished file from `offset`, base64. */
  read(offset: number, length: number): Promise<string>
  close(): Promise<void>
  /** Runs once when the page crashed or closed without being asked to. */
  onGone(listener: (detail: string) => void): void
}

/** What a recording needs of the browser host. */
export interface RecordingHost<I extends { id: string }> {
  now(): number
  /** Runs `run` every `ms` until the answer is called. */
  every(ms: number, run: () => void): () => void
  openRecorder(): Promise<RecorderPage>
  /** The browser's screencast frames until `untap` (the live view's). */
  tap(instance: I, onFrame: (frame: { data: string }) => void, box: { maxWidth: number; maxHeight: number }): Promise<void>
  untap(instance: I): void
  /** A JPEG of the page now that fits `box`, base64; null without one. */
  picture(instance: I, box: { maxWidth: number; maxHeight: number }): Promise<string | null>
  /** The step under way (or the last one), or the page's title. */
  caption(instance: I): string
  /** The browser's page now, for the sidecar. */
  page(instance: I): { url: string; title: string; name: string }
  dir(instance: I): string
  /** A person has the browser now. */
  personHasIt(instance: I): boolean
  /** Values typed by name become `[NAME]`. */
  redact(text: string): string
  /** The panel's state changed (the recording's toolbar). */
  changed(instance: I): void
  /** A line in the step rail, with the file it links. */
  noteStep(instance: I, text: string, artifact?: BrowserStepArtifact): void
  /** A sentence for the agent's next result. */
  tellAgent(instance: I, text: string): void
  ended?(event: BrowserRecordingEvent): void
  log: BrowserHostLog
  limits?: Partial<typeof RECORDING_LIMITS>
}

interface Recording<I> {
  instance: I
  format: BrowserRecordingFormat
  by: 'agent' | 'user'
  /** The app itself records what the agent does (CWK-4): the agent's own commands do not end it. */
  app?: true
  /** How long it runs at most. */
  maxMs: number
  startedAt: number
  pausedAt: number | null
  pausedTotal: number
  file: string
  fps: number
  box: { maxWidth: number; maxHeight: number }
  page: RecorderPage
  latestFrame: string | null
  sentFrame: string | null
  sentCaption: string | null
  sending: Promise<unknown> | null
  chapters: Array<{ title: string; description?: string; atMs: number; durationMs: number }>
  captions: Array<{ text: string; atMs: number }>
  stopping: Promise<BrowserRecordingSummary> | null
  timers: Array<() => void>
  checking: boolean
  /** Why it stopped on its own: a limit, or the recorder page went away. */
  stoppedBy: 'time' | 'size' | 'gone' | null
  goneDetail: string | null
  /** Each resume asks for a fresh picture; an older answer is dropped. */
  generation: number
}

/** The recording's clock: time since it started, less the time it was paused. */
export function recordingClock(recording: { startedAt: number; pausedAt: number | null; pausedTotal: number }, now: number): number {
  const pausedNow = recording.pausedAt !== null ? now - recording.pausedAt : 0
  return Math.max(0, now - recording.startedAt - recording.pausedTotal - pausedNow)
}

/** A file name from a hint: the page's title or the agent's name for it (the desktop's). */
export function recordingFileName(now: number, hint: string | undefined, format: BrowserRecordingFormat): string {
  const stamp = new Date(now).toISOString().replace(/[:.]/g, '-')
  const name = (hint ?? '').normalize('NFKD').replace(/\p{M}+/gu, '').replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60).replace(/\.(gif|webm)$/i, '')
  return `${stamp}${name ? `-${name}` : ''}.${format}`
}

/** How a saved recording is described to the agent (the desktop's). */
export function describeRecording(summary: BrowserRecordingSummary): string {
  const kind = summary.format === 'gif' ? 'animated GIF' : 'WebM video'
  const seconds = (summary.durationMs / 1000).toFixed(1)
  const chapters = summary.chapters > 0 ? `, ${summary.chapters} chapter${summary.chapters === 1 ? '' : 's'}` : ''
  return `${kind}, ${seconds} s, ${summary.width}×${summary.height}${chapters}`
}

const what = (format: BrowserRecordingFormat) => (format === 'gif' ? 'GIF recording' : 'video recording')

export const recordingRunningError = (format: BrowserRecordingFormat): string =>
  `A ${format === 'gif' ? 'GIF' : 'video'} recording is already running in this browser session. Stop it first.`

/** Why a recording that stopped on its own stopped, for the agent and the step rail. */
export function stoppedOnItsOwn(summary: BrowserRecordingSummary, by: 'time' | 'size' | 'gone', limits: { maxMs: number; maxBytes: number } = RECORDING_LIMITS): string {
  const kind = what(summary.format)
  if (by === 'gone') return `The ${kind} stopped because the recorder closed unexpectedly${summary.error ? ` (${summary.error})` : ''}, so nothing was saved. The browser goes on.`
  const limit = by === 'time'
    ? `${Math.round(limits.maxMs / 60_000)} minutes, the longest a recording runs in the cloud`
    : `${Math.round(limits.maxBytes / (1024 * 1024))} MB, the largest a recording grows in the cloud`
  return summary.error
    ? `The ${kind} stopped at ${limit}, and it could not be saved: ${summary.error}`
    : `The ${kind} stopped at ${limit}. It was saved to ${summary.path} (${describeRecording(summary)}).`
}

/**
 * The recordings of a host's browsers, one at most per browser. The host tells it when a person
 * takes or gives back a browser (`setPaused`) and when a browser goes (`instanceGone`).
 */
export class BrowserRecordings<I extends { id: string }> {
  private readonly recordings = new Map<string, Recording<I>>()
  /** The agent's recording that ended without its stop-video (a person, a limit, a crash), until it asks. */
  private readonly endedForAgent = new Map<string, { summary: BrowserRecordingSummary; reason: 'user' | 'time' | 'size' | 'gone' }>()
  private readonly limits: typeof RECORDING_LIMITS

  constructor(private readonly host: RecordingHost<I>) {
    this.limits = { ...RECORDING_LIMITS, ...host.limits }
  }

  /** Whether the app itself records the browser now (CWK-4). */
  isTheApps(id: string): boolean {
    return this.recordings.get(id)?.app === true
  }

  isRecording(id: string): boolean {
    return this.recordings.has(id)
  }

  /** What the Browser panel shows about a browser's recording. */
  info(id: string): BrowserRecordingInfo | undefined {
    const recording = this.recordings.get(id)
    if (!recording) return undefined
    return {
      format: recording.format,
      by: recording.by,
      startedAt: recording.startedAt,
      paused: recording.pausedAt !== null,
      elapsedMs: recordingClock(recording, this.host.now()),
    }
  }

  /** Starts recording a browser's page. Throws when one already runs, or when the recorder cannot start. */
  async start(instance: I, options: { format: BrowserRecordingFormat; by: 'agent' | 'user'; name?: string; fps?: number; width?: number; height?: number; app?: { maxMs: number } }): Promise<BrowserRecordingInfo> {
    const running = this.recordings.get(instance.id)
    if (running) throw new Error(recordingRunningError(running.format))
    const format: BrowserRecordingFormat = options.format === 'webm' ? 'webm' : 'gif'
    const fps = Math.min(30, Math.max(1, Math.round(Number.isFinite(options.fps) ? options.fps! : DEFAULT_FPS[format])))
    const max = format === 'gif'
      ? GIF_MAX
      : options.width && options.height
        ? { width: Math.min(1920, Math.max(160, options.width)), height: Math.min(1080, Math.max(120, options.height)) }
        : VIDEO_MAX
    const dir = this.host.dir(instance)
    mkdirSync(dir, { recursive: true })
    const now = this.host.now()
    const page = this.host.page(instance)
    const hint = options.name ?? (page.title && page.title !== 'New Tab' ? page.title : page.name)
    const file = join(dir, recordingFileName(now, this.host.redact(hint ?? ''), format))

    let recorder: RecorderPage
    try {
      recorder = await this.host.openRecorder()
      await recorder.init({ format, fps, maxWidth: max.width, maxHeight: max.height })
    } catch (error) {
      throw new Error(`The recorder could not start: ${error instanceof Error ? error.message : String(error)}`)
    }
    // Another start won the race while the recorder opened
    const other = this.recordings.get(instance.id)
    if (other) {
      await recorder.close().catch(() => {})
      throw new Error(recordingRunningError(other.format))
    }
    const recording: Recording<I> = {
      instance,
      format,
      by: options.by,
      ...(options.app ? { app: true } : {}),
      maxMs: options.app?.maxMs ?? this.limits.maxMs,
      startedAt: now,
      pausedAt: null,
      pausedTotal: 0,
      file,
      fps,
      box: { maxWidth: max.width, maxHeight: max.height },
      page: recorder,
      latestFrame: null,
      sentFrame: null,
      sentCaption: null,
      sending: null,
      chapters: [],
      captions: [],
      stopping: null,
      timers: [],
      checking: false,
      stoppedBy: null,
      goneDetail: null,
      generation: 0,
    }
    this.recordings.set(instance.id, recording)
    this.endedForAgent.delete(instance.id)
    recorder.onGone((detail) => {
      if (this.recordings.get(instance.id) !== recording || recording.stopping) return
      recording.stoppedBy = 'gone'
      recording.goneDetail = detail
      void this.stop(instance, recording.by)
    })
    // A recording started while a person has the browser waits until they give it back
    if (this.host.personHasIt(instance)) recording.pausedAt = now
    try {
      await this.host.tap(instance, (frame) => {
        if (this.recordings.get(instance.id) === recording && recording.pausedAt === null && !recording.stopping && frame.data) recording.latestFrame = frame.data
      }, recording.box)
    } catch (error) {
      this.recordings.delete(instance.id)
      await recorder.close().catch(() => {})
      throw new Error(`The recording could not start: ${error instanceof Error ? error.message : String(error)}`)
    }
    if (recording.pausedAt === null) await this.freshPicture(instance, recording)
    recording.timers.push(this.host.every(Math.round(1000 / fps), () => { void this.pump(instance, recording) }))
    recording.timers.push(this.host.every(this.limits.checkEveryMs, () => { void this.checkLimits(instance, recording) }))
    void this.pump(instance, recording)
    if (options.by === 'user') this.host.noteStep(instance, format === 'gif' ? 'You started a GIF recording' : 'You started a video recording')
    this.host.log.info(`[browser-host] recording started id=${instance.id} format=${format} by=${options.by}`)
    this.host.changed(instance)
    return this.info(instance.id)!
  }

  /** Stops a browser's recording and keeps its file. Null when none runs. */
  stop(instance: I, by: 'agent' | 'user'): Promise<BrowserRecordingSummary> | null {
    const recording = this.recordings.get(instance.id)
    if (!recording) return null
    if (recording.stopping) return recording.stopping
    recording.stopping = this.finish(instance, recording).then((summary) => {
      if (this.recordings.get(instance.id) === recording) this.recordings.delete(instance.id)
      const result: BrowserRecordingResultCode = summary.error ? 'failed' : recording.stoppedBy === 'time' ? 'time_limit' : recording.stoppedBy === 'size' ? 'size_limit' : 'saved'
      this.reportEnd(recording, result, summary)
      const onItsOwn = recording.stoppedBy
      if (onItsOwn) {
        const text = stoppedOnItsOwn(summary, onItsOwn, { ...this.limits, maxMs: recording.maxMs })
        if (recording.by === 'agent') {
          this.endedForAgent.set(instance.id, { summary, reason: onItsOwn })
          if (!recording.app) this.host.tellAgent(instance, text)
        }
        this.host.noteStep(instance, text, summary.error ? undefined : { kind: 'recording', path: summary.path })
      } else if (by === 'user') {
        this.host.noteStep(instance, summary.error ? `The recording could not be saved: ${summary.error}` : 'Recording saved',
          summary.error ? undefined : { kind: 'recording', path: summary.path })
        // The agent's own recording: its next stop-video says what happened to it
        if (recording.by === 'agent') this.endedForAgent.set(instance.id, { summary, reason: 'user' })
      }
      this.host.changed(instance)
      return summary
    })
    this.host.changed(instance)
    return recording.stopping
  }

  /** A chapter card in a browser's recording. */
  async chapter(instance: I, title: string, description?: string, durationMs?: number): Promise<void> {
    const recording = this.recordings.get(instance.id)
    if (!recording || recording.stopping) throw new Error('No recording is running in this browser session.')
    const duration = Math.min(MAX_CHAPTER_MS, Math.max(500, Number.isFinite(durationMs) ? durationMs! : DEFAULT_CHAPTER_MS))
    if (recording.sending) await recording.sending
    if (recording.sentFrame === null) await this.pump(instance, recording, true)
    const at = recordingClock(recording, this.host.now())
    const safeTitle = this.host.redact(title)
    const safeDescription = description ? this.host.redact(description) : undefined
    recording.chapters.push({ title: safeTitle, ...(safeDescription ? { description: safeDescription } : {}), atMs: at, durationMs: duration })
    await recording.page.chapter(safeTitle, safeDescription ?? '', at, duration)
  }

  /** A person took the browser (or gave it back): the recording pauses (or goes on). */
  setPaused(instance: I, paused: boolean): void {
    const recording = this.recordings.get(instance.id)
    if (!recording || recording.stopping) return
    const now = this.host.now()
    if (paused && recording.pausedAt === null) {
      recording.pausedAt = now
      // Nothing they see is recorded, not even the frame that came last
      recording.latestFrame = null
      if (recording.format === 'webm') void recording.page.pause().catch(() => {})
    } else if (!paused && recording.pausedAt !== null) {
      recording.pausedTotal += now - recording.pausedAt
      recording.pausedAt = null
      recording.latestFrame = null
      recording.sentFrame = null
      if (recording.format === 'webm') void recording.page.resume().catch(() => {})
      // What the page shows now, not the picture from before the pause
      void this.freshPicture(instance, recording)
    } else {
      return
    }
    this.host.changed(instance)
  }

  /**
   * The agent's recording that ended without its stop-video, once: why and where it went. Null when
   * none did.
   */
  takeEndedForAgent(id: string): { summary: BrowserRecordingSummary; reason: 'user' | 'time' | 'size' | 'gone' } | null {
    const ended = this.endedForAgent.get(id) ?? null
    this.endedForAgent.delete(id)
    return ended
  }

  /** The browser closed: its recording is kept as it is. */
  instanceGone(instance: I): void {
    this.endedForAgent.delete(instance.id)
    const recording = this.recordings.get(instance.id)
    if (!recording || recording.stopping) return
    void this.stop(instance, recording.by)?.catch(() => {})
  }

  /** The chat was deleted: its recording ends with no file (its folder goes with it). */
  async discard(instance: I): Promise<void> {
    this.endedForAgent.delete(instance.id)
    const recording = this.recordings.get(instance.id)
    if (!recording) return
    this.recordings.delete(instance.id)
    this.clearTimers(recording)
    this.host.untap(instance)
    if (recording.stopping) await recording.stopping.catch(() => {})
    else {
      await recording.page.close().catch(() => {})
      this.reportEnd(recording, 'discarded', { bytes: 0, durationMs: recordingClock(recording, this.host.now()) })
    }
  }

  /** Every recording ends (the runner stops): each is kept as it is. */
  async stopAll(): Promise<void> {
    const stopping: Array<Promise<unknown>> = []
    for (const recording of this.recordings.values()) {
      stopping.push((recording.stopping ?? this.stop(recording.instance, recording.by) ?? Promise.resolve()).catch(() => {}))
    }
    await Promise.all(stopping)
  }

  // -- Inside ----------------------------------------------------------------

  private clearTimers(recording: Recording<I>): void {
    for (const clear of recording.timers.splice(0)) clear()
  }

  private reportEnd(recording: Recording<I>, result: BrowserRecordingResultCode, summary: { bytes: number; durationMs: number }): void {
    const seconds = Math.round(summary.durationMs / 100) / 10
    this.host.log.info(`[browser-host] recording ended format=${recording.format} by=${recording.by} result=${result} seconds=${seconds} bytes=${summary.bytes}`)
    try {
      this.host.ended?.({ format: recording.format, by: recording.by, result, seconds, bytes: summary.bytes })
    } catch {
      // A metric is never worth a recording
    }
  }

  /** A first picture (or the first after a pause): what the page shows now. */
  private async freshPicture(instance: I, recording: Recording<I>): Promise<void> {
    const generation = ++recording.generation
    try {
      const picture = await this.host.picture(instance, recording.box)
      if (picture && recording.generation === generation && recording.pausedAt === null && !recording.stopping && recording.latestFrame === null) {
        recording.latestFrame = picture
        void this.pump(instance, recording)
      }
    } catch {
      // The screencast's own next frame will do
    }
  }

  /** Sends the newest frame when it (or the caption) changed and nothing is on its way. */
  private pump(instance: I, recording: Recording<I>, force = false): Promise<unknown> | null {
    if (recording.pausedAt !== null || (recording.stopping && !force)) return null
    if (recording.sending) return recording.sending
    const frame = recording.latestFrame
    if (!frame) return null
    const caption = recording.format === 'gif' ? this.host.redact(this.host.caption(instance)) : ''
    if (!force && frame === recording.sentFrame && caption === recording.sentCaption) return null
    recording.sentFrame = frame
    const at = recordingClock(recording, this.host.now())
    if (caption !== recording.sentCaption) recording.captions.push({ text: caption, atMs: at })
    recording.sentCaption = caption
    recording.sending = recording.page.frame(frame, at, caption)
      .catch((error) => this.host.log.warn(`[browser-host] recorder frame failed id=${instance.id}: ${error instanceof Error ? error.message : String(error)}`))
      .finally(() => { recording.sending = null })
    return recording.sending
  }

  /** Stops the recording at its longest time (10 minutes, unless the app gave another) or 200 MB. */
  private async checkLimits(instance: I, recording: Recording<I>): Promise<void> {
    if (recording.stopping || recording.checking || this.recordings.get(instance.id) !== recording) return
    if (recordingClock(recording, this.host.now()) >= recording.maxMs) {
      recording.stoppedBy = 'time'
      void this.stop(instance, recording.by)
      return
    }
    recording.checking = true
    try {
      const size = await recording.page.size()
      if (size >= this.limits.maxBytes && !recording.stopping && this.recordings.get(instance.id) === recording) {
        recording.stoppedBy = 'size'
        void this.stop(instance, recording.by)
      }
    } catch {
      // The recorder's own failure ends it through onGone
    } finally {
      recording.checking = false
    }
  }

  private async finish(instance: I, recording: Recording<I>): Promise<BrowserRecordingSummary> {
    this.clearTimers(recording)
    this.host.untap(instance)
    if (recording.sending) await recording.sending
    // The last picture always reaches the file
    if (recording.pausedAt === null && recording.stoppedBy !== 'gone') await this.pump(instance, recording, true)
    const durationMs = Math.min(recordingClock(recording, this.host.now()), recording.stoppedBy === 'time' ? recording.maxMs : Number.POSITIVE_INFINITY)
    const sidecarPath = `${recording.file}.json`
    const base = { path: recording.file, sidecarPath, format: recording.format, durationMs, chapters: recording.chapters.length }
    try {
      if (recording.stoppedBy === 'gone') throw new Error(recording.goneDetail ?? 'the recorder closed')
      const done = await withTimeout(recording.page.finish(durationMs), FINISH_TIMEOUT_MS, 'The recorder took too long to end the file.')
      if (!(done.bytes > 0)) throw new Error(nothingRecorded(recording))
      await this.writeFile(recording, done.bytes)
      const page = this.host.page(instance)
      writeFileSync(sidecarPath, this.host.redact(JSON.stringify({
        format: recording.format,
        durationMs,
        size: { width: done.width, height: done.height },
        chapters: recording.chapters,
        captions: recording.captions,
        page: { url: page.url, title: page.title },
      }, null, 2)))
      return { ...base, bytes: done.bytes, frames: done.frames, width: done.width, height: done.height }
    } catch (error) {
      rmSync(recording.file, { force: true })
      rmSync(sidecarPath, { force: true })
      return { ...base, bytes: 0, frames: 0, width: 0, height: 0, error: this.host.redact(error instanceof Error ? error.message : String(error)) }
    } finally {
      await recording.page.close().catch(() => {})
    }
  }

  /** The finished file, from the recorder page in parts. */
  private async writeFile(recording: Recording<I>, bytes: number): Promise<void> {
    const fd = openSync(recording.file, 'w', 0o600)
    try {
      let written = 0
      while (written < bytes) {
        const part = Buffer.from(await withTimeout(recording.page.read(written, Math.min(READ_PART_BYTES, bytes - written)), FINISH_TIMEOUT_MS, 'The recorder took too long to hand the file over.'), 'base64')
        if (part.length === 0) throw new Error('The recorder handed over less than it recorded.')
        writeSync(fd, part)
        written += part.length
      }
    } finally {
      closeSync(fd)
    }
  }
}

function withTimeout<T>(work: Promise<T>, ms: number, message: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | null = null
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(message)), ms)
    ;(timer as { unref?: () => void }).unref?.()
  })
  return Promise.race([work, timeout]).finally(() => { if (timer) clearTimeout(timer) })
}

type RecorderApi = {
  init(options: unknown): boolean
  frame(base64: string, at: number, caption: string): Promise<number>
  chapter(title: string, description: string, at: number, durationMs: number): Promise<boolean>
  pause(): boolean
  resume(): boolean
  size(): number
  finish(at: number): Promise<{ bytes: number; frames: number; width: number; height: number }>
  read(offset: number, length: number): string
}
declare const window: { __nexgileRecorder: RecorderApi }

/**
 * The recorder page on the runner's Chromium: a context of its own, offline, every request and
 * WebSocket refused, no downloads and no service workers, with the desktop's page and script.
 */
export async function openRecorderPage(browser: Browser, log: BrowserHostLog): Promise<RecorderPage & { evaluateForTest(script: string): Promise<unknown> }> {
  const context = await browser.newContext({ offline: true, acceptDownloads: false, serviceWorkers: 'block', viewport: { width: 320, height: 240 } })
  let page: Page
  let closing = false
  const goneListeners: Array<(detail: string) => void> = []
  let goneSaid = false
  const gone = (detail: string) => {
    if (closing || goneSaid) return
    goneSaid = true
    log.warn(`[browser-host] recorder page gone: ${detail}`)
    for (const listener of goneListeners) listener(detail)
  }
  try {
    await context.route('**/*', route => route.abort('blockedbyclient'))
    await context.routeWebSocket(/.*/, ws => { void ws.close({ code: 1008, reason: 'The recorder has no network.' }) })
    page = await context.newPage()
    await page.setContent(RECORDER_PAGE_HTML)
    await page.evaluate(RECORDER_SCRIPT)
  } catch (error) {
    await context.close().catch(() => {})
    throw error
  }
  const disconnected = () => gone('the browser process ended')
  page.on('crash', () => gone('the recorder page crashed'))
  page.on('close', () => gone('the recorder page closed'))
  browser.on('disconnected', disconnected)
  return {
    init: async options => { await page.evaluate(o => window.__nexgileRecorder.init(o), options) },
    frame: async (base64, at, caption) => { await page.evaluate(([b, a, c]) => window.__nexgileRecorder.frame(b, a, c), [base64, at, caption] as const) },
    chapter: async (title, description, at, durationMs) => { await page.evaluate(([t, d, a, ms]) => window.__nexgileRecorder.chapter(t, d, a, ms), [title, description, at, durationMs] as const) },
    pause: async () => { await page.evaluate(() => window.__nexgileRecorder.pause()) },
    resume: async () => { await page.evaluate(() => window.__nexgileRecorder.resume()) },
    size: () => page.evaluate(() => window.__nexgileRecorder.size()),
    finish: at => page.evaluate(a => window.__nexgileRecorder.finish(a), at),
    read: (offset, length) => page.evaluate(([o, l]) => window.__nexgileRecorder.read(o, l), [offset, length] as const),
    close: async () => {
      closing = true
      browser.off('disconnected', disconnected)
      await context.close().catch(() => {})
    },
    onGone: (listener) => { goneListeners.push(listener) },
    /** Tests only: a script in the recorder page (its network is checked this way). */
    evaluateForTest: script => page.evaluate(script),
  }
}
