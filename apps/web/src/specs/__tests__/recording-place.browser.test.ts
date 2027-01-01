/**
 * A source leads to a minute of a recording before the browser knows anything of the file: it stands there, and plays from there. Safari forgets a place
 * that it is told that early, so the browser of the fixture does too.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { browserPage } from '../../shell/__tests__/fixtures/browser-page'
import type { RecordingPlacePage } from './fixtures/recording-place-entry'

const fixture = await browserPage(join(import.meta.dir, 'fixtures/recording-place-entry.tsx'))

describe.skipIf(fixture.isMissing)('the place of a recording', () => {
  beforeAll(fixture.start, 120_000)
  afterAll(fixture.stop, 30_000)
  const time = (page: Page) => page.locator('[data-player-time]').innerText()
  /** Tells the player where to stand at the first moment it is there, before the beginning of the file is read. */
  const early = (page: Page, second: number) => page.evaluate(async (at) => {
    const { player } = window as unknown as RecordingPlacePage
    const audio = document.querySelector('audio')!
    audio.load()
    const before = audio.readyState
    player.goTo(at)
    await new Promise((resolve) => audio.addEventListener('loadeddata', resolve, { once: true }))
    return before
  }, second)

  test('told early, it stands at its minute and plays from there', async () => {
    await fixture.open(async (page) => {
      await page.locator('[data-player-button]').waitFor()
      expect(await early(page, 92)).toBe(0)
      await page.waitForFunction(() => document.querySelector('audio')!.currentTime === 92)
      await page.waitForTimeout(400)
      expect(await time(page)).toBe('1:32 of 2:00')
      await page.locator('[data-player-button]').click()
      await page.waitForFunction(() => document.querySelector('audio')!.currentTime > 92.2)
      expect(await time(page)).toBe('1:32 of 2:00')
    })
  }, 60_000)

  test('told early twice, the last place counts; told later, it goes there at once', async () => {
    await fixture.open(async (page) => {
      await page.locator('[data-player-button]').waitFor()
      await page.evaluate(() => {
        const { player } = window as unknown as RecordingPlacePage
        document.querySelector('audio')!.load()
        player.goTo(92)
        player.goTo(15)
      })
      await page.waitForFunction(() => document.querySelector('audio')!.currentTime === 15)
      await page.waitForTimeout(400)
      expect(await time(page)).toBe('0:15 of 2:00')
      await page.evaluate(() => (window as unknown as RecordingPlacePage).player.goTo(61))
      await page.waitForFunction(() => document.querySelector('audio')!.currentTime === 61)
      await page.waitForTimeout(400)
      expect(await time(page)).toBe('1:01 of 2:00')
    })
  }, 60_000)
})
