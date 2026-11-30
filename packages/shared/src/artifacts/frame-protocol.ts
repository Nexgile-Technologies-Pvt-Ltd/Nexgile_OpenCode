/**
 * `nexgile-frame/v1` (WEB-13): how the web app hands agent- and person-made HTML to a frame on the
 * frames origin. Browser-safe, no imports.
 *
 * In the desktop app a creation, a page or a preview is a sandboxed `srcdoc` frame. In a browser
 * such a frame would take the policy of the app page that holds it, the page with the person's
 * signed-in session. So the web app loads `<frames origin>/frame.html#id=<id>&app=<app origin>`
 * instead, from a separate site that holds no session, no API and no app code, and sends the
 * document to it (the app origin, when it is one the frame host allows, is the only one the host
 * talks to):
 *
 *   frame → app   { op: 'ready', id }                 the frame host is listening
 *   app → frame   { op: 'render', id, html, scripts }  once per frame, answered to `ready`
 *   frame → app   { op: 'rendered', id }               the document is written
 *   frame → app   { op: 'error', id, code }            refused: too large, or not a render
 *
 * The app accepts a message only from the frame's own window (`event.source`) with its id; the
 * frame (an opaque origin) accepts `render` only from an app origin it was built with, with its
 * id, and only once, so a page that navigated its own frame away never receives the next version.
 */

/** The `type` of every message of the protocol. */
export const FRAME_PROTOCOL = 'nexgile-frame/v1'

/**
 * The largest document a frame takes, in UTF-16 code units (`string.length`): 20 MiB. The app does
 * not send a larger one (the viewer says it is too large), and the frame host refuses one.
 */
export const MAX_FRAME_HTML_LENGTH = 20 * 1024 * 1024

/** How long the app waits for a frame's `ready` before it says the frames origin is unavailable. */
export const FRAME_READY_TIMEOUT_MS = 10_000

/**
 * The size report a script-free HTML preview's frame host sends (`measure`): the message the
 * scripted preview's own size report sends, `HTML_PREVIEW_SIZE_MESSAGE` in `@nexgile/ui`
 * `overlay/html-preview-frame.ts` (a test checks they are equal).
 */
export const FRAME_SIZE_MESSAGE = 'nexgile-html-preview-size'

/** A frame id: 16 random bytes in hex. */
export const FRAME_ID_PATTERN = /^[0-9a-f]{32}$/

export type FrameErrorCode = 'too_large' | 'bad_message'

export type FrameHostMessage =
  | { type: typeof FRAME_PROTOCOL; op: 'ready'; id: string }
  | { type: typeof FRAME_PROTOCOL; op: 'rendered'; id: string }
  | { type: typeof FRAME_PROTOCOL; op: 'error'; id: string; code: FrameErrorCode }

export interface FrameRenderMessage {
  type: typeof FRAME_PROTOCOL
  op: 'render'
  id: string
  html: string
  /** Whether the content may run scripts. Off, the frame host puts `script-src 'none'` first in it. */
  scripts: boolean
  /**
   * A script-free page whose viewer grows the frame to it (HTML previews): the frame host reports
   * its size with the preview's size message, as the desktop reads it from the frame on load.
   */
  measure?: boolean
}

export type FrameAppMessage = FrameRenderMessage

/** A frame host's message, or null when `data` is not one. */
export function readFrameHostMessage(data: unknown): FrameHostMessage | null {
  if (!data || typeof data !== 'object') return null
  const { type, op, id, code } = data as Record<string, unknown>
  if (type !== FRAME_PROTOCOL || typeof id !== 'string' || !FRAME_ID_PATTERN.test(id)) return null
  if (op === 'ready' || op === 'rendered') return { type: FRAME_PROTOCOL, op, id }
  if (op === 'error' && (code === 'too_large' || code === 'bad_message')) return { type: FRAME_PROTOCOL, op, id, code }
  return null
}

/** The one `render` the app sends a frame. */
export function frameRenderMessage(id: string, html: string, scripts: boolean, measure = false): FrameRenderMessage {
  return measure ? { type: FRAME_PROTOCOL, op: 'render', id, html, scripts, measure: true } : { type: FRAME_PROTOCOL, op: 'render', id, html, scripts }
}

/** A new frame id from the platform's random source. */
export function newFrameId(random: (bytes: Uint8Array) => Uint8Array = bytes => crypto.getRandomValues(bytes)): string {
  return Array.from(random(new Uint8Array(16)), byte => byte.toString(16).padStart(2, '0')).join('')
}
