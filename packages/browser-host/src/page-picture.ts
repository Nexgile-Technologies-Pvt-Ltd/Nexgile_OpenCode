/**
 * A small picture of a page as it is now: a step's thumbnail, a traced step's picture, a recording's
 * first one.
 *
 * It is the first frame of a short screencast in a CDP session of its own, in a box of the size asked
 * for. `Page.captureScreenshot` with a `scale` would shrink the page itself while it captures, and
 * whoever watches the browser or records it would get the shrunk page: a video of a test showed its
 * page in a corner, at a fifth of its size, from the first step's thumbnail on (#1120). Each session has
 * its own screencast, so this one changes neither the page nor the live view's frames.
 */

import type { Page } from 'playwright-core'
import { frameFault, jpegSize } from './live-view'

/** The longest a picture waits for the page to paint what it shows now. */
export const PICTURE_PAINT_MS = 500
/** A cut frame (the page is changing its size) is taken when no whole one follows in this time. */
export const PICTURE_WHOLE_FRAME_MS = 500
/** The longest a picture may take in all. */
export const PICTURE_TIMEOUT_MS = 5_000

interface ScreencastFrame {
  data: string
  metadata: { deviceWidth: number; deviceHeight: number }
}

/** A JPEG of the page's viewport that fits `box` (never larger than the page), with its size. */
export async function pictureOfPage(
  page: Page,
  box: { maxWidth: number; maxHeight: number },
  quality: number,
): Promise<{ image: Buffer; width: number; height: number }> {
  const timers: Array<ReturnType<typeof setTimeout>> = []
  const after = <T>(ms: number, value: () => T): Promise<T> => new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      try {
        resolve(value())
      } catch (error) {
        reject(error as Error)
      }
    }, ms)
    timer.unref?.()
    timers.push(timer)
  })
  const late = after(PICTURE_TIMEOUT_MS, () => { throw new Error('timed out') })
  // Whoever still waits for it hears of it; a picture that was in time leaves nobody waiting
  late.catch(() => {})
  try {
    // What the last command changed is painted; a page that does not paint (a dialog is open) gives its last picture
    await Promise.race([
      page.evaluate('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))').catch(() => false),
      after(PICTURE_PAINT_MS, () => false),
    ])
    const session = await Promise.race([page.context().newCDPSession(page), late])
    try {
      const frame = new Promise<ScreencastFrame>((resolve) => {
        session.on('Page.screencastFrame', (got) => {
          void session.send('Page.screencastFrameAck', { sessionId: got.sessionId }).catch(() => {})
          const size = jpegSize(got.data)
          if (!size) return
          if (frameFault(size, { width: got.metadata.deviceWidth, height: got.metadata.deviceHeight }, box)) void after(PICTURE_WHOLE_FRAME_MS, () => resolve(got))
          else resolve(got)
        })
      })
      await Promise.race([
        session.send('Page.startScreencast', { format: 'jpeg', quality, maxWidth: Math.round(box.maxWidth), maxHeight: Math.round(box.maxHeight), everyNthFrame: 1 }),
        late,
      ])
      const { data } = await Promise.race([frame, late])
      return { image: Buffer.from(data, 'base64'), ...jpegSize(data)! }
    } finally {
      // The session's screencast ends with it
      await session.detach().catch(() => {})
    }
  } finally {
    for (const timer of timers) clearTimeout(timer)
  }
}
