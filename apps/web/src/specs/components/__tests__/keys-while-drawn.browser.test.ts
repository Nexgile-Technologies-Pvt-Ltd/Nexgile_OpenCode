/** Trees in Chromium: a key that comes while the tree is being drawn again moves the focus, so that Enter opens the row that looks chosen. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { browserPage } from '../../../shell/__tests__/fixtures/browser-page'
import type { KeysWhileDrawnPage, TreeName } from './fixtures/keys-while-drawn-entry'

const fixture = await browserPage(join(import.meta.dir, 'fixtures/keys-while-drawn-entry.tsx'))

describe.skipIf(fixture.isMissing)('a key while a tree is drawn again', () => {
  beforeAll(fixture.start, 120_000)
  afterAll(fixture.stop, 30_000)

  const show = async (page: Page, tree: TreeName, count: number) => {
    await page.waitForFunction(() => 'show' in window)
    await page.evaluate(([name, n]) => (window as unknown as KeysWhileDrawnPage).show(name, n), [tree, count] as const)
  }
  const again = (page: Page, key: string) => page.evaluate((pressed) => (window as unknown as KeysWhileDrawnPage).again(pressed), key)
  const STOP = 'li[tabindex="0"], tr[tabindex="0"]'
  const isAt = async (page: Page, name: string) => {
    await page.locator(STOP).filter({ hasText: new RegExp(`${name}(?!\\d)`) }).waitFor({ timeout: 5_000 })
    // the row with the Tab stop is the one with the focus
    await page.waitForFunction((stop) => document.activeElement?.matches(stop), STOP, { timeout: 5_000 }).catch(() => undefined)
    expect(await page.evaluate(() => document.activeElement?.textContent)).toMatch(new RegExp(`${name}(?!\\d)`))
    expect(await page.locator(STOP).count()).toBe(1)
  }

  for (const [tree, count, what] of [['features', 1_000, 'a thousand features'], ['features', 12, 'twelve features'], ['contents', 12, 'the parts of the contents'], ['folders', 12, 'the folders of Knowledge']] as const) {
    test(`${what}: the focus goes along, not only the Tab stop`, async () => {
      await fixture.open(async (page) => {
        await show(page, tree, count)
        const first = tree === 'folders' ? 'All files' : 'Row 1'
        await page.locator(STOP).focus()
        await isAt(page, first)
        await page.keyboard.press('End')
        await isAt(page, `Row ${count}`)
        await again(page, 'Home')
        await isAt(page, first)
        await again(page, 'ArrowDown')
        await isAt(page, tree === 'folders' ? 'Row 1' : 'Row 2')
        await page.keyboard.press('End')
        await isAt(page, `Row ${count}`)
      })
    }, 60_000)
  }
})
