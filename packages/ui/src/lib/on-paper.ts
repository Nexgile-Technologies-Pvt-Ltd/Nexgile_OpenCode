/**
 * For browser tests: what a page of the web app or of the Console loses on paper (Ctrl+P, "Save as PDF"). Paper does not scroll, nobody points at
 * a name on it to see the rest, and a browser leaves out the backgrounds unless the page says that they count (`print-color-adjust: exact`):
 *
 * - What scrolls on the screen is there as a whole, and no name is cut off. A frame that holds most of the page and has no height prints nothing.
 * - A mark that is only a colour, such as the bar of a chart, is there.
 * - Nothing stays in the window, where it would lie over the text of a sheet.
 * - Nothing is wider than the sheet: a browser makes all the letters on it smaller then.
 * - With `words`: they stand out from white paper, also those that are light on a dark ground on the screen. For pages that print no buttons.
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

export async function lostOnPaper(page: Page, { words = false }: { words?: boolean } = {}): Promise<string[]> {
  const before = page.viewportSize()
  await page.setViewportSize(SHEET)
  await page.emulateMedia({ media: 'print' })
  // As a browser does before it prints: a list that draws only what is in view draws the rest now
  await page.evaluate(() => { dispatchEvent(new Event('beforeprint')) })
  const lost = await page.evaluate(() => {
    const name = (one: Element) => `${one.tagName.toLowerCase()} "${(one.getAttribute('aria-label') ?? one.textContent ?? '').trim().replace(/\s+/g, ' ').slice(0, 40)}" (.${(one.getAttribute('class') ?? '').split(/\s+/).slice(0, 5).join('.')})`
    const found = new Set<string>()
    const canvas = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!
    const painted = (color: string) => {
      canvas.clearRect(0, 0, 1, 1)
      canvas.fillStyle = color
      canvas.fillRect(0, 0, 1, 1)
      return [...canvas.getImageData(0, 0, 1, 1).data] as [number, number, number, number]
    }
    /** How far words of this color stand out from white paper. */
    const contrast = (color: string) => {
      const [red, green, blue] = painted(color).map((part) => (part <= 10 ? part / 3294.6 : ((part / 255 + 0.055) / 1.055) ** 2.4)) as [number, number, number, number]
      return 1.05 / (0.2126 * red + 0.7152 * green + 0.0722 * blue + 0.05)
    }
    /** Its colours count, says the page. */
    const isPrinted = (style: CSSStyleDeclaration) => style.getPropertyValue('print-color-adjust') === 'exact' || style.getPropertyValue('-webkit-print-color-adjust') === 'exact'
    /** The ground behind it is printed. */
    const hasGround = (one: Element | null): boolean => one !== null && (painted(getComputedStyle(one).backgroundColor)[3] > 0 ? isPrinted(getComputedStyle(one)) : hasGround(one.parentElement))
    const { scrollWidth, clientWidth } = document.documentElement
    if (scrollWidth > clientWidth + 1) {
      const isOver = (one: Element) => one.getBoundingClientRect().right > clientWidth + 1
      // the innermost ones: everything around them is as wide
      const over = [...document.body.querySelectorAll('*')].filter((one) => isOver(one) && ![...one.children].some(isOver))
      found.add(`wider than the sheet: ${scrollWidth} instead of ${clientWidth} pixels, by ${over.slice(0, 3).map(name).join(', ')}`)
    }
    const all = (document.querySelector('main') ?? document.body).textContent!.trim().length
    for (const one of document.body.querySelectorAll<HTMLElement>('*')) {
      const box = one.getBoundingClientRect()
      if (box.height < 2 && box.width > 2 && getComputedStyle(one).overflowY !== 'visible' && one.scrollHeight > 20 && one.textContent!.trim().length > all / 2) found.add(`not on the sheet at all: ${name(one)}`)
      if (box.width < 2 || box.height < 2 || !one.checkVisibility({ visibilityProperty: true, opacityProperty: true }) || one.closest('.sr-only, svg')) continue
      const style = getComputedStyle(one)
      const words = one instanceof HTMLTextAreaElement ? one.value : one.textContent
      if (words?.trim()) {
        if (style.overflowX !== 'visible' && one.scrollWidth > one.clientWidth + 2) found.add(`cut off at the side: ${name(one)}`)
        if (style.overflowY !== 'visible' && one.scrollHeight > one.clientHeight + 4 && !one.matches('select')) found.add(`cut off at the end: ${name(one)}`)
        if (['fixed', 'sticky'].includes(style.position)) found.add(`stays over the text: ${name(one)}`)
        if ([...one.childNodes].some((part) => part.nodeType === Node.TEXT_NODE && part.textContent!.trim()) && contrast(style.color) < 3 && !hasGround(one)) found.add(`too pale for paper: ${name(one)}`)
      } else if (one.childElementCount === 0 && !one.matches('input, select, textarea, hr') && !['rgba(0, 0, 0, 0)', 'transparent'].includes(style.backgroundColor) && !isPrinted(style)) found.add(`only a colour: ${name(one)}`)
    }
    return [...found]
  })
  await page.evaluate(() => { dispatchEvent(new Event('afterprint')) })
  await page.emulateMedia({ media: null })
  if (before) await page.setViewportSize(before)
  return words ? lost : lost.filter((what) => !what.startsWith('too pale'))
}
