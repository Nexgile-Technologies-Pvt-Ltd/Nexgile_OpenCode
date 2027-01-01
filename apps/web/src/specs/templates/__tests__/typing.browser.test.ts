/**
 * Nobody loses a letter that they type on the page of a template, in Chromium. On a busy machine React draws the text of a moment ago when
 * somebody has typed on already: that text is their own, older one, and no text from outside.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { browserPage } from '../../../shell/__tests__/fixtures/browser-page'

const fixture = await browserPage(join(import.meta.dir, 'fixtures/typing-entry.tsx'))
const PAGE = '[data-template-page]'

describe.skipIf(fixture.isMissing)('the page of a template', () => {
  beforeAll(fixture.start, 120_000)
  afterAll(fixture.stop, 30_000)
  /** Types behind the last word of the page, one letter every `delay` ms. */
  const type = async (page: Page, words: string, delay: number) => {
    await page.locator(`${PAGE} p`).last().click()
    await page.keyboard.press('End')
    await page.keyboard.type(words, { delay })
  }
  const isStored = (page: Page, text: string) =>
    page.waitForFunction((wanted) => document.querySelector('[data-text]')?.textContent === wanted, text, { timeout: 5_000 })

  test('keeps every letter, however late the text comes back', async () => {
    await fixture.open(async (page) => {
      const words = ' Nor this, which somebody types as quickly as they can.'
      await type(page, words, 15)
      await isStored(page, `# {{title}}\n\nMine.${words}\n`)
      expect(await page.locator(`${PAGE} p`).last().textContent()).toBe(`Mine.${words}`)
    })
  }, 60_000)

  test('shows a text from outside, also the one that stood there before somebody typed', async () => {
    await fixture.open(async (page) => {
      const last = page.locator(`${PAGE} p`).last()
      const shows = (words: string) => page.waitForFunction(([selector, wanted]) => [...document.querySelectorAll(`${selector} p`)].at(-1)?.textContent === wanted, [PAGE, words] as const, { timeout: 5_000 })
      await type(page, ' Not saved.', 15)
      await isStored(page, '# {{title}}\n\nMine. Not saved.\n')
      await page.locator('[data-discard]').click()
      await shows('Mine.')
      await page.locator('[data-theirs]').click()
      await shows('Theirs.')
      // and typing goes on in it
      await type(page, ' And mine.', 15)
      await isStored(page, '# {{title}}\n\nTheirs. And mine.\n')
      expect(await last.textContent()).toBe('Theirs. And mine.')
    })
  }, 60_000)
})
