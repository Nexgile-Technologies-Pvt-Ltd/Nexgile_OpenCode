/** What the keyboard comes to is not left behind a bar that stays in the window (packages/ui/src/lib/focus-clear.ts, WCAG 2.4.11). */
import { expect, type Page } from '@playwright/test'

/** Presses `key` so many times, as somebody does who works with the keyboard alone, and holds that no bar that stays lies over what has the focus. */
export async function expectNoBarOver(page: Page, key: 'Tab' | 'Shift+Tab', times: number): Promise<void> {
  const behind: string[] = []
  const met = new Set<string>()
  for (let n = 0; n < times; n++) {
    await page.keyboard.press(key)
    // two frames: the browser scrolls, and then the page
    const at = await page.evaluate(async () => {
      for (let frame = 0; frame < 2; frame++) await new Promise(requestAnimationFrame)
      const one = document.activeElement!
      const { left, top, width, height } = one.getBoundingClientRect()
      const name = `${one.tagName.toLowerCase()} "${(one.getAttribute('aria-label') ?? one.textContent ?? '').trim().slice(0, 60)}"`
      for (const [x, y] of [[0.5, 0.5], [0.05, 0.05], [0.95, 0.05], [0.05, 0.95], [0.95, 0.95]] as const) {
        for (let hit = document.elementFromPoint(left + width * x, top + height * y); hit && !hit.contains(one) && !one.contains(hit); hit = hit.parentElement) {
          if (getComputedStyle(hit).position === 'sticky') return { name, over: `${hit.tagName.toLowerCase()} "${(hit.textContent ?? '').trim().slice(0, 40)}"` }
        }
      }
      return { name, over: null }
    })
    met.add(at.name)
    if (at.over) behind.push(`${at.name} behind ${at.over}`)
  }
  expect(behind, 'what had the focus behind a bar').toEqual([])
  // else the keys went nowhere, and nothing was looked at
  expect(met.size).toBeGreaterThan(times / 3)
}
