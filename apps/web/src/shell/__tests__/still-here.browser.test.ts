/** In Chromium: an address of another site that is answered late takes only somebody away who still stands before what they pressed (`use-still-here.ts`). */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import type { Page } from '@playwright/test'
import { join } from 'node:path'
import { browserPage } from './fixtures/browser-page'

const fixture = await browserPage(join(import.meta.dir, 'fixtures/still-here-entry.tsx'))
type InPage = Window & { answer(): void; asked(): number }

describe.skipIf(fixture.isMissing)('an answer that leads to another site', () => {
  beforeAll(() => fixture.start(), 120_000)
  afterAll(() => fixture.stop(), 30_000)

  /** "Connect" is pressed, these buttons after it, and then the answer comes. Where the person is, and what they had begun to write there. */
  const after = async (...then: string[]): Promise<{ at: string; words: string | null }> => {
    let seen = { at: '', words: null as string | null }
    await fixture.open(async (page: Page) => {
      await page.route('https://code.example/**', (route) => route.fulfill({ contentType: 'text/html', body: '<h1>Install</h1>' }))
      await page.getByRole('button', { name: 'Connect' }).click()
      for (const name of then) await page.getByRole('button', { name }).click()
      if (then.length > 0) await page.getByRole('textbox').fill('A page about')
      expect(await page.evaluate(() => (window as unknown as InPage).asked())).toBe(1)
      await page.evaluate(() => (window as unknown as InPage).answer())
      if (then.length === 0) await page.waitForURL('https://code.example/**')
      else await Bun.sleep(400)
      const words = page.getByRole('textbox')
      seen = { at: page.url().replace(/^http:\/\/127\.0\.0\.1:\d+/, ''), words: (await words.count()) > 0 ? await words.inputValue() : null }
    })
    return seen
  }

  test('whoever waits for it goes there', async () => {
    expect(await after()).toEqual({ at: 'https://code.example/install', words: null })
  }, 60_000)

  test('whoever has gone on, came back since, or closed it, stays with what they write', async () => {
    expect(await after('Other page')).toEqual({ at: '/other', words: 'A page about' })
    expect(await after('Other page', 'Back again')).toEqual({ at: '/', words: 'A page about' })
    expect(await after('Close')).toEqual({ at: '/', words: 'A page about' })
  }, 60_000)
})
