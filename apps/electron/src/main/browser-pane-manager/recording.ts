/**
 * GIF and video recording of a browser (BRW-08).
 *
 * A recording follows the browser's page through the CDP screencast. Frames go to a hidden
 * recorder window (`recorder-page.ts`) at most `fps` times a second, with the recording's own
 * clock and, for a GIF, the caption of the step under way; it encodes the GIF itself, or records
 * a WebM with Chromium's MediaRecorder (no ffmpeg needed). Chapters are cards drawn over the
 * picture. While the user has the browser (Take over, a request, a security check) the recording
 * pauses: nothing they do is recorded, and the paused time is cut. Files are kept in the app's
 * own browser folder (never the project's), with a JSON sidecar of chapters and captions, and
 * the step rail links them ("Open the recording").
 *
 * Started by the agent (`start-video`, `video-chapter`, `stop-video`) or by the user with the
 * Browser panel's "Record a GIF of this session".
 *
 * Part of BrowserPaneManager. Functions that take `this: BrowserPaneManager` are the bodies of
 * BrowserPaneManager methods; the class delegates to them.
 */

import { mkdirSync, writeFileSync } from 'fs'
import { join } from 'path'
import { BrowserWindow } from 'electron'
import type { BrowserRecordingAction, BrowserRecordingFormat, BrowserRecordingInfo, BrowserRecordingResult, BrowserRecordingSummary } from '@nexgile/shared/protocol'
import { mainLog } from '../logger'
import { RECORDER_PAGE_HTML, RECORDER_SCRIPT } from './recorder-page'
import { stepArtifactDir } from './steps'
import type { BrowserInstance } from './types'
import type { BrowserPaneManager } from '../browser-pane-manager'

/** The largest picture a recording keeps. */
const GIF_MAX = { width: 800, height: 600 }
const VIDEO_MAX = { width: 1280, height: 800 }
const DEFAULT_FPS = { gif: 4, webm: 10 } as const
const DEFAULT_CHAPTER_MS = 2_000
const MAX_CHAPTER_MS = 10_000

export interface BrowserRecording {
  format: BrowserRecordingFormat
  by: 'agent' | 'user'
  startedAt: number
  pausedAt: number | null
  pausedTotal: number
  file: string
  fps: number
  window: BrowserWindow
  latestFrame: string | null
  sentFrame: string | null
  sentCaption: string | null
  pumpTimer: ReturnType<typeof setInterval> | null
  sending: Promise<unknown> | null
  chapters: Array<{ title: string; description?: string; atMs: number; durationMs: number }>
  captions: Array<{ text: string; atMs: number }>
  stopping: Promise<BrowserRecordingSummary> | null
}

/** The recording's clock: time since it started, less the time it was paused. */
export function recordingClock(recording: BrowserRecording, now = Date.now()): number {
  const pausedNow = recording.pausedAt !== null ? now - recording.pausedAt : 0
  return Math.max(0, now - recording.startedAt - recording.pausedTotal - pausedNow)
}

/** What the Browser panel shows about a browser's recording. */
export function recordingInfo(recording: BrowserRecording | null): BrowserRecordingInfo | undefined {
  if (!recording) return undefined
  return {
    format: recording.format,
    by: recording.by,
    startedAt: recording.startedAt,
    paused: recording.pausedAt !== null,
    elapsedMs: recordingClock(recording),
  }
}

/** A file name from a hint: the page's title or the agent's name for it. */
export function recordingFileName(now: number, hint: string | undefined, format: BrowserRecordingFormat): string {
  const stamp = new Date(now).toISOString().replace(/[:.]/g, '-')
  const name = (hint ?? '').normalize('NFKD').replace(/\p{M}+/gu, '').replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60).replace(/\.(gif|webm)$/i, '')
  return `${stamp}${name ? `-${name}` : ''}.${format}`
}

/** The step under way (or the last one), as a GIF's caption. */
function currentCaption(instance: BrowserInstance): string {
  const steps = instance.steps.list()
  for (let i = steps.length - 1; i >= 0; i--) {
    const step = steps[i]!
    if (step.status !== 'note') return step.label
  }
  return instance.title && instance.title !== 'New Tab' ? instance.title : ''
}

async function evalIn<T>(recording: BrowserRecording, script: string): Promise<T> {
  if (recording.window.isDestroyed()) throw new Error('The recorder is gone.')
  return recording.window.webContents.executeJavaScript(script, true) as Promise<T>
}

