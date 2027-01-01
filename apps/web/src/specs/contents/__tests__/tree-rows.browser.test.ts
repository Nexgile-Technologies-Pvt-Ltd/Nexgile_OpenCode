/** The rows of a tree, in Chromium: the focus goes where a key sends it, also while the tree is being read again, and no row moves away from under the pointer. */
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
  test('a pointer over the rows moves none of them, however long the names are, and the menu of a row leaves its sign where it was', async () => {
    await fixture.open(async (page) => {
      await page.locator('[title="Ann"]').waitFor()
      await page.addStyleTag({ path: join(import.meta.dir, '../../editor/document-frame.css') })
      await page.locator('#root').evaluate((root) => { root.style.width = '200px' })
      // one letter more in each: some are one line, some two, and some would need a second only beside a menu
      const names = Array.from({ length: 24 }, (_, n) => 'n'.repeat(n + 6) + (n % 2 ? '!' : ''))
      await page.evaluate((all) => (window as unknown as TreeRowsPage).drawWithMenus(all), names)
      const rows = page.locator('[role="treeitem"]')
      await rows.nth(names.length - 1).locator('button').waitFor({ state: 'attached' })
      const places = () => page.locator('[role="treeitem"], .tree-sign').evaluateAll((all) => all.map((one) => { const { left, top, height } = one.getBoundingClientRect(); return [left, top, height] }))
      const before = await places()
      // the names are of both kinds
      expect(new Set(before.map(([, , height]) => height)).size).toBeGreaterThan(1)
      for (let n = 0; n < names.length; n++) {
        await rows.nth(n).hover({ position: { x: 30, y: 12 } })
        expect(await places()).toEqual(before)
        const menu = await rows.nth(n).locator('.tree-menu').evaluate((one) => ({ seen: getComputedStyle(one).opacity, end: one.firstElementChild!.getBoundingClientRect().right, sign: one.parentElement!.querySelector('.tree-sign')?.getBoundingClientRect().left }))
        expect(menu.seen).toBe('1')
        if (menu.sign !== undefined) expect(menu.end).toBeLessThanOrEqual(menu.sign)
      }
      await rows.nth(3).hover({ position: { x: 30, y: 12 } })
      await rows.nth(3).locator('button').click()
      await page.getByRole('menuitem', { name: 'Rename' }).waitFor()
    }, { viewport: { width: 600, height: 1_600 } })
  }, 60_000)
  test('no file looks out below the line that says how many are being read', async () => {
    await fixture.open(async (page) => {
      await page.addStyleTag({ path: join(import.meta.dir, '../../editor/document-frame.css') })
      const seen = await page.evaluate(() => {
        const rows = Array.from({ length: 40 }, (_, n) => `<li>File ${n}</li>`).join('')
        document.body.innerHTML = `<div class="frame-tree-body" style="height:300px;width:200px"><div><ul>${rows}</ul><p class="tree-reading">3 files are being read</p></div></div>`
        const column = document.querySelector('.frame-tree-body')!
        const below = () => { const { left, bottom } = column.getBoundingClientRect(); return document.elementFromPoint(left + 40, bottom - 2)?.className }
        const first = below()
        column.scrollTop = column.scrollHeight
        const line = document.querySelector('.tree-reading')!.getBoundingClientRect()
        return { first, gap: Math.round(line.top - document.querySelector('li:last-child')!.getBoundingClientRect().bottom) }
      })
      expect(seen.first).toBe('tree-reading')
      // and at the end it covers no file
      expect(seen.gap).toBeGreaterThanOrEqual(0)
    })
  }, 60_000)
})
