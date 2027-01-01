/**
 * What a page loses on paper (Ctrl+P, "Save as PDF", `apps/web/src/print.css`). Paper does not scroll and has no pointer, so this is looked at as
 * the page stands on a sheet of A4:
 *
 * - The page says its name: the bar or its text has a heading that is seen.
 * - Nothing is wider than the sheet. The browser makes a page a little smaller to fit it, so a few pixels do not count.
 * - No text is cut off, neither by a box that scrolls on the screen nor with a "…".
 *
 * A picture that is a sheet of its own (`[data-print-sheet]`) is only looked at for its name.
 */
import type { Page } from '@playwright/test'

/** A4 between margins of 10 millimetres, in pixels of 1/96 inch. */
const SHEET = { width: 718, height: 1045 }

export async function lostOnPaper(page: Page): Promise<string[]> {
  const before = page.viewportSize()!
  await page.setViewportSize(SHEET)
  await page.emulateMedia({ media: 'print' })
  // the lists that draw only what is in view draw all of it now (`printing.ts`)
  await page.evaluate(() => window.dispatchEvent(new Event('beforeprint')))
  try {
    return await page.evaluate(() => new Promise<string[]>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => {
      const main = document.querySelector('#main')!
      const isSeen = (one: Element) => one.checkVisibility({ visibilityProperty: true, opacityProperty: true })
      const named = (one: Element) => `${one.tagName.toLowerCase()} "${(one.getAttribute('aria-label') ?? one.textContent ?? '').trim().replace(/\s+/g, ' ').slice(0, 50)}" (.${(one.getAttribute('class') ?? '').split(' ').slice(0, 3).join('.')})`
      const lost: string[] = []
      if (![...main.querySelectorAll('h1, h2')].some(isSeen)) lost.push('no name')
      const edge = main.getBoundingClientRect().right
      const isCut = (value: string) => value !== 'visible'
      let isWide = false
      for (const one of main.querySelectorAll<HTMLElement>('*')) {
        if (!one.textContent!.trim() || one.closest('svg, textarea, select, [data-print-sheet]') || !isSeen(one)) continue
        const { width, height, right } = one.getBoundingClientRect()
        // what only a screen reader hears, and what stands inside of it: a table has the width of its words there too
        if (width < 2 || height < 2 || (one.closest('.sr-only')?.getBoundingClientRect().width ?? 2) < 2) continue
        const { overflowX, overflowY } = getComputedStyle(one)
        if (isCut(overflowY) && one.scrollHeight > one.clientHeight + 4) lost.push(`${one.scrollHeight - one.clientHeight} pixels cut off below: ${named(one)}`)
        if (isCut(overflowX) && one.scrollWidth > one.clientWidth + 2) lost.push(`${one.scrollWidth - one.clientWidth} pixels cut off at the side: ${named(one)}`)
        if (!isWide && right > edge + 30) {
          isWide = true
          lost.push(`${Math.round(right - edge)} pixels wider than the sheet: ${named(one)}`)
        }
      }
      resolve(lost)
    }))))
  } finally {
    await page.evaluate(() => window.dispatchEvent(new Event('afterprint')))
    await page.emulateMedia({ media: null })
    await page.setViewportSize(before)
  }
}