/** Send the latest frame when it (or the caption) changed and nothing is on its way. */
function pump(instance: BrowserInstance, recording: BrowserRecording, force = false): Promise<unknown> | null {
  if (recording.pausedAt !== null || recording.stopping && !force) return null
  if (recording.sending) return recording.sending
  const frame = recording.latestFrame
  if (!frame) return null
  const caption = recording.format === 'gif' ? currentCaption(instance) : ''
  if (!force && frame === recording.sentFrame && caption === recording.sentCaption) return null
  recording.sentFrame = frame
  if (caption !== recording.sentCaption) recording.captions.push({ text: caption, atMs: recordingClock(recording) })
  recording.sentCaption = caption
  const at = recordingClock(recording)
  recording.sending = evalIn(recording, `window.__nexgileRecorder.frame(${JSON.stringify(frame)}, ${at}, ${JSON.stringify(caption)})`)
    .catch((error) => mainLog.warn(`[browser-pane] recorder frame failed id=${instance.id}: ${error instanceof Error ? error.message : String(error)}`))
    .finally(() => { recording.sending = null })
  return recording.sending
}

/** A first picture, so a page that paints nothing new still has one. */
async function seedFrame(instance: BrowserInstance, recording: BrowserRecording, max: { width: number; height: number }): Promise<void> {
  try {
    const wc = instance.pageView.webContents
    if (wc.isDestroyed()) return
    const image = await wc.capturePage(undefined, { stayHidden: true, stayAwake: true })
    if (image.isEmpty()) return
    const size = image.getSize()
    const scale = Math.min(1, max.width / size.width, max.height / size.height)
    const fitted = scale < 1 ? image.resize({ width: Math.round(size.width * scale), height: Math.round(size.height * scale), quality: 'good' }) : image
    if (!recording.latestFrame) recording.latestFrame = fitted.toJPEG(85).toString('base64')
  } catch {
    // The screencast's own first frame will do
  }
}

