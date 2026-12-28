/** The search on top of the Knowledge tree, in Chromium: when the files themselves are searched, and which addresses it leaves behind. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { browserPage } from '../../../shell/__tests__/fixtures/browser-page'
import { SEARCH_AFTER_MS } from '../use-tree-search'
import type { TreeSearchPage } from './fixtures/tree-search-entry'

const fixture = await browserPage(join(import.meta.dir, 'fixtures/tree-search-entry.tsx'))

describe.skipIf(fixture.isMissing)('the search on top of the tree', () => {
  beforeAll(fixture.start, 120_000)
  afterAll(fixture.stop, 30_000)

  const field = (page: Page) => page.getByRole('searchbox')
  const press = (page: Page) => page.getByRole('button', { name: 'Search', exact: true }).click()
  const did = (page: Page) => page.evaluate(() => ({ again: (window as unknown as TreeSearchPage).again, went: (window as unknown as TreeSearchPage).went }))
  const shows = (page: Page, words: string) => page.waitForFunction((expected) => new URLSearchParams(location.search).get('q') === expected && document.querySelector<HTMLInputElement>('[data-tree-search]')?.value === expected, words, { timeout: 5_000 })
  const START = '/o/acme/specs/SHOP/knowledge'

  test('the files are searched once somebody stops typing, and at once with Enter', async () => {
    await fixture.open(async (page) => {
      await press(page)
      await field(page).pressSequentially('refund', { delay: 20 })
      expect((await did(page)).went).toEqual([])
      await shows(page, 'refund')
      await field(page).press('End')
      await page.keyboard.type('s')
      await page.keyboard.press('Enter')
      await shows(page, 'refunds')
      await page.waitForTimeout(SEARCH_AFTER_MS * 2)
      expect(await did(page)).toEqual({ again: 0, went: [`${START}?q=refund`, `${START}?q=refunds`] })
      // each word of one search is not a page of its own: Back leaves the search
      await page.goBack()
      expect(new URL(page.url()).search).toBe('')
    })
  }, 60_000)

  test('Enter on the words that are shown searches the files again, for one that was read since', async () => {
    await fixture.open(async (page) => {
      await press(page)
      await field(page).fill('refund')
      await page.keyboard.press('Enter')
      await shows(page, 'refund')
      expect((await did(page)).again).toBe(0)
      await page.keyboard.press('Enter')
      await field(page).fill(' refund ')
      await page.keyboard.press('Enter')
      expect(await did(page)).toEqual({ again: 2, went: [`${START}?q=refund`] })
    })
  }, 60_000)

  test('Enter with nothing typed does nothing, and closing the search leaves it', async () => {
    await fixture.open(async (page) => {
      await press(page)
      await field(page).press('Enter')
      expect(await did(page)).toEqual({ again: 0, went: [] })
      await field(page).fill('refund')
      await page.getByRole('combobox').selectOption('old')
      await field(page).press('Enter')
      await shows(page, 'refund')
      expect(await page.locator('output').innerText()).toBe('old')
      await press(page)
      await field(page).waitFor({ state: 'detached' })
      expect(new URL(page.url()).search).toBe('')
      expect(await page.locator('output').innerText()).toBe('all')
      // what was typed just before it was closed is not searched after all
      await press(page)
      await field(page).fill('late')
      await press(page)
      await page.waitForTimeout(SEARCH_AFTER_MS * 2)
      expect(new URL(page.url()).search).toBe('')
    })
  }, 60_000)

  test('a link with a search shows its words, Escape takes them out first and then closes', async () => {
    await fixture.open(async (page) => {
      await page.goto(`${new URL(page.url()).origin}/?q=voucher`)
      await shows(page, 'voucher')
      await field(page).press('Escape')
      await page.waitForFunction(() => location.search === '')
      expect(await field(page).inputValue()).toBe('')
      await field(page).press('Escape')
      await field(page).waitFor({ state: 'detached' })
    })
  }, 60_000)
})
