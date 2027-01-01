/**
 * The app side of one frames-origin frame (WEB-13, `nexgile-frame/v1`), apart from React so it is
 * tested without a DOM.
 *
 * - A message counts only from the frame's own window (`event.source`; the sandboxed frame's
 *   origin is `"null"`, so the window is what names it) and with the frame's id.
 * - `ready` is answered with the one `render`, posted to the frame's window with target `'*'` (an
 *   opaque origin cannot be named). A second `ready`, from content that read its id, gets nothing.
 * - `rendered` once, after the render: `onRendered`.
 * - No `ready` within `FRAME_READY_TIMEOUT_MS`: `unavailable`. A document over
 *   `MAX_FRAME_HTML_LENGTH` is never sent: `too_large` at once. The host's `error` replies say the
 *   same (`bad_message` reads as unavailable).
 */
import {
  FRAME_READY_TIMEOUT_MS,
  MAX_FRAME_HTML_LENGTH,
  frameRenderMessage,
  readFrameHostMessage,
} from '@nexgile/shared/artifacts/frame-protocol'

export type FrameProblem = 'unavailable' | 'too_large'

interface FrameWindow {
  postMessage(message: unknown, targetOrigin: string): void
}

export interface FrameSessionOptions {
  id: string
  html: string
  scripts: boolean
  measure: boolean
  /** The frame's window now (null before it is in the page). */
  frameWindow: () => FrameWindow | null
  onRendered: () => void
  onProblem: (problem: FrameProblem) => void
  timeoutMs?: number
  setTimer?: (run: () => void, ms: number) => unknown
  clearTimer?: (timer: unknown) => void
}

export interface FrameSession {
  /** Starts the ready timer (or reports `too_large`). */
  start(): void
  /** One message of the app window; true when it was this frame's and was used. */
  onMessage(event: { source: unknown; data: unknown }): boolean
  dispose(): void
  readonly sent: boolean
  readonly rendered: boolean
  readonly problem: FrameProblem | null
}

export function createFrameSession(options: FrameSessionOptions): FrameSession {
  const setTimer = options.setTimer ?? ((run, ms) => setTimeout(run, ms))
  const clearTimer = options.clearTimer ?? (timer => clearTimeout(timer as ReturnType<typeof setTimeout>))
  let timer: unknown = null
  let sent = false
  let rendered = false
  let problem: FrameProblem | null = null
  let disposed = false

  const stopTimer = () => {
    if (timer !== null) clearTimer(timer)
    timer = null
  }
  const fail = (found: FrameProblem) => {
    if (problem || disposed) return
    problem = found
    stopTimer()
    options.onProblem(found)
  }

  return {
    get sent() { return sent },
    get rendered() { return rendered },
    get problem() { return problem },
    start() {
      if (disposed || sent || problem) return
      if (options.html.length > MAX_FRAME_HTML_LENGTH) {
        fail('too_large')
        return
      }
      timer = setTimer(() => {
        timer = null
        if (!sent) fail('unavailable')
      }, options.timeoutMs ?? FRAME_READY_TIMEOUT_MS)
    },
    onMessage(event) {
      if (disposed) return false
      const target = options.frameWindow()
      if (!target || event.source !== target) return false
      const message = readFrameHostMessage(event.data)
      if (!message || message.id !== options.id) return false
      if (message.op === 'ready') {
        if (sent || problem) return false
        sent = true
        stopTimer()
        target.postMessage(frameRenderMessage(options.id, options.html, options.scripts, options.measure), '*')
        return true
      }
      if (message.op === 'rendered') {
        if (!sent || rendered || problem) return false
        rendered = true
        options.onRendered()
        return true
      }
      fail(message.code === 'too_large' ? 'too_large' : 'unavailable')
      return true
    },
    dispose() {
      disposed = true
      stopTimer()
    },
  }
}

/**
 * The sandbox of a frames-origin frame: `allow-scripts` (the frame host must run) and the caller's
 * other tokens, never `allow-same-origin` (the frame would be the frames origin itself).
 */
export function framesOriginSandbox(sandbox: string): string {
  const extra = sandbox.split(/\s+/).filter(token => token && token !== 'allow-scripts' && token !== 'allow-same-origin')
  return ['allow-scripts', ...new Set(extra)].join(' ')
}

/**
 * For a desktop frame, before its document. A call between browsers (WebRTC) goes past every content policy, also past
 * `connect-src 'none'`, and its very first packet can carry a text to a server of the page's choice. No creation makes
 * one, so a page finds no way to begin it. The frames origin's own page does the same (`apps/web/frames/frame-host.ts`).
 */
export const WITHOUT_CALLS_SCRIPT =
  `<script>(function () { ['RTCPeerConnection', 'webkitRTCPeerConnection'].forEach(function (name) {` +
  ` try { Object.defineProperty(window, name, { value: undefined }); } catch (x) {} }); document.currentScript.remove(); })();</script>`

/** Whether the content may run scripts: only when the caller said so and its sandbox allows them. */
export function frameRunsScripts(scripts: boolean, sandbox: string): boolean {
  return scripts && sandbox.split(/\s+/).includes('allow-scripts')
}