/** Start recording a browser's page. Throws when one already runs. */
export async function startRecording(
  this: BrowserPaneManager,
  instance: BrowserInstance,
  options: { format: BrowserRecordingFormat; by: 'agent' | 'user'; name?: string; fps?: number; width?: number; height?: number },
): Promise<BrowserRecordingInfo> {
  if (instance.recording) {
    throw new Error(`A ${instance.recording.format === 'gif' ? 'GIF' : 'video'} recording is already running in this browser session. Stop it first.`)
  }
  const format = options.format
  const fps = Math.min(30, Math.max(1, Math.round(Number.isFinite(options.fps) ? options.fps! : DEFAULT_FPS[format])))
  const max = format === 'gif'
    ? GIF_MAX
    : options.width && options.height
      ? { width: Math.min(1920, Math.max(160, options.width)), height: Math.min(1080, Math.max(120, options.height)) }
      : VIDEO_MAX
  const dir = stepArtifactDir(instance, 'recording')
  mkdirSync(dir, { recursive: true })
  const now = Date.now()
  const file = join(dir, recordingFileName(now, options.name ?? (instance.title !== 'New Tab' ? instance.title : instance.browserSession), format))

  const window = new BrowserWindow({
    show: false,
    width: 320,
    height: 240,
    skipTaskbar: true,
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false },
  })
  const recording: BrowserRecording = {
    format,
    by: options.by,
    startedAt: now,
    pausedAt: null,
    pausedTotal: 0,
    file,
    fps,
    window,
    latestFrame: null,
    sentFrame: null,
    sentCaption: null,
    pumpTimer: null,
    sending: null,
    chapters: [],
    captions: [],
    stopping: null,
  }
  try {
    await window.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(RECORDER_PAGE_HTML)}`)
    await window.webContents.executeJavaScript(RECORDER_SCRIPT, true)
    await window.webContents.executeJavaScript(`window.__nexgileRecorder.init(${JSON.stringify({ format, fps, maxWidth: max.width, maxHeight: max.height })})`, true)
  } catch (error) {
    if (!window.isDestroyed()) window.destroy()
    throw new Error(`The recorder could not start: ${error instanceof Error ? error.message : String(error)}`)
  }

  instance.recording = recording
  // A recording started while the user has the browser waits until they give it back
  if (instance.takeover) recording.pausedAt = now
  this.setRendersWhileHidden(instance, true)
  try {
    await instance.cdp.startScreencast((frame) => {
      if (instance.recording === recording && frame.data) recording.latestFrame = frame.data
    }, { maxWidth: max.width, maxHeight: max.height, quality: 85 })
  } catch (error) {
    mainLog.warn(`[browser-pane] screencast did not start id=${instance.id}: ${error instanceof Error ? error.message : String(error)}`)
  }
  await seedFrame(instance, recording, max)
  recording.pumpTimer = setInterval(() => { void pump(instance, recording) }, Math.round(1000 / fps))
  void pump(instance, recording)

  if (options.by === 'user') this.noteStep(instance, format === 'gif' ? 'You started a GIF recording' : 'You started a video recording')
  mainLog.info(`[browser-pane] recording started id=${instance.id} format=${format} by=${options.by}`)
  this.emitStateChange(instance)
  return recordingInfo(recording)!
}

/** Stop a browser's recording and keep its file. Null when none runs. */
export function stopRecording(this: BrowserPaneManager, instance: BrowserInstance, by: 'agent' | 'user'): Promise<BrowserRecordingSummary> | null {
  const recording = instance.recording
  if (!recording) return null
  if (recording.stopping) return recording.stopping
  recording.stopping = (async (): Promise<BrowserRecordingSummary> => {
    if (recording.pumpTimer) clearInterval(recording.pumpTimer)
    recording.pumpTimer = null
    await instance.cdp.stopScreencast().catch(() => {})
    // The last picture always reaches the file
    if (recording.sending) await recording.sending
    if (recording.pausedAt === null) await pump(instance, recording, true)
    const durationMs = recordingClock(recording)
    const sidecarPath = `${recording.file}.json`
    try {
      const result = await evalIn<{ base64: string; frames: number; width: number; height: number }>(recording, `window.__nexgileRecorder.stop(${durationMs})`)
      const bytes = Buffer.from(result.base64, 'base64')
      if (bytes.length === 0) throw new Error('Nothing was recorded: the page showed no picture.')
      writeFileSync(recording.file, bytes)
      writeFileSync(sidecarPath, JSON.stringify({
        format: recording.format,
        durationMs,
        size: { width: result.width, height: result.height },
        chapters: recording.chapters,
        captions: recording.captions,
        page: { url: instance.currentUrl, title: instance.title },
      }, null, 2))
      return { path: recording.file, sidecarPath, format: recording.format, bytes: bytes.length, durationMs, frames: result.frames, width: result.width, height: result.height, chapters: recording.chapters.length }
    } catch (error) {
      return { path: recording.file, sidecarPath, format: recording.format, bytes: 0, durationMs, frames: 0, width: 0, height: 0, chapters: recording.chapters.length, error: error instanceof Error ? error.message : String(error) }
    } finally {
      if (!recording.window.isDestroyed()) recording.window.destroy()
    }
  })().then((summary) => {
    if (instance.recording === recording) instance.recording = null
    if (!instance.agentControl?.active) this.setRendersWhileHidden(instance, false)
    mainLog.info(`[browser-pane] recording stopped id=${instance.id} bytes=${summary.bytes} error=${summary.error ?? 'none'}`)
    if (by === 'user' && this.instances.has(instance.id)) {
      this.noteStep(instance, summary.error ? `The recording could not be saved: ${summary.error}` : 'Recording saved',
        summary.error ? {} : { artifact: { kind: 'recording', path: summary.path } })
      // The agent's own recording: its next stop-video says what happened to it
      if (recording.by === 'agent') instance.recordingStoppedByUser = summary
    }
    this.emitStateChange(instance)
    return summary
  })
  this.emitStateChange(instance)
  return recording.stopping
}

/** A chapter card in a browser's recording. */
export async function addRecordingChapter(this: BrowserPaneManager, instance: BrowserInstance, title: string, description?: string, durationMs?: number): Promise<void> {
  const recording = instance.recording
  if (!recording || recording.stopping) throw new Error('No recording is running in this browser session.')
  const duration = Math.min(MAX_CHAPTER_MS, Math.max(500, Number.isFinite(durationMs) ? durationMs! : DEFAULT_CHAPTER_MS))
  if (recording.sending) await recording.sending
  if (recording.sentFrame === null) await pump(instance, recording, true)
  const at = recordingClock(recording)
  recording.chapters.push({ title, ...(description ? { description } : {}), atMs: at, durationMs: duration })
  await evalIn(recording, `window.__nexgileRecorder.chapter(${JSON.stringify(title)}, ${JSON.stringify(description ?? '')}, ${at}, ${duration})`)
}

/** The user has the browser (or gave it back): the recording pauses (or goes on). */
export function setRecordingPaused(this: BrowserPaneManager, instance: BrowserInstance, paused: boolean): void {
  const recording = instance.recording
  if (!recording || recording.stopping) return
  const now = Date.now()
  if (paused && recording.pausedAt === null) {
    recording.pausedAt = now
    if (recording.format === 'webm') void evalIn(recording, 'window.__nexgileRecorder.pause()').catch(() => {})
  } else if (!paused && recording.pausedAt !== null) {
    recording.pausedTotal += now - recording.pausedAt
    recording.pausedAt = null
    if (recording.format === 'webm') void evalIn(recording, 'window.__nexgileRecorder.resume()').catch(() => {})
    // What the page shows now, not the picture from before the pause
    recording.sentFrame = null
  }
  this.emitStateChange(instance)
}

/** How a saved recording is described to the agent. */
export function describeRecording(summary: BrowserRecordingSummary): string {
  const kind = summary.format === 'gif' ? 'animated GIF' : 'WebM video'
  const seconds = (summary.durationMs / 1000).toFixed(1)
  const chapters = summary.chapters > 0 ? `, ${summary.chapters} chapter${summary.chapters === 1 ? '' : 's'}` : ''
  return `${kind}, ${seconds} s, ${summary.width}×${summary.height}${chapters}`
}

/**
 * The agent's recording commands on one of the session's browser sessions: `start-video`,
 * `video-chapter`, `stop-video`, `start-tracing`, `stop-tracing`. The file a stop produced is
 * linked from that command's step.
 */
export async function browserRecording(
  this: BrowserPaneManager,
  sessionId: string,
  browserSession: string | undefined,
  action: BrowserRecordingAction,
): Promise<BrowserRecordingResult> {
  const name = browserSession || 'main'
  const instance = action.op === 'start' || action.op === 'start-trace'
    ? this.instances.get(this.createForSession(sessionId, { show: false, browserSession }))
    : this.findBrowserSessionInstance(sessionId, browserSession)

  switch (action.op) {
    case 'start': {
      if (!instance) throw new Error('No browser is open for this session.')
      const format: BrowserRecordingFormat = action.format === 'webm' ? 'webm' : 'gif'
      instance.recordingStoppedByUser = null
      await this.startRecording(instance, { format, by: 'agent', name: action.name, fps: action.fps, width: action.width, height: action.height })
      const paused = instance.takeover ? ' The user has this browser now: the recording starts when they give it back.' : ''
      return {
        text: format === 'gif'
          ? `GIF recording started in session "${name}": each step's caption is drawn under the picture. Call stop-video to save it.${paused}`
          : `Video recording started in session "${name}". Add a chapter card per stage with video-chapter, and call stop-video to save it.${paused}`,
      }
    }
    case 'stop': {
      const stopped = instance ? this.stopRecording(instance, 'agent') : null
      if (!stopped) {
        const byUser = instance?.recordingStoppedByUser
        if (instance) instance.recordingStoppedByUser = null
        if (byUser) {
          const what = byUser.format === 'gif' ? 'GIF recording' : 'video recording'
          return {
            text: byUser.error
              ? `No recording is running in session "${name}": the user stopped your ${what} in the Browser panel, and it could not be saved: ${byUser.error}`
              : `No recording is running in session "${name}": the user stopped your ${what} in the Browser panel; it was saved to ${byUser.path} (${describeRecording(byUser)}).`,
          }
        }
        return { text: `No recording is running in session "${name}". Nothing was saved.` }
      }
      const summary = await stopped
      if (summary.error) throw new Error(`The recording could not be saved: ${summary.error}`)
      // The stop-video step links the file
      if (instance) instance.pendingStepArtifact = { kind: 'recording', path: summary.path }
      return {
        text: [`Recording saved: ${summary.path} (${describeRecording(summary)})`, `Chapters, captions and the page, as JSON: ${summary.sidecarPath}`].join('\n'),
        artifact: { kind: 'recording', path: summary.path },
      }
    }
    case 'chapter': {
      const title = String(action.title ?? '').replace(/\s+/g, ' ').trim()
      if (!title) throw new Error('A chapter needs a title: video-chapter <title> [--description <text>] [--duration <ms>]')
      if (!instance?.recording) throw new Error(`No recording is running in session "${name}". Call start-video first.`)
      await this.addRecordingChapter(instance, title.slice(0, 120), action.description?.replace(/\s+/g, ' ').trim().slice(0, 300) || undefined, action.durationMs)
      return { text: `Chapter "${title.slice(0, 120)}" added to the recording.` }
    }
    case 'start-trace': {
      if (!instance) throw new Error('No browser is open for this session.')
      this.startTracing(instance)
      return { text: `Tracing started in session "${name}": each step from now on is kept with a picture of the page, with the network requests and the console. Call stop-tracing to save the trace.` }
    }
    case 'stop-trace': {
      const saved = instance ? await this.stopTracing(instance) : null
      if (!saved) return { text: `Tracing is not on in session "${name}". Nothing was saved.` }
      // The stop-tracing step links the viewer ("Replay the trace")
      if (instance) instance.pendingStepArtifact = { kind: 'trace', path: saved.viewer }
      return {
        text: [
          `Trace saved: ${saved.viewer} (${saved.steps} steps, ${saved.requests} requests, ${saved.console} console messages). Open it in a browser to replay the steps.`,
          `Requests as HAR: ${saved.har}`,
        ].join('\n'),
        artifact: { kind: 'trace', path: saved.viewer },
      }
    }
  }
}
