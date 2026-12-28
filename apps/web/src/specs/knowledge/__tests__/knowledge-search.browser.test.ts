/** The search of Knowledge, in Chromium: the passages, the names, and the names of what only the person sees (KNW-3), whichever answers first or not at all. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { browserPage } from '../../../shell/__tests__/fixtures/browser-page'
import type { AskedSearch, KnowledgeSearchPage } from './fixtures/knowledge-search-entry'

const fixture = await browserPage(join(import.meta.dir, 'fixtures/knowledge-search-entry.tsx'))

describe.skipIf(fixture.isMissing)('the search of Knowledge', () => {
  beforeAll(fixture.start, 120_000)
  afterAll(fixture.stop, 30_000)

  type Names = Parameters<KnowledgeSearchPage['answer']>[1]
  const show = async (page: Page, next: { text?: string | null; ownId?: string | null }) => {
    await page.locator('output').waitFor({ timeout: 5_000 })
    await page.evaluate((now) => (window as unknown as KnowledgeSearchPage).show(now), next)
  }
  const asked = (page: Page, of: Array<AskedSearch['of']>, words: string) =>
    page.waitForFunction((all) => JSON.stringify((window as unknown as KnowledgeSearchPage).asked.map((one) => `${one.of} ${one.words}`).sort()) === JSON.stringify(all), of.map((one) => `${one} ${words}`).sort(), { timeout: 5_000 })
  /** Answers each of these questions as soon as it was asked. */
  const answer = async (page: Page, words: string, names: Partial<Record<AskedSearch['of'], Names>>) => {
    for (const [of, files] of Object.entries(names) as Array<[AskedSearch['of'], Names]>) {
      await page.waitForFunction((one) => (window as unknown as KnowledgeSearchPage).asked.some((all) => all.of === one.of && all.words === one.words), { of, words }, { timeout: 5_000 })
      await page.evaluate(([question, answers]) => (window as unknown as KnowledgeSearchPage).answer(question, answers), [{ of, words }, files] as const)
    }
  }
  const words = (page: Page) => page.locator('output').innerText()
  const shows = (page: Page, text: string) => page.waitForFunction((expected) => document.querySelector('output')?.textContent === expected, text, { timeout: 5_000 }).catch(async () => expect(await words(page)).toBe(text))

  test('the names of the person\'s own files stand last and are marked; one that is still read does not', async () => {
    await fixture.open(async (page) => {
      await show(page, { text: 'price' })
      await asked(page, ['mine', 'org', 'passages', 'project'], 'price')
      await answer(page, 'price', { mine: ['My price', { name: 'Half price', status: 'processing' }], project: ['Price list'], org: ['Prices of all'] })
      await shows(page, 'searching')
      await answer(page, 'price', { passages: ['Returns'] })
      await shows(page, 'price: Returns; Price list, Prices of all, My price (only you)')
    })
  }, 60_000)

  test('names that do not come leave the passages as they are', async () => {
    await fixture.open(async (page) => {
      await show(page, { text: 'price' })
      await answer(page, 'price', { mine: null, project: ['Price list'], org: [], passages: ['Returns'] })
      await shows(page, 'price: Returns; Price list')
      await page.evaluate(() => (window as unknown as KnowledgeSearchPage).again())
      await shows(page, 'searching')
      await answer(page, 'price', { mine: ['My price'], project: null, org: [], passages: [] })
      await shows(page, 'price: no passage; My price (only you)')
    })
  }, 60_000)

  test('passages that do not come are a failure, and the search can be tried again', async () => {
    await fixture.open(async (page) => {
      await show(page, { text: 'price' })
      await answer(page, 'price', { mine: ['My price'], project: [], org: [], passages: null })
      await shows(page, 'failed')
      await page.evaluate(() => (window as unknown as KnowledgeSearchPage).again())
      await asked(page, ['mine', 'org', 'passages', 'project'], 'price')
    })
  }, 60_000)

  test('of two searches for the same words the later one counts, also when the first one fails after it', async () => {
    await fixture.open(async (page) => {
      await show(page, { text: 'price', ownId: null })
      await asked(page, ['org', 'passages', 'project'], 'price')
      await page.evaluate(() => (window as unknown as KnowledgeSearchPage).again())
      await asked(page, ['org', 'org', 'passages', 'passages', 'project', 'project'], 'price')
      await answer(page, 'price', { project: [], org: [], passages: null })
      // time enough to draw it
      await page.evaluate(() => new Promise((done) => setTimeout(done, 100)))
      expect(await words(page)).toBe('searching')
      await answer(page, 'price', { project: [], org: [], passages: ['Returns'] })
      await shows(page, 'price: Returns; no name')
    })
  }, 60_000)

  test('who keeps nothing for themselves is not asked about it, and once they do, they are', async () => {
    await fixture.open(async (page) => {
      await show(page, { text: 'price', ownId: null })
      await asked(page, ['org', 'passages', 'project'], 'price')
      await answer(page, 'price', { project: [], org: [], passages: ['Returns'] })
      await shows(page, 'price: Returns; no name')
      await show(page, { ownId: 'own' })
      await asked(page, ['mine', 'org', 'passages', 'project'], 'price')
    })
  }, 60_000)

  test('a late answer never stands under other words, and words that are too long for a name are searched in the files only', async () => {
    await fixture.open(async (page) => {
      await show(page, { text: 'price' })
      await asked(page, ['mine', 'org', 'passages', 'project'], 'price')
      const long = 'price '.repeat(60).trim()
      await show(page, { text: long })
      await answer(page, 'price', { mine: ['My price'], project: [], org: [], passages: ['Returns'] })
      await shows(page, 'searching')
      await asked(page, ['passages'], long)
      await answer(page, long, { passages: [] })
      await shows(page, `${long}: no passage; no name`)
      await show(page, { text: null })
      expect(await page.evaluate(() => (window as unknown as KnowledgeSearchPage).asked)).toEqual([])
    })
  }, 60_000)
})
