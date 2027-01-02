/** Whether a page has room in its window: nothing beside it, no word that is broken because its box is too narrow, and on a phone nothing too small to be pressed. */
import { expect, type Page } from '@playwright/test'
import { expectRoomForThumbs } from './thumbs.ts'

/**
 * Words of up to 14 letters, and numbers, that stand in more than one line. A box that is too narrow for "Finance" shows it as six lines, and nothing is wide
 * for it. What breaks anywhere on purpose (code, addresses, a name of many letters) is no such word.
 */
const brokenWords = (within: string): string[] => {
  const found: string[] = []
  /** Such as the head of a table whose rows stand below each other. */
  const isForEarsOnly = (box: Element | null): boolean => box !== null && (getComputedStyle(box).clipPath === 'inset(50%)' || isForEarsOnly(box.parentElement))
  const texts = document.createTreeWalker(document.querySelector(within) ?? document.body, NodeFilter.SHOW_TEXT)
  const range = document.createRange()
  for (let node = texts.nextNode() as Text | null, looked = 0; node && looked < 5000; node = texts.nextNode() as Text | null) {
    const box = node.parentElement
    if (!box || node.data.trim() === '' || box.closest('script, style, svg, pre, code, textarea, details:not([open]) > :not(summary)')) continue
    const { fontSize, visibility } = getComputedStyle(box)
    const { width, height } = box.getBoundingClientRect()
    if (visibility !== 'visible' || width < 3 || height < 1.8 * Number.parseFloat(fontSize)) continue
    for (const { 0: word, index } of node.data.matchAll(/(?<![^\s“”„‘’(])(?:\p{L}{3,14}|\d[\d.,]{1,12}\d)(?=[,.;:!?]*(?:[\s“”’)]|$))/gu)) {
      looked++
      range.setStart(node, index)
      range.setEnd(node, index + word.length)
      const lines = new Set([...range.getClientRects()].filter((part) => part.width > 0).map((part) => Math.round(part.top)))
      if (lines.size > 1 && !isForEarsOnly(box)) found.push(`"${word}" stands in ${lines.size} lines of "${node.data.trim().slice(0, 60)}"`)
    }
  }
  return found.slice(0, 5)
}

/** How high a button is at least where a thumb presses it: 44 pixels. Firefox counts in sixtieths of a pixel, and then 44 can be 43.9999. */
export const THUMB = 43.9

/**
 * The page changes a moment after its window does, so this waits for it. `within`: what is open over the page, whose words are read then. A page keeps its order
 * as long as a dialog is open over it (`useIsWide`), and nobody reads what is behind.
 */
export async function fits(page: Page, within = 'body'): Promise<void> {
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), 'nothing is beside the window').toBeLessThanOrEqual(0)
  await expect.poll(() => page.evaluate(brokenWords, within), 'no word is broken in its middle').toEqual([])
  await expectRoomForThumbs(page)
}
