/** The switch to the organisation of the page while the service does not answer (`OrgRoute.tsx`, `ask-again.ts`), in Chromium. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { browserPage } from './fixtures/browser-page'

const fixture = await browserPage(join(import.meta.dir, 'fixtures/org-route-entry.tsx'))
type InPage = Window & { service: { down: boolean | number; asked: number } }

describe.skipIf(fixture.isMissing)('a page of an organisation whose switch the service did not answer', () => {
  beforeAll(fixture.start, 120_000)
  afterAll(fixture.stop, 30_000)

  const asked = (page: Page) => page.evaluate(() => (window as unknown as InPage).service.asked)
  const say = (page: Page, down: boolean | number) => page.evaluate((next) => void ((window as unknown as InPage).service.down = next), down)
  const words = (page: Page) => page.getByLabel('Words')
  /** The page with the failed switch, on a clock that the test moves. */
  const openFailed = async (work: (page: Page) => Promise<void>) =>
    fixture.open(async (page) => {
      await page.clock.install()
      await page.reload()
      await page.getByRole('alert').waitFor()
      expect(await asked(page)).toBe(1)
      await work(page)
    })

  test('it shows by itself once the service answers, and until then the same message stands', async () => {
    await openFailed(async (page) => {
      const message = await page.getByRole('alert').elementHandle()
      // The first wait is 5 to 7.5 s and the next one 10 to 15 s; the clock also goes on while the test itself takes its time
      await page.clock.runFor(3_000)
      expect(await asked(page)).toBe(1)
      await page.clock.runFor(5_000)
      expect(await asked(page)).toBe(2)
      // Drawn once, so a screen reader says it once
      expect(await message!.evaluate((el) => el.isConnected)).toBe(true)
      await page.clock.runFor(6_000)
      expect(await asked(page)).toBe(2)
      await say(page, false)
      await page.clock.runFor(9_500)
      await words(page).waitFor()
      expect(await asked(page)).toBe(3)
      // Nothing asks any more
      await page.clock.runFor(300_000)
      await page.evaluate(() => void window.dispatchEvent(new Event('online')))
      expect(await asked(page)).toBe(3)
    })
  }, 60_000)

  test('it shows at once when the network is back', async () => {
    await openFailed(async (page) => {
      await say(page, false)
      await page.evaluate(() => void window.dispatchEvent(new Event('online')))
      await words(page).waitFor()
      expect(await asked(page)).toBe(2)
    })
  }, 60_000)

  test('Retry works as before, and two of them never ask at the same time', async () => {
    await openFailed(async (page) => {
      await page.getByRole('button').click()
      await page.getByRole('alert').waitFor()
      expect(await asked(page)).toBe(2)
      await say(page, false)
      await page.getByRole('button').click()
      await words(page).waitFor()
      await page.clock.runFor(300_000)
      expect(await asked(page)).toBe(3)
    })
  }, 60_000)

  test('somebody who was taken out of the organisation meanwhile finds nothing there', async () => {
    await openFailed(async (page) => {
      await say(page, 404)
      await page.evaluate(() => void window.dispatchEvent(new Event('online')))
      await page.getByRole('button', { name: 'Retry' }).waitFor({ state: 'detached' })
      expect(await words(page).count()).toBe(0)
      await page.clock.runFor(300_000)
      expect(await asked(page)).toBe(2)
    })
  }, 60_000)

  test('a page that nobody looks at does not ask, and asks when it is looked at', async () => {
    await openFailed(async (page) => {
      const look = (state: string) =>
        page.evaluate((next) => {
          Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => next })
          document.dispatchEvent(new Event('visibilitychange'))
        }, state)
      await look('hidden')
      await page.clock.runFor(300_000)
      expect(await asked(page)).toBe(1)
      await say(page, false)
      await look('visible')
      await words(page).waitFor()
      expect(await asked(page)).toBe(2)
    })
  }, 60_000)
})
