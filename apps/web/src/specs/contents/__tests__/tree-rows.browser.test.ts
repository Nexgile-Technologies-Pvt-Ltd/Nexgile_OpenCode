/** The rows of a tree, in Chromium: the focus goes where a key sends it, also while the tree is being read again. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { browserPage } from '../../../shell/__tests__/fixtures/browser-page'
import type { TreeRowsPage } from './fixtures/tree-rows-entry'

const fixture = await browserPage(join(import.meta.dir, 'fixtures/tree-rows-entry.tsx'))

describe.skipIf(fixture.isMissing)('the focus in a tree', () => {
  beforeAll(fixture.start, 120_000)
  afterAll(fixture.stop, 30_000)

  const draw = (page: Page, names: string[], key?: string) => page.evaluate(([all, pressed]) => (window as unknown as TreeRowsPage).draw(all, pressed), [names, key] as const)
  const focused = (page: Page, name: string) => page.locator(`[title="${name}"][tabindex="0"]:focus`).waitFor({ timeout: 5_000 })

  test('a key that comes right after the tree was drawn again moves the focus, not only the Tab stop', async () => {
    await fixture.open(async (page) => {
      await page.locator('[title="Ann"]').focus()
      await page.keyboard.press('End')
      await focused(page, 'Di')
      await draw(page, ['Ann', 'Bo', 'Bea', 'Cy', 'Di'], 'ArrowUp')
      await page.locator('[title="Cy"][tabindex="0"]').waitFor()
      await focused(page, 'Cy')
      await page.keyboard.press('ArrowUp')
      await focused(page, 'Bea')
      expect(await page.locator('[role="treeitem"][tabindex="0"]').count()).toBe(1)
    })
  }, 60_000)
})
