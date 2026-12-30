/**
 * The list of suggestions beside a text in which somebody types. Each letter moves the marks of all that wait, and one decision tells the
 * list about ten times: an entry is drawn anew only when something that it shows changed. (With 40 waiting, Safari needed a third of a
 * second for each letter and stood still for more than one after a decision.)
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { browserPage } from '../../../shell/__tests__/fixtures/browser-page'

const fixture = await browserPage(join(import.meta.dir, 'fixtures/suggestions-list-entry.tsx'))
type Shown = { step: number; change(next: object): void; drawn: string[]; pressed: string[] }

/** Which entries are drawn when this changes, once the page has drawn it. */
const drawnFor = (page: Page, next: object): Promise<string[]> =>
  page.evaluate(async (next) => {
    const shown = window as unknown as Shown
    const step = shown.step
    shown.change(next)
    while (shown.step === step) await new Promise((done) => setTimeout(done, 10))
    return [...new Set(shown.drawn)]
  }, next)

describe.skipIf(fixture.isMissing)('40 suggestions beside a text', () => {
  beforeAll(fixture.start, 120_000)
  afterAll(fixture.stop, 30_000)

  test('a letter in the text draws none of them; what an entry shows, that one; a minute, all', () =>
    fixture.open(async (page) => {
      await page.locator('[data-suggestion-id="s39"]').waitFor()
      expect(await drawnFor(page, { typed: 1 })).toEqual([])
      expect(await drawnFor(page, { typed: 2 })).toEqual([])
      // the page asks the time again with each reading
      expect(await drawnFor(page, { now: Date.parse('2026-12-02T10:10:21.000Z') })).toEqual([])
      expect(await drawnFor(page, { words: 'newer' })).toEqual(['s3'])
      expect(await page.locator('[data-suggestion-id="s3"] [data-suggestion-after]').textContent()).toBe('newer')
      expect(await page.locator('[data-suggestion-id="s4"] time').textContent()).toBe('9 minutes ago')
      expect(await drawnFor(page, { now: Date.parse('2026-12-02T10:11:20.000Z') })).toHaveLength(40)
      expect(await page.locator('[data-suggestion-id="s4"] time').textContent()).toBe('10 minutes ago')
      expect(await drawnFor(page, { busy: true })).toHaveLength(40)
      expect(await page.locator('[data-suggestion-accept]:disabled').count()).toBe(40)
    }), 60_000)

  test('the buttons of an entry that was not drawn anew do what the page does now', () =>
    fixture.open(async (page) => {
      await page.locator('[data-suggestion-id="s39"]').waitFor()
      expect(await drawnFor(page, { typed: 7 })).toEqual([])
      const third = page.locator('[data-suggestion-id="s2"]')
      await third.locator('[data-suggestion-show]').click()
      await third.locator('[data-suggestion-accept]').click()
      await third.locator('[data-suggestion-reject]').click()
      expect(await page.evaluate(() => (window as unknown as Shown).pressed)).toEqual(['show s2 after 7', 'accept s2 after 7', 'reject s2 after 7'])
    }), 60_000)
})
