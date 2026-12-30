/**
 * How long a page takes that is opened by its address, with a cold app: when its largest part was drawn (Largest Contentful Paint), when
 * its text was all there, and its slowest answer. Call `watchOpening` once for a page of the browser, then `openedIn` for each address.
 */
import type { Page } from '@playwright/test'

export interface Opened {
  /** Milliseconds after the address was asked for. */
  largest: number
  /** When the text of the page changed for the last time. */
  whole: number
  slowest: { path: string; took: number }
}

/** Runs in the page from its first moment on: keeps when the largest part was drawn and when the text changed last. */
function watch(): void {
  const seen = { largest: 0, whole: 0 }
  Object.assign(window, { __opened: seen })
  // the app has more parts than the 250 files that a browser remembers
  performance.setResourceTimingBufferSize(2_000)
  new PerformanceObserver((list) => {
    for (const entry of list.getEntries()) seen.largest = entry.startTime
  }).observe({ type: 'largest-contentful-paint', buffered: true })
  let was = ''
  const look = () => {
    const text = document.getElementById('root')?.textContent ?? ''
    if (text !== was) {
      was = text
      seen.whole = performance.now()
    }
    requestAnimationFrame(look)
  }
  requestAnimationFrame(look)
}

export const watchOpening = (page: Page): Promise<unknown> => page.addInitScript(watch)

export async function openedIn(page: Page, address: string): Promise<Opened> {
  await page.goto(address)
  // the text stood still for a second and a half, and something is there
  await page.waitForFunction(() => {
    const seen = (window as unknown as { __opened: { largest: number; whole: number } }).__opened
    return seen.largest > 0 && seen.whole > 0 && performance.now() - seen.whole > 1_500
  }, null, { timeout: 60_000 })
  return page.evaluate(() => {
    const { largest, whole } = (window as unknown as { __opened: { largest: number; whole: number } }).__opened
    const answers = (performance.getEntriesByType('resource') as PerformanceResourceTiming[])
      .filter((r) => r.name.includes('/api/v1/') && r.responseEnd > 0 && r.responseEnd <= whole + 50)
      .map((r) => ({ path: new URL(r.name).pathname, took: Math.round(r.responseEnd - r.startTime) }))
      .sort((a, b) => b.took - a.took)
    return { largest: Math.round(largest), whole: Math.round(whole), slowest: answers[0] ?? { path: '', took: 0 } }
  })
}

const middle = (numbers: readonly number[]) => numbers.toSorted((a, b) => a - b)[Math.floor(numbers.length / 2)]!

/** One line of the test's own output for a page that was opened several times. */
export const openingLine = (name: string, opened: readonly Opened[]): string =>
  `${name.padEnd(24)} largest ${opened.map((o) => o.largest).join(', ').padEnd(18)} whole ${opened.map((o) => o.whole).join(', ').padEnd(18)} slowest ${middle(opened.map((o) => o.slowest.took))} ms ${opened[0]!.slowest.path.replace(/[0-9a-f-]{36}/g, ':id')}`
