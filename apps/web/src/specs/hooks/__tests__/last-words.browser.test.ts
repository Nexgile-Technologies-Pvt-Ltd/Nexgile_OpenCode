/** #2231: why nothing came of a press stands over the page when the page took the button and its line away, and only then; in Chromium. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { browserPage } from '../../../shell/__tests__/fixtures/browser-page'

const fixture = await browserPage(join(import.meta.dir, 'browser/last-words-entry.tsx'))
const WORDS = 'The project has a run that has not ended. Only one goes on at a time.'

describe.skipIf(fixture.isMissing)('the last words of a button', () => {
  beforeAll(fixture.start, 120_000)
  afterAll(fixture.stop, 30_000)

  /** Each way to send on a page of its own, opened with `query`. */
  const each = async (query: string, work: (page: Page, place: ReturnType<Page['locator']>) => Promise<void>) => {
    for (const name of ['Sends', 'Acts'] as const)
      await fixture.open(async (page) => {
        const faults: string[] = []
        page.on('pageerror', (error) => faults.push(String(error)))
        await page.goto(new URL(query, page.url()).href)
        const place = page.getByRole('region', { name })
        await place.getByRole('button', { name: 'Press' }).click()
        await work(page, place)
        expect(faults).toEqual([])
      })
  }
  const over = (page: Page) => page.locator('[data-sonner-toast]')
  const gone = (place: ReturnType<Page['locator']>) => place.waitFor({ state: 'detached' })

  test('the page reads itself again and has no such button any more: the line stands over the page, once', async () => {
    await each('/?when=read', async (page, place) => {
      await gone(place)
      await over(page).waitFor()
      expect(await over(page).count()).toBe(1)
      expect(await over(page).innerText()).toContain(WORDS)
    })
  }, 60_000)

  test('the page had heard of it before the answer came, so the line was never there', async () => {
    await each('/?when=before', async (page, place) => {
      await gone(place)
      await over(page).waitFor()
      expect(await over(page).innerText()).toContain(WORDS)
    })
  }, 60_000)

  test('it is not said twice: while the line stands, after somebody had the time to read it, and when they closed it themselves', async () => {
    await each('/?when=never', async (page, place) => {
      expect(await place.getByRole('alert').innerText()).toBe(WORDS)
      await page.waitForTimeout(400)
      expect(await over(page).count()).toBe(0)
      await place.getByRole('button', { name: 'Close' }).click()
      await gone(place)
      await page.waitForTimeout(400)
      expect(await over(page).count()).toBe(0)
    })
    await each('/?when=late', async (page, place) => {
      await gone(place)
      await page.waitForTimeout(400)
      expect(await over(page).count()).toBe(0)
    })
  }, 60_000)

  test('a form whose person is on another page by then is said once, with the page and the way back', async () => {
    await each('/?when=before&form', async (page, place) => {
      await gone(place)
      await over(page).waitFor()
      await page.waitForTimeout(400)
      expect(await over(page).count()).toBe(1)
      expect(await over(page).innerText()).toContain('“The run”')
      await over(page).getByRole('button', { name: 'Go there' }).click()
      await page.waitForURL(/\?when=before&form$/)
    })
  }, 60_000)

  test('an ended session says it itself, and so does a page that has its own words', async () => {
    await each('/?when=read&silent', async (page, place) => {
      await gone(place)
      await page.waitForTimeout(400)
      expect(await over(page).count()).toBe(0)
    })
    await fixture.open(async (page) => {
      await page.goto(new URL('/?when=read&said', page.url()).href)
      const place = page.getByRole('region', { name: 'Sends' })
      await place.getByRole('button', { name: 'Press' }).click()
      await gone(place)
      await page.waitForTimeout(400)
      expect(await over(page).count()).toBe(0)
    })
  }, 60_000)
})
