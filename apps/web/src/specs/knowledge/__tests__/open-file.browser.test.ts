/** The file that is open, in Chromium: an answer that comes late never takes the place of what is open by then. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { browserPage } from '../../../shell/__tests__/fixtures/browser-page'
import type { OpenFilePage } from './fixtures/open-file-entry'

const fixture = await browserPage(join(import.meta.dir, 'fixtures/open-file-entry.tsx'))

describe.skipIf(fixture.isMissing)('the file that is open', () => {
  beforeAll(fixture.start, 120_000)
  afterAll(fixture.stop, 30_000)

  const go = (page: Page, id: string) => page.evaluate((to) => {
    history.pushState(null, '', `?file=${to}`)
    dispatchEvent(new PopStateEvent('popstate'))
  }, id)
  const asked = (page: Page, ids: string[]) => page.waitForFunction((all) => JSON.stringify((window as unknown as OpenFilePage).asked) === JSON.stringify(all), ids, { timeout: 5_000 })
  const answer = (page: Page, id: string, name: string | null) => page.evaluate(([of, called]) => (window as unknown as OpenFilePage).answer(of!, called!), [id, name] as const)
  /** The action answers with the file as it is then, or only asks to read it again. */
  const done = (page: Page, id: string, name?: string) =>
    page.evaluate(([of, called]) => {
      const { put, reread } = (window as unknown as OpenFilePage).actionOf(of!)
      if (called) put({ id: of, name: called, status: 'ready', readingReport: [] } as never)
      else void reread()
    }, [id, name] as const)
  const shows = (page: Page, words: string) => page.locator('output', { hasText: new RegExp(`^${words}$`) }).waitFor({ timeout: 5_000 })

  test('what an action answers is shown at once, and read again with its versions', async () => {
    await fixture.open(async (page) => {
      await shows(page, 'none')
      await go(page, 'a')
      await shows(page, 'loading')
      await asked(page, ['a'])
      await answer(page, 'a', 'Prices')
      await shows(page, 'Prices')
      await done(page, 'a', 'New prices')
      await shows(page, 'New prices')
      await asked(page, ['a'])
      await answer(page, 'a', 'New prices, read')
      await shows(page, 'New prices, read')
    })
  }, 60_000)

  test('an action on one file that is done while the next one is read leaves that one alone', async () => {
    await fixture.open(async (page) => {
      await go(page, 'a')
      await asked(page, ['a'])
      await answer(page, 'a', 'Prices')
      await shows(page, 'Prices')
      await go(page, 'b')
      await asked(page, ['b'])
      await done(page, 'a', 'Old prices')
      await asked(page, ['b'])
      await answer(page, 'b', 'Rules')
      await shows(page, 'Rules')
      // "read what is open again" means what is open now
      await done(page, 'a')
      await asked(page, ['b'])
      await answer(page, 'b', 'Rules, replaced by Prices')
      await shows(page, 'Rules, replaced by Prices')
    })
  }, 60_000)

  test('an answer for the file before is never shown, and one that is gone keeps its name', async () => {
    await fixture.open(async (page) => {
      await go(page, 'a')
      await asked(page, ['a'])
      await go(page, 'b')
      await asked(page, ['a', 'b'])
      await answer(page, 'b', 'Rules')
      await answer(page, 'a', 'Prices')
      await shows(page, 'Rules')
      await done(page, 'b')
      await asked(page, ['b'])
      await answer(page, 'b', null)
      await shows(page, 'gone: Rules')
      expect(await page.evaluate(() => (window as unknown as OpenFilePage).asked)).toEqual([])
    })
  }, 60_000)
})
