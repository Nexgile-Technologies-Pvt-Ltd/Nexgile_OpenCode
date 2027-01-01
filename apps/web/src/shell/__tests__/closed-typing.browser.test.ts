/** In Chromium: the words of a form that closes without its person are given back, and none of a form that they closed themselves (`closed-typing.ts`, WLK-6). */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import type { Page } from '@playwright/test'
import { join } from 'node:path'
import { SETTLED_MS } from '../closed-typing'
import { browserPage } from './fixtures/browser-page'

const fixture = await browserPage(join(import.meta.dir, 'fixtures/closed-typing-entry.tsx'))
const WORDS = 'We decided this in May already.'
const GONE = { page: '/o/acme/specs/SHOP/differences?sheet=difference:4', fields: [{ dialog: '', label: 'Reason of first', text: WORDS }] }

const atForms = (work: (page: Page) => Promise<void>) => fixture.open(async (page) => {
  await page.locator('#first-text').waitFor()
  await work(page)
})
async function type(page: Page, field: string, words = WORDS): Promise<void> {
  await page.locator(field).click()
  await page.keyboard.type(words)
}
/** What somebody else did: the form goes. */
const from = (page: Page, what: 'close' | 'tell', name: string) => page.evaluate(([what, name]) => (window as unknown as Record<string, (name: string) => void>)[what!]!(name!), [what, name])
/** What was given back, once the page had the time to settle. */
async function given(page: Page): Promise<unknown> {
  await page.evaluate((ms) => new Promise((done) => setTimeout(done, ms)), SETTLED_MS + 200)
  return page.evaluate(() => (window as unknown as { gone: unknown[] }).gone)
}

describe.skipIf(fixture.isMissing)('a form that closes', () => {
  beforeAll(() => fixture.start(), 60_000)
  afterAll(() => fixture.stop(), 30_000)

  test('while somebody types in it: its words are given back once, with their field and their page', async () => {
    await atForms(async (page) => {
      await type(page, '#first-text')
      await from(page, 'close', 'first')
      expect(await given(page)).toEqual([GONE])
      await type(page, '#second-text', 'Something else')
      expect(await given(page)).toEqual([GONE])
    })
  }, 60_000)

  test('because it was sent, or with Escape: nothing, also not when its person types in another form right after', async () => {
    await atForms(async (page) => {
      await type(page, '#first-text')
      await page.locator('#first-send').click()
      await type(page, '#second-text')
      await page.locator('#first').waitFor({ state: 'detached' })
      expect(await given(page)).toEqual([])
      await page.keyboard.press('Escape')
      expect(await given(page)).toEqual([])
    })
  }, 60_000)

  test('because the server refused what was sent, since somebody was faster: its words are given back', async () => {
    await atForms(async (page) => {
      await type(page, '#first-text')
      await page.locator('#first-late').click()
      await page.locator('#first').waitFor({ state: 'detached' })
      expect(await given(page)).toEqual([GONE])
    })
  }, 60_000)

  test('a few letters, a key, and words that the page shows itself are not given back', async () => {
    await atForms(async (page) => {
      await type(page, '#first-text', 'Yes')
      await type(page, '#first-key', 'not-a-real-key-0123456789')
      await from(page, 'close', 'first')
      expect(await given(page)).toEqual([])
      await type(page, '#second-text')
      await from(page, 'tell', 'second')
      expect(await page.locator('#told').textContent()).toBe(WORDS)
      expect(await given(page)).toEqual([])
    })
  }, 60_000)

  test('into a card that says itself what was not sent: nothing is said twice', async () => {
    await atForms(async (page) => {
      await type(page, '#first-text')
      await page.evaluate((words) => {
        const card = document.createElement('p')
        card.setAttribute('data-typed-words', '')
        card.textContent = words
        document.body.append(card)
      }, WORDS)
      await from(page, 'close', 'first')
      expect(await given(page)).toEqual([])
    })
  }, 60_000)

  test('and is drawn again with the same words: nothing was lost', async () => {
    await atForms(async (page) => {
      await type(page, '#first-text')
      await page.evaluate((words) => {
        const now = document.createElement('textarea')
        now.value = words
        document.body.append(now)
      }, WORDS)
      await from(page, 'close', 'first')
      expect(await given(page)).toEqual([])
    })
  }, 60_000)
})
