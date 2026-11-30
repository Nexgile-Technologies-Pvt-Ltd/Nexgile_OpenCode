/**
 * `frame.html` (WEB-13): an empty document with one inline script, the frame host, built with the
 * app origins it accepts content from. It loads nothing else.
 */
import { FRAME_PROTOCOL, FRAME_SIZE_MESSAGE, MAX_FRAME_HTML_LENGTH } from '@nexgile/shared/artifacts/frame-protocol'
import { runFrameHost, type FrameHostConfig } from './frame-host'

export function frameHostConfig(appOrigins: readonly string[]): FrameHostConfig {
  return { appOrigins: [...appOrigins], protocol: FRAME_PROTOCOL, maxHtmlLength: MAX_FRAME_HTML_LENGTH, sizeMessage: FRAME_SIZE_MESSAGE }
}

/** The frame host as the page runs it: the function's own text, called with the config. */
export function frameHostScript(appOrigins: readonly string[]): string {
  const source = runFrameHost.toString()
  // The text sits in a <script>: none of these may appear in it
  if (/<\/script|<!--|<script/i.test(source)) throw new Error('The frame host\'s text holds a sequence that would end its <script>')
  const config = JSON.stringify(frameHostConfig(appOrigins)).replace(/</g, '\\u003c')
  return `(${source})(window, ${config});`
}

export function frameHtml(appOrigins: readonly string[]): string {
  return `<!doctype html><html><head><meta charset="utf-8"><script>${frameHostScript(appOrigins)}</script></head><body></body></html>\n`
}
