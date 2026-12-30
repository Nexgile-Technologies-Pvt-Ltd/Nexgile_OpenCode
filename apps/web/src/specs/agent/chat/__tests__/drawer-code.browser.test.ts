/**
 * The agent's drawer in Chromium on a slow line (SHL-6): its chat is code of its own, which can take seconds or not come at all. The drawer
 * is there at once; what somebody types meanwhile does not go into the text beside it; the question box has the focus when it arrives,
 * unless the person went elsewhere.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { browserPage } from '../../../../shell/__tests__/fixtures/browser-page'

const fixture = await browserPage(join(import.meta.dir, 'fixtures/drawer-code-entry.tsx'))

type Own = Window & { asked(): number; answer(arrives: boolean): void }
const asked = (page: Page) => page.evaluate(() => (window as unknown as Own).asked())
const answer = (page: Page, arrives: boolean) => page.evaluate((is) => (window as unknown as Own).answer(is), arrives)
const focused = (page: Page) => page.evaluate(() => {
  const at = document.activeElement!
  return at.matches('[data-agent-drawer-title]') ? 'title' : at.matches('[data-agent-drawer] textarea') ? 'question' : at.id || at.tagName
})
const drawer = (page: Page) => page.locator('[data-agent-drawer]')
const question = (page: Page) => page.locator('[data-agent-drawer] textarea')

describe.skipIf(fixture.isMissing)('the drawer before its chat is there', () => {
  beforeAll(() => fixture.start(), 60_000)
  afterAll(() => fixture.stop(), 30_000)

  test('it stands at once and says that it loads; the question box takes the focus when it comes', () =>
    fixture.open(async (page) => {
      await page.locator('#text').fill('My text')
      await page.locator('#agent').click()
      await drawer(page).locator('[role="status"]').first().waitFor()
      expect(await focused(page)).toBe('title')
      await page.keyboard.type('What is left?')
      expect(await page.locator('#text').inputValue()).toBe('My text')

      await answer(page, true)
      await question(page).waitFor()
      await page.waitForFunction(() => document.activeElement?.matches('[data-agent-drawer] textarea'))
      await page.keyboard.type('What is left?')
      expect(await question(page).inputValue()).toBe('What is left?')
      expect(await asked(page)).toBe(1)
    }), 30_000)

  test('somebody who went back to the text meanwhile stays there', () =>
    fixture.open(async (page) => {
      await page.locator('#agent').click()
      await drawer(page).locator('[role="status"]').first().waitFor()
      await page.locator('#text').click()
      await page.keyboard.type('One ')
      await answer(page, true)
      await question(page).waitFor()
      await page.keyboard.type('two')
      expect(await focused(page)).toBe('text')
      expect(await page.locator('#text').inputValue()).toBe('One two')
    }), 30_000)

  test('it did not come: the drawer says so, and Try again brings it, with the network back also without a press', () =>
    fixture.open(async (page) => {
      await page.route((url) => url.pathname === '/', (route) => route.abort('internetdisconnected'))
      await page.locator('#agent').click()
      await drawer(page).locator('[role="status"]').first().waitFor()
      await answer(page, false)
      const notice = drawer(page).locator('[data-specs-problem="specs.project.errors.offline"]')
      await notice.waitFor()
      await notice.getByRole('button').click()
      await page.waitForFunction(() => (window as unknown as Own).asked() === 2)
      await answer(page, false)
      await notice.waitFor()
      await page.evaluate(() => window.dispatchEvent(new Event('online')))
      await page.waitForFunction(() => (window as unknown as Own).asked() === 3)
      await answer(page, true)
      await question(page).waitFor()
      expect(await notice.count()).toBe(0)
    }), 30_000)

  test('the site answers meanwhile: it is asked for once more without a word, and then the drawer offers to reload', () =>
    fixture.open(async (page) => {
      await page.locator('#agent').click()
      await answer(page, false)
      await page.waitForFunction(() => (window as unknown as Own).asked() === 2)
      expect(await drawer(page).locator('[role="status"]').count()).toBeGreaterThan(0)
      expect(await drawer(page).locator('[data-specs-problem], [data-part-new-build]').count()).toBe(0)
      await answer(page, false)
      const said = drawer(page).locator('[data-part-new-build]')
      await said.waitFor()
      expect(await said.innerText()).toContain('This part could not be loaded. Check your connection, then reload the page.')
      expect(await said.getByRole('button').innerText()).toBe('Reload')
      expect(await asked(page)).toBe(2)
    }), 30_000)
})
