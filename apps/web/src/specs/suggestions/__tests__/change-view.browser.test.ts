/**
 * QAL (#1865): the change that is decided is in view, also for somebody who presses "Previous change" faster than the text slides.
 *
 * Needs Chromium (`npx playwright install chromium`); without it the test is skipped with that reason.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { browserPage } from '../../../shell/__tests__/fixtures/browser-page'

const fixture = await browserPage(join(import.meta.dir, 'fixtures/change-view-entry.ts'))

/** Three changes in a text of which 400 pixels can be seen: the first two together, the third further down. */
const TEXT = `<div id="text" style="height: 400px; overflow-y: auto"><div data-spec-editor-content style="position: relative; height: 3000px">${[100, 900, 1400].map((top) => `<div style="position: absolute; top: ${top}px"><p style="margin: 0; height: 40px">What changes</p><div class="card" style="height: 60px">Accept</div></div>`).join('')}</div></div>`

/** Shows one change after the other, `apart` milliseconds between them, and says where the last one is once the text stands still. */
const show = (page: Page, changes: number[], apart: number, from = 0) =>
  page.evaluate(async ([all, wait, top]) => {
    const { bringIntoView } = window as unknown as { bringIntoView(card: Element, bar: null): void }
    const text = document.querySelector('#text')!
    text.scrollTop = top
    for (const n of all) {
      document.querySelector('.spec-change-framed')?.classList.remove('spec-change-framed')
      const card = document.querySelectorAll('.card')[n]!
      card.previousElementSibling!.classList.add('spec-change-framed')
      bringIntoView(card, null)
      await new Promise((done) => setTimeout(done, wait))
    }
    let was = -1
    while (was !== text.scrollTop) {
      was = text.scrollTop
      await new Promise((done) => setTimeout(done, 150))
    }
    const card = document.querySelector('.spec-change-framed')!.getBoundingClientRect()
    return { isSeen: card.top >= 0 && card.top + 100 <= 400, scrolled: text.scrollTop }
  }, [changes, apart, from] as const)

describe.skipIf(fixture.isMissing)('the change that is decided', () => {
  beforeAll(fixture.start, 120_000)
  afterAll(fixture.stop, 30_000)

  test('stays in view when the text still slides to the one before it', () => fixture.open(async (page) => {
    await page.setViewportSize({ width: 800, height: 600 })
    await page.setContent(TEXT)
    // the first is seen from the beginning: nothing slides
    expect(await show(page, [0], 0)).toEqual({ isSeen: true, scrolled: 0 })
    expect((await show(page, [1], 0)).isSeen, 'one further down').toBe(true)
    // on the way to the second, the person goes back to the first; some times over, because the browser stops a slide a frame late
    for (const apart of [0, 20, 60, 60, 60, 80, 80, 80]) expect((await show(page, [1, 0], apart)).isSeen, `${apart} ms after it`).toBe(true)
    // from the end to the first, as fast as somebody can press
    for (const apart of [0, 40, 90, 150]) expect((await show(page, [2, 1, 0], apart, 1200)).isSeen, `three presses, ${apart} ms apart`).toBe(true)
  }), 60_000)
})
