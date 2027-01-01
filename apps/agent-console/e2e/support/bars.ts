import { expect, type Locator, type Page } from '@playwright/test'

/**
 * The keyboard comes to this, forwards and backwards, and the bar that stays (`ui/use-kept-bar.ts`) does not lie over it, wherever the page stands just now: above
 * the window, wholly and half behind the bar, in the middle, and below the window.
 */
export async function expectNeverBehindTheBar(page: Page, one: Locator): Promise<void> {
  const where = () =>
    one.evaluate((it) => {
      const [box, bar] = [it.getBoundingClientRect(), document.querySelector('[data-kept-bar]')!.getBoundingClientRect()]
      const isHit = (y: number): boolean => it.contains(document.elementFromPoint(box.x + box.width / 2, y))
      return { isUnder: box.bottom > bar.top && box.top < bar.bottom, isSeen: isHit(box.top + 3) && isHit(box.bottom - 3) }
    })
  const ways: Array<['Tab' | 'Shift+Tab', Locator]> = []
  for (const [there, back] of [['Shift+Tab', 'Tab'], ['Tab', 'Shift+Tab']] as const) {
    await one.focus()
    await page.keyboard.press(there)
    const name = `beside-${back}`
    await page.evaluate((mark) => document.activeElement!.setAttribute('data-test-stop', mark), name)
    ways.push([back, page.locator(`[data-test-stop="${name}"]`)])
  }
  /** Where the bar lies while it stays: a bar at the top may have a place further down as long as the page is not scrolled. */
  const { bar, high } = await page.locator('[data-kept-bar]').evaluate((it: HTMLElement) => {
    const [high, style] = [it.offsetHeight, getComputedStyle(it)]
    return { bar: it.dataset.keptBar === 'top' ? parseFloat(style.top) : window.innerHeight - high - parseFloat(style.bottom), high }
  })
  const below = page.viewportSize()!.height
  let wasUnder = 0
  for (const top of [-80, bar - 20, bar + 8, bar + high - 12, Math.round(below / 2), below + 80])
    for (const [key, from] of ways) {
      await from.evaluate((it: HTMLElement) => it.focus({ preventScroll: true }))
      await one.evaluate((it, to) => window.scrollBy({ top: it.getBoundingClientRect().top - to, behavior: 'instant' }), top)
      if ((await where()).isUnder) wasUnder++
      await page.keyboard.press(key)
      await expect(one).toBeFocused()
      const { isUnder, isSeen } = await where()
      expect({ top, key, isUnder, isSeen }).toEqual({ top, key, isUnder: false, isSeen: true })
    }
  // otherwise the page was too short to try anything
  expect(wasUnder).toBeGreaterThan(1)
}
