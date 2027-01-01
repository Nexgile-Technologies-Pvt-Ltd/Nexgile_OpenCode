/**
 * For browser tests: what a page of the web app or of the Console loses on paper (Ctrl+P, "Save as PDF"). Paper does not scroll, nobody points at
 * a name on it to see the rest, and a browser leaves out the backgrounds unless the page says that they count (`print-color-adjust: exact`):
 *
 * - What scrolls on the screen is there as a whole, and no name is cut off.
 * - A mark that is only a colour, such as the bar of a chart, is there.
 * - Nothing stays in the window, where it would lie over the text of a sheet.
 * - Nothing is wider than the sheet: a browser makes all the letters on it smaller then.
 */

/** What is needed of Playwright's `Page`, which this package does not depend on. */
interface Page {
  evaluate<T>(run: () => T): Promise<T>
  emulateMedia(options: { media: 'print' | null }): Promise<void>
  viewportSize(): { width: number; height: number } | null
  setViewportSize(size: { width: number; height: number }): Promise<void>
}

/** A sheet of A4 without margins of a centimetre, in pixels of the page. */
const SHEET = { width: 718, height: 1047 }

export async function lostOnPaper(page: Page): Promise<string[]> {
  const before = page.viewportSize()
  await page.setViewportSize(SHEET)
  await page.emulateMedia({ media: 'print' })
  // As a browser does before it prints: a list that draws only what is in view draws the rest now
  await page.evaluate(() => { dispatchEvent(new Event('beforeprint')) })
  const lost = await page.evaluate(() => {
    const name = (one: Element) => `${one.tagName.toLowerCase()} "${(one.getAttribute('aria-label') ?? one.textContent ?? '').trim().replace(/\s+/g, ' ').slice(0, 40)}" (.${(one.getAttribute('class') ?? '').split(/\s+/).slice(0, 5).join('.')})`
    const found = new Set<string>()
    const { scrollWidth, clientWidth } = document.documentElement
    if (scrollWidth > clientWidth + 1) {
      const isOver = (one: Element) => one.getBoundingClientRect().right > clientWidth + 1
      // the innermost ones: everything around them is as wide
      const over = [...document.body.querySelectorAll('*')].filter((one) => isOver(one) && ![...one.children].some(isOver))
      found.add(`wider than the sheet: ${scrollWidth} instead of ${clientWidth} pixels, by ${over.slice(0, 3).map(name).join(', ')}`)
    }
    for (const one of document.body.querySelectorAll<HTMLElement>('*')) {
      const box = one.getBoundingClientRect()
      if (box.width < 2 || box.height < 2 || !one.checkVisibility({ visibilityProperty: true, opacityProperty: true }) || one.closest('.sr-only, svg')) continue
      const style = getComputedStyle(one)
      const words = one instanceof HTMLTextAreaElement ? one.value : one.textContent
      if (words?.trim()) {
        if (style.overflowX !== 'visible' && one.scrollWidth > one.clientWidth + 2) found.add(`cut off at the side: ${name(one)}`)
        if (style.overflowY !== 'visible' && one.scrollHeight > one.clientHeight + 4 && !one.matches('select')) found.add(`cut off at the end: ${name(one)}`)
        if (['fixed', 'sticky'].includes(style.position)) found.add(`stays over the text: ${name(one)}`)
      } else if (one.childElementCount === 0 && !one.matches('input, select, textarea, hr') && !['rgba(0, 0, 0, 0)', 'transparent'].includes(style.backgroundColor) && style.getPropertyValue('print-color-adjust') !== 'exact' && style.getPropertyValue('-webkit-print-color-adjust') !== 'exact') found.add(`only a colour: ${name(one)}`)
    }
    return [...found]
  })
  await page.evaluate(() => { dispatchEvent(new Event('afterprint')) })
  await page.emulateMedia({ media: null })
  if (before) await page.setViewportSize(before)
  return lost
}
