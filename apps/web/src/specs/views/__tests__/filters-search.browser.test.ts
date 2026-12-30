/**
 * The search above the lists of work, and the address: Back brings words into the field, and the entry in the menu takes them out again. On a
 * busy computer the words that Back had brought were written into the address once more, right after the menu had taken them out.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { browserPage } from '../../../shell/__tests__/fixtures/browser-page'

const fixture = await browserPage(join(import.meta.dir, 'fixtures/filters-search-entry.tsx'))
type Shown = { go(words: string, busyMs?: number): void; written: string[] }

const written = (page: Page): Promise<string[]> => page.evaluate(() => (window as unknown as Shown).written)
const field = (page: Page) => page.locator('input[data-filter="q"]')

describe.skipIf(fixture.isMissing)('the search above a list', () => {
  beforeAll(fixture.start, 120_000)
  afterAll(fixture.stop, 30_000)

  test('words that the address brings are shown and never written: not when the next address comes at once either', () =>
    fixture.open(async (page) => {
      await field(page).waitFor()
      for (const waitMs of [0, 100, 250, 290]) {
        await page.evaluate(async (waitMs) => {
          const { go } = window as unknown as Shown
          go('basket')
          await new Promise((done) => setTimeout(done, waitMs))
          go('', 400)
        }, waitMs)
        // longer than the pause after which typed words are written
        await page.evaluate(() => new Promise((done) => setTimeout(done, 500)))
        expect(await field(page).inputValue(), `after ${waitMs} ms`).toBe('')
        expect(await written(page), `after ${waitMs} ms`).toEqual([])
      }
    }), 60_000)

  test('what somebody types is written: after a pause, at once with Enter or when the field is left, and on top of what the address said', () =>
    fixture.open(async (page) => {
      const search = field(page)
      await search.fill('card')
      await page.waitForFunction(() => (window as unknown as Shown).written.length === 1)
      await search.fill('gift')
      await search.press('Enter')
      expect(await written(page)).toEqual(['card', 'gift'])
      await search.press('Enter')
      await search.fill('basket')
      await search.blur()
      expect(await written(page)).toEqual(['card', 'gift', 'basket'])
      await page.evaluate(() => (window as unknown as Shown).go('address'))
      await page.waitForFunction(() => document.querySelector<HTMLInputElement>('input[data-filter="q"]')!.value === 'address')
      await search.press('End')
      await search.pressSequentially('es')
      await search.press('Enter')
      expect(await written(page)).toEqual(['card', 'gift', 'basket', 'addresses'])
      // the cross of the field, as a person empties it
      await search.fill('')
      await page.waitForFunction(() => (window as unknown as Shown).written.length === 5)
      expect((await written(page)).at(-1)).toBe('')
    }), 60_000)
})
