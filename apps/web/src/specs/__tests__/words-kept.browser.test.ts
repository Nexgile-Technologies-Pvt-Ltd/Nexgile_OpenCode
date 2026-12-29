/**
 * What a person is typing is never replaced under their hands, in Chromium on a busy machine: not by a colleague who
 * changes the same title, not by the agent that describes the same picture, and not by the answer to the search for the
 * words typed so far.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { browserPage } from '../../shell/__tests__/fixtures/browser-page'
import type { WordsKeptPage } from './fixtures/words-kept-entry'

const fixture = await browserPage(join(import.meta.dir, 'fixtures/words-kept-entry.tsx'))

describe.skipIf(fixture.isMissing)('the words that somebody is typing', () => {
  beforeAll(fixture.start, 120_000)
  afterAll(fixture.stop, 30_000)
  const has = (page: Page, selector: string, value: string) => page.waitForFunction(([field, wanted]) => document.querySelector<HTMLInputElement>(field!)?.value === wanted, [selector, value], { timeout: 5_000 })
  const saves = (page: Page) => page.evaluate(() => (window as unknown as WordsKeptPage).saves)
  const colleague = (page: Page, title: string | null) => page.evaluate((words) => (window as unknown as WordsKeptPage).colleague(words), title)
  const drawn = (page: Page) => page.waitForTimeout(300)

  test('a title stays when a colleague changes it meanwhile, and is sent with the version that it was begun from', async () => {
    await fixture.open(async (page) => {
      const title = page.locator('[data-title]')
      await title.fill('Sign in with a')
      await colleague(page, null)
      await drawn(page)
      // another field was changed: that is no conflict for the title
      await title.press('Enter')
      await has(page, '[data-title]', 'Sign in with a')
      expect(await saves(page)).toEqual([['Sign in with a', 2]])
      await drawn(page)

      await title.fill('Sign in with a  passkey')
      await colleague(page, 'Sign in by mail')
      await drawn(page)
      expect(await title.inputValue()).toBe('Sign in with a  passkey')
      await title.press('Enter')
      expect((await saves(page)).at(-1)).toEqual(['Sign in with a  passkey', 3])
      // refused; Escape shows what is stored now
      await drawn(page)
      await title.press('Escape')
      await has(page, '[data-title]', 'Sign in by mail')
      expect(await saves(page)).toHaveLength(2)
    })
  }, 60_000)

  test('a title that nobody is writing follows; one that was typed back to what it was does not undo the colleague', async () => {
    await fixture.open(async (page) => {
      const title = page.locator('[data-title]')
      await title.waitFor()
      await colleague(page, 'Sign in by mail')
      await has(page, '[data-title]', 'Sign in by mail')

      await title.press('End')
      await title.pressSequentially('!')
      await colleague(page, 'Sign in by letter')
      await drawn(page)
      await title.press('Backspace')
      expect(await title.inputValue()).toBe('Sign in by mail')
      await title.press('Tab')
      await has(page, '[data-title]', 'Sign in by letter')
      expect(await saves(page)).toEqual([])

      // what the platform stored a little differently is what the field shows, and a colleague's next change too
      await title.fill('Sign   in')
      await title.press('Enter')
      await has(page, '[data-title]', 'Sign in')
      await colleague(page, 'Sign out')
      await has(page, '[data-title]', 'Sign out')
      expect(await saves(page)).toHaveLength(1)
    })
  }, 60_000)

  test('the letters typed in the moment of the answer stay', async () => {
    await fixture.open(async (page) => {
      const title = page.locator('[data-title]')
      await title.fill('Sign  in with a key')
      // typed as soon as the field can be written in again, before the page did anything else
      await title.evaluate((field) => {
        new MutationObserver(() => {
          if (field.matches(':disabled')) return
          Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, 'More words')
          field.dispatchEvent(new Event('input', { bubbles: true }))
        }).observe(field, { attributeFilter: ['disabled'] })
      })
      await title.press('Enter')
      await has(page, '[data-title]', 'More words')
      await drawn(page)
      expect(await title.inputValue()).toBe('More words')
      await title.press('Escape')
      await has(page, '[data-title]', 'Sign in with a key')
    })
  }, 60_000)

  test('the words about a picture stay when the agent proposes others; what is saved or removed is what the field shows', async () => {
    await fixture.open(async (page) => {
      const words = page.locator('textarea[data-knowledge-picture-text]')
      await page.locator('[data-knowledge-picture-write]').press('Enter')
      await words.fill('Three  steps')
      await page.evaluate(() => (window as unknown as WordsKeptPage).agent('A picture of a process'))
      await page.locator('[data-knowledge-picture-state="proposed"]').waitFor()
      await drawn(page)
      expect(await words.inputValue()).toBe('Three  steps')
      await page.locator('[data-knowledge-picture-confirm]').click()
      await page.locator('[data-knowledge-picture-state="person"]').waitFor()
      await has(page, 'textarea[data-knowledge-picture-text]', 'Three steps')
      await page.locator('[data-knowledge-picture-confirm]').waitFor({ state: 'detached' })

      await words.fill('Three steps and one')
      // words that a person confirmed are asked for first; Cancel keeps them, also those that were not sent yet
      await page.locator('[data-knowledge-picture-remove]').click()
      await page.getByRole('button', { name: 'Cancel' }).click()
      expect(await words.inputValue()).toBe('Three steps and one')
      await page.locator('[data-knowledge-picture-remove]').click()
      await page.locator('[data-knowledge-picture-remove-confirm]').click()
      await page.locator('[data-knowledge-picture-write]').waitFor()

      // nothing written: the agent's words are shown
      await page.evaluate(() => (window as unknown as WordsKeptPage).agent('A picture of a process'))
      await has(page, 'textarea[data-knowledge-picture-text]', 'A picture of a process')
    })
  }, 60_000)

  test('a search box keeps the space and the letters typed while it searches; Back brings its words', async () => {
    await fixture.open(async (page) => {
      const search = page.locator('[data-search]')
      await search.pressSequentially('order ')
      await page.locator('[data-asked="order"]').waitFor()
      await drawn(page)
      expect(await search.inputValue()).toBe('order ')
      await search.pressSequentially('rule')
      await page.waitForFunction(() => (window as unknown as WordsKeptPage).searches.length === 2)
      // the page has not drawn the search yet
      await search.pressSequentially('s')
      await page.locator('[data-asked="order rules"]').waitFor()
      expect(await search.inputValue()).toBe('order rules')
      expect(await page.evaluate(() => (window as unknown as WordsKeptPage).searches)).toEqual(['order', 'order rule', 'order rules'])

      await page.evaluate(() => (window as unknown as WordsKeptPage).back('order'))
      await has(page, '[data-search]', 'order')
      await drawn(page)
      expect(await page.evaluate(() => (window as unknown as WordsKeptPage).searches)).toHaveLength(3)
    })
  }, 60_000)
})
