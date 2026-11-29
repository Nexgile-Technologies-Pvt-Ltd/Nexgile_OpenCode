/**
 * How a full-page screenshot is cut into parts, and the words and file names of screenshots, shared
 * by the desktop's browser and the cloud runner's headless Chromium (RUN-06; moved from
 * apps/electron/src/main/browser-pane-manager/screenshots.ts, which re-exports them).
 */

/** The longest side of one part of a full-page screenshot: any provider takes it, at full size (BRW-14). */
export const FULL_PAGE_PART_MAX_SIDE = 2000
/** At most this many parts; the rest of a very long page is reported as not covered. */
export const FULL_PAGE_MAX_PARTS = 8
/** Time for one part: Chrome's capture past the viewport can hang on a page that stopped painting. */
export const FULL_PAGE_PART_TIMEOUT_MS = 15_000

export type PageArea = { x: number; y: number; width: number; height: number }

/** `width` x `height` cut into a grid of parts of at most `maxSide` a side, row by row. */
export function splitPageIntoParts(width: number, height: number, maxSide: number): PageArea[] {
  const columns = Math.max(1, Math.ceil(width / maxSide))
  const rows = Math.max(1, Math.ceil(height / maxSide))
  const partWidth = Math.ceil(width / columns)
  const partHeight = Math.ceil(height / rows)
  const parts: PageArea[] = []
  for (let row = 0; row < rows; row++) {
    for (let column = 0; column < columns; column++) {
      const x = column * partWidth
      const y = row * partHeight
      parts.push({ x, y, width: Math.min(partWidth, width - x), height: Math.min(partHeight, height - y) })
    }
  }
  return parts
}

/** What a screenshot says when the browser's capture never came back. */
export function screenshotTimedOutMessage(ms: number): string {
  const seconds = Math.round(ms / 100) / 10
  return `The screenshot timed out after ${seconds} s: the page is not drawing new frames, so there is no picture of it. Reload the page and try again.`
}

/** A name a screenshot file can carry: letters, digits, `.`, `_` and `-`, at most 60. */
export function screenshotFileName(name: string): string {
  return name.trim().replace(/\.(png|jpe?g)$/i, '').replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^[-.]+|[-.]+$/g, '').slice(0, 60) || 'screenshot'
}
