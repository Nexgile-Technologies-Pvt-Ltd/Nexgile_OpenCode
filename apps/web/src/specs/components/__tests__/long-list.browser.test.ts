/** In Chromium: a long list asks the page for its styles and places while it stands still, not at each step of the scrolling (`long-list.ts`, QAL). */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import type { Page } from '@playwright/test'
import { join } from 'node:path'
import { browserPage } from '../../../shell/__tests__/fixtures/browser-page'

const fixture = await browserPage(join(import.meta.dir, 'fixtures/long-list-entry.tsx'))
type Asked = { styles: number; places: number }
const asked = (page: Page) => page.evaluate(() => ({ ...(window as unknown as { asked: Asked }).asked }))
/** Scrolls by one row at a time, one step for each picture. */
const scroll = (page: Page, steps: number) => page.evaluate(async (count) => {
  const box = document.querySelector('#box')!
  for (let at = 0; at < count; at++) {
    box.scrollTop += 32
    await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))
  }
}, steps)
/** How far the first row that is seen stands from where it belongs, in pixels. */
const askew = (page: Page) => page.evaluate(() => {
  const [box, list] = [document.querySelector('#box')!, document.querySelector('ul')!]
  const row = [...document.querySelectorAll('li')].find((one) => one.getBoundingClientRect().bottom > box.getBoundingClientRect().top + 1)!
  return Math.abs(row.getBoundingClientRect().top - list.getBoundingClientRect().top - Number(row.dataset.index) * row.offsetHeight)
})
/** Rows fill the box: nothing is empty where a row belongs. */
const seen = (page: Page) => page.evaluate(() => {
  const box = document.querySelector('#box')!.getBoundingClientRect()
  return [...document.querySelectorAll('li')].filter((one) => one.getBoundingClientRect().bottom > box.top && one.getBoundingClientRect().top < box.bottom).length
})

describe.skipIf(fixture.isMissing)('a long list in a page that scrolls', () => {
  beforeAll(() => fixture.start(), 60_000)
  afterAll(() => fixture.stop(), 30_000)

  test('forty steps of the wheel ask no more than the first one and the end', async () => {
    await fixture.open(async (page) => {
      await page.locator('li').first().waitFor()
      await scroll(page, 2)
      const before = await asked(page)
      await scroll(page, 40)
      const after = await asked(page)
      expect({ styles: after.styles - before.styles, places: after.places - before.places }).toEqual({ styles: 0, places: 0 })
      expect([await askew(page), await seen(page)]).toEqual([0, 17])
    })
  }, 60_000)

  test('when what stands above grows, also during the scrolling, the rows are right once it stands still', async () => {
    await fixture.open(async (page) => {
      await page.locator('li').first().waitFor()
      await scroll(page, 20)
      await page.evaluate(() => document.querySelector('button')!.click())
      await scroll(page, 3)
      await page.evaluate(() => new Promise((done) => setTimeout(() => done(null), 600)))
      expect(await askew(page)).toBe(0)
      expect(await seen(page)).toBeGreaterThanOrEqual(12)
      await scroll(page, 200)
      expect([await askew(page), await seen(page)]).toEqual([0, 17])
    })
  }, 60_000)
})
