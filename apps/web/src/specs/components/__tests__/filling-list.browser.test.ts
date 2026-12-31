/** In Chromium: a long list that is drawn whole begins with what fills the window, and the rest follows by itself (`filling-list.ts`, BIG-1). */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import type { Page } from '@playwright/test'
import { join } from 'node:path'
import { browserPage } from '../../../shell/__tests__/fixtures/browser-page'
import { DRAWN_AT_ONCE, nextDrawn } from '../filling-list'

test('each time as many again as there are, and never more than there is', () => {
  expect([nextDrawn(60, 1_000), nextDrawn(960, 1_000), nextDrawn(60, 61)]).toEqual([120, 1_000, 61])
})

const fixture = await browserPage(join(import.meta.dir, 'fixtures/filling-list-entry.tsx'))
const drawnWith = (page: Page) => page.evaluate(() => [...(window as unknown as { drawnWith: number[] }).drawnWith])
const rows = (page: Page) => page.locator('li').count()
const until = (page: Page, count: number) => page.waitForFunction((n) => document.querySelectorAll('li').length === n, count)

describe.skipIf(fixture.isMissing)('a list of a thousand rows', () => {
  beforeAll(() => fixture.start(), 60_000)
  afterAll(() => fixture.stop(), 30_000)

  for (const browser of ['one that says when it has time', 'one that does not, as Safari'] as const) {
    test(`${browser}: the first rows are there at once, the rest comes by itself, and a list that grows goes on from there`, async () => {
      await fixture.open(async (page) => {
        if (browser !== 'one that says when it has time') await page.evaluate(() => { location.hash = '#safari'; location.reload() })
        await until(page, 1_000)
        expect(await drawnWith(page)).toEqual([DRAWN_AT_ONCE, 120, 240, 480, 960, 1_000])
        await page.getByText('More').click()
        await until(page, 1_500)
        // what was there stays there
        expect((await drawnWith(page)).slice(6)).toEqual([1_500])
        await page.getByText('Fewer').click()
        await until(page, 30)
      })
    }, 60_000)
  }

  test('paper has all rows, also when it is printed before they were drawn', async () => {
    await fixture.open(async (page) => {
      await page.locator('li').first().waitFor()
      const [before, onPaper] = await page.evaluate(async () => {
        // the list grows, and the page is printed in the same moment
        const count = () => document.querySelectorAll('li').length
        const more = document.querySelector('button')!
        for (let i = 0; i < 4; i++) more.click()
        await new Promise(requestAnimationFrame)
        const before = count()
        window.dispatchEvent(new Event('beforeprint'))
        return [before, count()]
      })
      expect(before!).toBeLessThan(3_000)
      expect(onPaper).toBe(3_000)
      expect(await rows(page)).toBe(3_000)
    })
  }, 60_000)
})
