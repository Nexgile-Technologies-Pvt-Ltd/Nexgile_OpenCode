/** In Chromium: the words of a dialog or a side sheet come back only for the thing that they were written about, and a key never (`left-typing.ts`, QAL). */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import type { Page } from '@playwright/test'
import { join } from 'node:path'
import { browserPage } from './fixtures/browser-page'

const fixture = await browserPage(join(import.meta.dir, 'fixtures/left-typing-entry.tsx'))
const WORDS = 'We decided this in May already.'

async function type(page: Page, field: string, words = WORDS): Promise<void> {
  await page.locator(field).click()
  await page.keyboard.type(words)
}
/** What the field holds after the page had the time to look for it three times. */
async function holds(page: Page, field: string): Promise<string> {
  await page.locator(field).waitFor()
  await page.evaluate(() => new Promise((done) => setTimeout(() => done(null), 1000)))
  return page.locator(field).inputValue()
}
const atList = (work: (page: Page) => Promise<void>) => fixture.open(async (page) => {
  await page.locator('#to-list').click()
  await page.locator('#new').waitFor()
  await work(page)
})
async function closed(page: Page): Promise<void> {
  await page.locator('#cancel').waitFor({ state: 'detached' })
}
async function escape(page: Page): Promise<void> {
  await page.keyboard.press('Escape')
  await closed(page)
}

describe.skipIf(fixture.isMissing)('words that were left', () => {
  beforeAll(() => fixture.start(), 60_000)
  afterAll(() => fixture.stop(), 30_000)

  test('Escape: the same row has the reason again, another row of the same list does not, and Cancel lets go of it', async () => {
    await atList(async (page) => {
      await page.locator('#decline-Basket').click()
      await type(page, '#reason')
      await escape(page)
      await page.locator('#decline-Voucher').click()
      expect(await holds(page, '#reason')).toBe('')
      await escape(page)
      await page.locator('#decline-Basket').click()
      expect(await holds(page, '#reason')).toBe(WORDS)
      await page.locator('#cancel').click()
      await closed(page)
      await page.locator('#decline-Basket').click()
      expect(await holds(page, '#reason')).toBe('')
    })
  }, 60_000)

  test('an entry of a menu counts for the row of its menu, also with the keyboard', async () => {
    await atList(async (page) => {
      await page.locator('#entry-Basket').click()
      await type(page, '#reason')
      await escape(page)
      await page.locator('#entry-Voucher').click()
      expect(await holds(page, '#reason')).toBe('')
      await escape(page)
      await page.locator('#entry-Basket').click()
      expect(await holds(page, '#reason')).toBe(WORDS)
      await escape(page)
      await page.locator('#new').focus()
      await page.keyboard.press('Enter')
      expect(await holds(page, '#reason')).toBe('')
    })
  }, 60_000)

  test('a key never comes back, and the reason beside it does', async () => {
    await atList(async (page) => {
      await page.locator('#new').click()
      await type(page, '#reason')
      await type(page, '#key', 'made-up-key-of-several-lines')
      await escape(page)
      await page.locator('#new').click()
      expect(await holds(page, '#reason')).toBe(WORDS)
      expect(await page.locator('#key').inputValue()).toBe('')
    })
  }, 60_000)

  test('after another page: a button with a name of its own has the words again, one of several "Decline" does not', async () => {
    await atList(async (page) => {
      await page.locator('#new').click()
      await type(page, '#reason')
      await page.goBack()
      await page.locator('#new').waitFor({ state: 'detached' })
      await page.goForward()
      await page.locator('#new').click()
      expect(await holds(page, '#reason')).toBe(WORDS)
      await page.locator('#cancel').click()
      await closed(page)
      await page.locator('#decline-Basket').click()
      await type(page, '#reason')
      await page.goBack()
      await page.locator('#new').waitFor({ state: 'detached' })
      await page.goForward()
      for (const row of ['Basket', 'Voucher']) {
        await page.locator(`#decline-${row}`).click()
        expect(await holds(page, '#reason')).toBe('')
        await escape(page)
      }
    })
  }, 60_000)

  test('a side sheet has the words again that were written in it, and the one of another row has none', async () => {
    await atList(async (page) => {
      const open = (sheet: string) => page.evaluate((to) => (window as unknown as { go(path: string): void }).go(to), `/o/acme/specs/list?sheet=${sheet}`)
      await open('point:1')
      await type(page, '#comment')
      await page.locator('#to-other').click()
      await page.locator('#new').waitFor({ state: 'detached' })
      await open('point:2')
      expect(await holds(page, '#comment')).toBe('')
      await open('point:1')
      expect(await holds(page, '#comment')).toBe(WORDS)
    })
  }, 60_000)
})
