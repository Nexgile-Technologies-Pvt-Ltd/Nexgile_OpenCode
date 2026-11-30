/**
 * Posters on sealed pages (RUN-15 step 4): the runner's `ThumbnailCapture` for server-core's page and
 * artifact thumbnailers (`@nexgile/server-core/artifacts/capture`), as the desktop's hidden window
 * (apps/electron `main/thumbnail-capture.ts`) is the desktop's.
 *
 * The document (the poster page `buildThumbnailHostHtml` makes, or the page an artifact type draws)
 * loads in a sealed page at the poster's logical size, 1000 × 625, in the dark colour scheme when
 * asked (the context's `prefers-color-scheme`, which reaches every frame, the page's sandboxed one
 * included). After the desktop's settle time (550 ms, longer for Mermaid as the thumbnailer asks) the
 * viewport is captured as a JPEG at the desktop's quality, scaled to the poster's size (800 × 500),
 * in one DevTools call. An empty picture is tried again twice, then the answer is null: the card
 * keeps its placeholder.
 *
 * Every sealed page is offline, so `offline` changes nothing here: a page's poster loads nothing
 * either (the desktop lets a page's poster load from the network; the runner never does). The data a
 * page shows reaches it through the poster page's snapshot message, as on desktop.
 *
 * Posters are their own kind of sealed job: they never count against the 20 render checks and
 * exports, and the thumbnail queue runs them one at a time, so they take at most one of the two pages.
 */

import {
  THUMB_JPEG_QUALITY,
  THUMB_LOGICAL_HEIGHT,
  THUMB_LOGICAL_WIDTH,
  THUMB_OUTPUT_WIDTH,
  type ThumbnailCapture,
  type ThumbnailCaptureOptions,
} from '@nexgile/server-core/artifacts/capture/page-thumbnail-host'
import type { SealedPage, SealedPages } from './sealed'

/** How long a document has to load, paint and run its scripts before the capture (the desktop's). */
export const THUMBNAIL_SETTLE_MS = 550
/** The whole capture, as on desktop: a page that never finishes cannot hold the queue. */
export const THUMBNAIL_CAPTURE_TIMEOUT_MS = 15_000
/** Tries when the picture comes back empty, and the wait between them (the desktop's). */
const CAPTURE_TRIES = 3
const CAPTURE_RETRY_DELAY_MS = 250

export interface ThumbnailCaptureHostOptions {
  /** Tests: the whole capture's limit. */
  timeoutMs?: number
}

/** The viewport as the poster's JPEG: 1000 × 625 scaled to 800 × 500. */
async function captureViewport(page: SealedPage, ms: number): Promise<Uint8Array> {
  return page.step('Capturing the poster', ms, async (p) => {
    const cdp = await p.context().newCDPSession(p)
    try {
      const shot = await cdp.send('Page.captureScreenshot', {
        format: 'jpeg',
        quality: THUMB_JPEG_QUALITY,
        clip: { x: 0, y: 0, width: THUMB_LOGICAL_WIDTH, height: THUMB_LOGICAL_HEIGHT, scale: THUMB_OUTPUT_WIDTH / THUMB_LOGICAL_WIDTH },
      })
      return new Uint8Array(Buffer.from(shot.data, 'base64'))
    } finally {
      await cdp.detach().catch(() => {})
    }
  })
}

/** Draws `html` on a sealed page and returns the poster JPEG, or null when nothing was painted. */
export function captureHtmlToJpeg(pool: SealedPages, html: string, options: ThumbnailCaptureOptions = {}, host: ThumbnailCaptureHostOptions = {}): Promise<Uint8Array | null> {
  const limit = host.timeoutMs ?? THUMBNAIL_CAPTURE_TIMEOUT_MS
  return pool.run('thumbnail', async (job) => {
    const started = Date.now()
    const left = () => Math.max(1, limit - (Date.now() - started))
    const page = await job.open({ width: THUMB_LOGICAL_WIDTH, height: THUMB_LOGICAL_HEIGHT, ...(options.dark ? { dark: true } : {}) })
    await page.load(html, left(), 'Loading the poster')
    const settle = options.settleMs ?? THUMBNAIL_SETTLE_MS
    await page.step('Drawing the poster', left(), (p) => p.waitForTimeout(Math.min(settle, Math.max(0, left() - 1))))
    for (let attempt = 0; attempt < CAPTURE_TRIES; attempt++) {
      const jpeg = await captureViewport(page, left())
      if (jpeg.byteLength > 0) return jpeg
      if (attempt < CAPTURE_TRIES - 1) await page.step('Capturing the poster', left(), (p) => p.waitForTimeout(CAPTURE_RETRY_DELAY_MS))
    }
    return null
  })
}

/** The capture the runner gives both thumbnailers. */
export function createBrowserThumbnailCapture(pool: SealedPages, host: ThumbnailCaptureHostOptions = {}): ThumbnailCapture {
  return (html, options) => captureHtmlToJpeg(pool, html, options, host)
}
