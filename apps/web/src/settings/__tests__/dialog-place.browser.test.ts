/** What somebody reads and is about to press in a dialog stays where it is while the dialog gets its answers, and when a choice shows more of it. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { browserPage } from '../../shell/__tests__/fixtures/browser-page'
import type { DialogPlacePage } from './fixtures/dialog-place-entry'

const fixture = await browserPage(join(import.meta.dir, 'fixtures/dialog-place-entry.tsx'))
/** What the app's styles do to a dialog. */
const STYLE = `*, ::before, ::after { box-sizing: border-box; margin: 0; padding: 0 } .m-auto { margin: auto } dialog { width: 28rem }
  [data-comes-below] { opacity: 0 !important; pointer-events: none }`
const ROOM = 900

describe.skipIf(fixture.isMissing)('a dialog that grows', () => {
  beforeAll(fixture.start, 120_000)
  afterAll(fixture.stop, 30_000)

  /** `isRead`: the person has had the time to see where it stands. */
  const open = (work: (page: Page) => Promise<void>, isRead = true) => fixture.open(async (page) => {
    await page.addStyleTag({ content: STYLE })
    await page.setViewportSize({ width: 1200, height: ROOM })
    await settle(page)
    if (isRead) await page.waitForTimeout(450)
    await work(page)
  })
  const settle = (page: Page) => page.evaluate(() => new Promise<void>((done) => setTimeout(() => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(done, 50))), 150)))
  const answer = async (page: Page, height: number | null) => {
    await page.evaluate((value) => (window as unknown as DialogPlacePage).answer(value), height)
    await settle(page)
  }
  const topOf = (page: Page, what: string) => page.locator(what).evaluate((one) => Math.round(one.getBoundingClientRect().top))
  const box = (page: Page) => page.locator('dialog').evaluate((one) => { const { top, bottom, height } = one.getBoundingClientRect(); return { top: Math.round(top), free: Math.round(innerHeight - bottom), height: Math.round(height) } })
  const isSeen = (page: Page, what: string) => page.locator(what).evaluate((one) => one.closest('[data-comes-below]') === null)

  test('it opens in the middle, and the button at its foot is not seen before the warning above it', () => open(async (page) => {
    const before = await box(page)
    expect(Math.abs(before.top - before.free)).toBeLessThanOrEqual(1)
    expect([await isSeen(page, 'h2'), await isSeen(page, '#about'), await isSeen(page, '#note'), await isSeen(page, '#approve')]).toEqual([true, true, false, false])
    const about = await topOf(page, '#about')
    await answer(page, 140)
    expect([await isSeen(page, '#note'), await isSeen(page, '#approve')]).toEqual([true, true])
    expect(await topOf(page, '#about')).toBe(about)
    expect((await box(page)).top).toBe(before.top)
  }))

  test('what comes at once finds its place in the middle', () => open(async (page) => {
    await page.evaluate(() => (window as unknown as DialogPlacePage).openAgain())
    await answer(page, 140)
    const now = await box(page)
    expect(Math.abs(now.top - now.free)).toBeLessThanOrEqual(1)
  }, false))

  test('nothing to warn of: the button is there, and nothing has moved', () => open(async (page) => {
    const about = await topOf(page, '#about')
    await answer(page, null)
    expect(await isSeen(page, '#approve')).toBe(true)
    expect(await topOf(page, '#about')).toBe(about)
  }))

  test('one that is as high from the start as it will be has its button there at once, and only its fields wait', () => open(async (page) => {
    await page.evaluate(() => (window as unknown as DialogPlacePage).openAgain(true))
    await settle(page)
    expect([await isSeen(page, '#note'), await isSeen(page, '#approve')]).toEqual([false, true])
    await answer(page, 140)
    expect(await isSeen(page, '#note')).toBe(true)
  }))

  test('a key shows all of it at once', () => open(async (page) => {
    await page.keyboard.press('Shift')
    expect([await isSeen(page, '#note'), await isSeen(page, '#approve')]).toEqual([true, true])
  }))

  test('a choice that shows more fields stays under the pointer', () => open(async (page) => {
    await answer(page, null)
    const choice = await topOf(page, '#more')
    for (const _ of [1, 2, 3]) {
      await page.locator('#more').click()
      await settle(page)
      expect(await topOf(page, '#more')).toBe(choice)
    }
  }))

  test('without room below it goes up by what is missing, and stands in the middle again in another window', () => open(async (page) => {
    await answer(page, 560)
    const high = await box(page)
    expect(high.free).toBe(24)
    await page.setViewportSize({ width: 1200, height: 1_100 })
    await settle(page)
    const middle = await box(page)
    expect(Math.abs(middle.top - middle.free)).toBeLessThanOrEqual(1)
  }))
})
