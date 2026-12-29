/**
 * UIK-4: a list of rows of one line, in Chromium on a busy machine: one Tab stop and the arrow keys, choosing with Shift and letting go,
 * the menu by keyboard and by the right button, a server that is slow or refuses, a row that somebody else takes away while its menu is
 * open, and 2,000 rows of which only those in view are drawn.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { browserPage } from '../../shell/__tests__/fixtures/browser-page'
import type { RowListPage } from './fixtures/row-list-entry'

const fixture = await browserPage(join(import.meta.dir, 'fixtures/row-list-entry.tsx'))
/** The sizes of the app's style sheet that the list needs. */
const STYLES = `[data-row-list] ul { list-style: none; margin: 0; padding: 0 } .relative { position: relative } .absolute { position: absolute } .inset-x-0 { left: 0; right: 0 } .top-0 { top: 0 }
  .group\\/row { display: flex; height: 32px; overflow: hidden } .sr-only { position: absolute; width: 1px; height: 1px; overflow: hidden }`

describe.skipIf(fixture.isMissing)('a list of rows of one line', () => {
  beforeAll(fixture.start, 120_000)
  afterAll(fixture.stop, 30_000)

  const state = (page: Page) => page.evaluate(() => ({ calls: (window as unknown as RowListPage).calls, opened: (window as unknown as RowListPage).opened }))
  /** "r3 name", or the id of what else has the focus. */
  const focused = (page: Page) => page.evaluate(() => {
    const it = document.activeElement as HTMLElement | null
    return it?.dataset.rowStop ? `${it.closest<HTMLElement>('[data-row]')?.dataset.row} ${it.dataset.rowStop}` : (it?.dataset.rowAction ?? it?.id ?? '')
  })
  const focusIs = async (page: Page, wanted: string) => {
    for (let n = 0; n < 50 && (await focused(page)) !== wanted; n++) await page.waitForTimeout(50)
    expect(await focused(page)).toBe(wanted)
  }
  const chosen = async (page: Page, wanted: string) => {
    await page.waitForFunction((all) => document.querySelector('[data-chosen]')?.getAttribute('data-chosen') === all, wanted, { timeout: 5_000 }).catch(() => undefined)
    expect(await page.locator('[data-chosen]').getAttribute('data-chosen')).toBe(wanted)
  }
  const open = (work: (page: Page) => Promise<void>, rows = 6) => fixture.open(async (page) => {
    if (rows !== 6) {
      await page.evaluate((n) => { location.hash = `#${n}` }, rows)
      await page.reload()
    }
    await page.addStyleTag({ content: STYLES })
    await page.locator('[data-row="r1"]').waitFor()
    await work(page)
  })
  const entry = (page: Page, action: string) => page.locator(`[role="menuitem"][data-row-action="${action}"]`)
  /** An open menu that listens to the keys: on a machine this busy it does so a moment after it is drawn. */
  const menuIsOpen = async (page: Page) => {
    await entry(page, 'rename').waitFor()
    await page.waitForTimeout(300)
  }

  test('Tab enters it once and leaves it; the arrow keys go through rows and to the menu; Enter opens', async () => {
    await open(async (page) => {
      await page.locator('#before').focus()
      await page.keyboard.press('Tab')
      await focusIs(page, 'r1 name')
      await page.keyboard.press('ArrowDown')
      await page.keyboard.press('ArrowDown')
      await focusIs(page, 'r3 name')
      await page.keyboard.press('Enter')
      expect((await state(page)).opened).toEqual(['r3'])
      await page.keyboard.press('ArrowRight')
      await focusIs(page, 'r3 menu')
      // the column is kept, and both ends stop
      await page.keyboard.press('End')
      await focusIs(page, 'r6 menu')
      await page.keyboard.press('ArrowDown')
      await focusIs(page, 'r6 menu')
      await page.keyboard.press('ArrowLeft')
      await page.keyboard.press('Home')
      await focusIs(page, 'r1 name')
      await page.keyboard.press('ArrowDown')
      await page.keyboard.press('Tab')
      await focusIs(page, 'after')
      // it comes back to where it was
      await page.keyboard.press('Shift+Tab')
      await focusIs(page, 'r2 name')
    })
  }, 60_000)

  test('Space chooses, with Shift all between, by mouse too; it is said, and Escape lets go', async () => {
    await open(async (page) => {
      await page.locator('[data-row="r2"] [data-row-stop="name"]').focus()
      await page.keyboard.press('Space')
      await chosen(page, 'r2')
      expect(await page.locator('[data-rows-said]').textContent()).toBe('1 chosen')
      await page.keyboard.press('ArrowDown')
      await page.keyboard.press('ArrowDown')
      await page.keyboard.press('Shift+Space')
      await chosen(page, 'r2 r3 r4')
      expect(await page.locator('[data-rows-said]').textContent()).toBe('3 chosen')
      await page.keyboard.press('Escape')
      await chosen(page, '')
      expect(await page.locator('[data-rows-said]').textContent()).toBe('Nothing is chosen')
      await page.locator('[data-row="r5"] [data-row-choose]').click()
      await page.locator('[data-row="r3"] [data-row-choose]').click({ modifiers: ['Shift'] })
      await chosen(page, 'r3 r4 r5')
      // the box chooses, it does not open; Escape in an open menu closes only the menu
      expect((await state(page)).opened).toEqual([])
      await page.locator('[data-row="r4"] [data-row-menu]').focus()
      await page.keyboard.press('Enter')
      await menuIsOpen(page)
      await page.keyboard.press('Escape')
      await entry(page, 'rename').waitFor({ state: 'detached' })
      await chosen(page, 'r3 r4 r5')
      await focusIs(page, 'r4 menu')
    })
  }, 60_000)

  test('the right button opens the same menu where it was pressed, the key for menus at the button', async () => {
    await open(async (page) => {
      const row = (await page.locator('[data-row="r2"]').boundingBox())!
      await page.mouse.click(row.x + 200, row.y + 10, { button: 'right' })
      await menuIsOpen(page)
      expect(await page.locator('[role="menuitem"]').allTextContents()).toEqual(['Rename', 'Try it', 'Count'])
      const menu = (await page.locator('[data-row-actions="r2"]').boundingBox())!
      expect(Math.abs(menu.x - (row.x + 200))).toBeLessThan(6)
      expect(Math.abs(menu.y - (row.y + 10))).toBeLessThan(6)
      await page.keyboard.press('Escape')
      await focusIs(page, 'r2 menu')
      await page.keyboard.press('ArrowLeft')
      await page.keyboard.press('Shift+F10')
      await entry(page, 'at-once').click()
      expect((await state(page)).calls).toEqual(['at once r2'])
      await focusIs(page, 'r2 menu')
    })
  }, 60_000)

  test('a slow answer: the row waits, a second press does nothing; a refusal is said in the row, until the next try', async () => {
    await open(async (page) => {
      const button = page.locator('[data-row="r2"] [data-row-menu]')
      const act = async (action: string) => {
        await button.click()
        await entry(page, action).click()
      }
      await act('rename')
      await page.locator('[data-row="r2"] [aria-busy="true"]').waitFor()
      expect(await button.getAttribute('aria-label')).toBe('Working on “Row 2”…')
      await button.click({ force: true })
      await button.press('Enter')
      expect(await page.locator('[role="menu"]').count()).toBe(0)
      await page.getByText('New name of r2').waitFor()
      expect((await state(page)).calls).toEqual(['rename r2'])
      expect(await page.locator('[aria-busy="true"]').count()).toBe(0)

      await act('refuse')
      const says = page.locator('[data-row="r2"] [role="alert"]')
      await says.waitFor()
      expect(await says.textContent()).toBe('Something went wrong. Try again.')
      expect(await page.locator('[data-row="r2"] [data-row-stop="name"]').textContent()).toBe('New name of r2')
      await act('at-once')
      await says.waitFor({ state: 'detached' })
    })
  }, 60_000)

  test('somebody takes the row away while its menu is open: the menu closes, and the focus is on the row that took its place', async () => {
    await open(async (page) => {
      const take = (id: string) => page.evaluate((gone) => (window as unknown as RowListPage).remove(gone), id)
      await page.locator('[data-row="r3"] [data-row-menu]').click()
      await menuIsOpen(page)
      await take('r3')
      await page.locator('[role="menu"]').waitFor({ state: 'detached' })
      await focusIs(page, 'r4 name')
      // the last one, then all of them
      await page.keyboard.press('End')
      await take('r6')
      await focusIs(page, 'r5 name')
      // the focus is not taken from somebody who works elsewhere
      await page.locator('#after').focus()
      await take('r5')
      await page.locator('[data-row="r5"]').waitFor({ state: 'detached' })
      await page.waitForTimeout(300)
      await focusIs(page, 'after')
      for (const id of ['r1', 'r2', 'r4']) await take(id)
      await page.waitForFunction(() => document.querySelectorAll('[data-row]').length === 0)
    })
  }, 60_000)

  test('a row that is deleted after a question in a dialog: the row that took its place has the focus at once', async () => {
    await open(async (page) => {
      await page.goto(`${page.url()}?asks`)
      await page.addStyleTag({ content: STYLES })
      await page.locator('[data-row="r1"]').waitFor()
      const remove = async (id: string, how: 'button' | 'right button') => {
        if (how === 'button') await page.locator(`[data-row="${id}"] [data-row-menu]`).click()
        else await page.locator(`[data-row="${id}"]`).click({ button: 'right' })
        await entry(page, 'delete').click()
        await page.locator('dialog').waitFor()
        // where the focus is in the moment the row goes
        const next = page.evaluate((gone) => new Promise<string>((resolve) => new MutationObserver(() => {
          if (document.querySelector(`[data-row="${gone}"]`)) return
          setTimeout(() => resolve((document.activeElement as HTMLElement).closest<HTMLElement>('[data-row]')?.dataset.row ?? document.activeElement!.tagName), 50)
        }).observe(document.body, { childList: true, subtree: true })), id)
        await page.locator('dialog').getByRole('button', { name: 'Delete' }).click()
        return next
      }
      expect(await remove('r2', 'button')).toBe('r3')
      expect(await remove('r6', 'right button')).toBe('r5')
      // whoever says no is back at the menu of the row
      await page.locator('[data-row="r4"] [data-row-menu]').click()
      await entry(page, 'delete').click()
      await page.locator('dialog').getByRole('button', { name: 'Cancel' }).click()
      await focusIs(page, 'r4 menu')
      expect((await state(page)).calls).toEqual(['delete r2', 'delete r6'])
    })
  }, 60_000)

  test('of 2,000 rows it draws those in view; the end, a place far down and the way back all have their rows', async () => {
    await open(async (page) => {
      const drawn = () => page.locator('[data-row]').count()
      expect(await drawn()).toBeLessThan(40)
      const last = async (id: string) => {
        await focusIs(page, `${id} name`)
        const [box, view] = [(await page.locator(`[data-row="${id}"]`).boundingBox())!, (await page.locator('#main').boundingBox())!]
        expect(box.y).toBeGreaterThanOrEqual(view.y - 1)
        expect(box.y + box.height).toBeLessThanOrEqual(view.y + view.height + 1)
      }
      await page.locator('#before').focus()
      await page.keyboard.press('Tab')
      await page.keyboard.press('End')
      await last('r2000')
      await page.keyboard.press('PageUp')
      await last('r1990')
      await page.keyboard.press('Home')
      await last('r1')
      // the row with the Tab stop stays, so that Tab still finds the list from far away
      await page.locator('#main').evaluate((main) => { main.scrollTop = 30_000 })
      await page.waitForFunction(() => document.querySelectorAll('[data-row]').length > 10 && [...document.querySelectorAll<HTMLElement>('[data-row]')].some((row) => Number(row.dataset.row!.slice(1)) > 930))
      expect(await page.locator('[data-row="r1"]').count()).toBe(1)
      expect(await page.locator('[data-row="r1"]').getAttribute('aria-setsize')).toBe('2000')
      expect(await drawn()).toBeLessThan(50)
      expect(await page.evaluate(() => {
        const main = document.getElementById('main')!.getBoundingClientRect()
        return [20, 100, 200, 300, 380].map((y) => document.elementFromPoint(40, main.top + y)?.closest('[data-row]') !== null)
      })).toEqual([true, true, true, true, true])
    }, 2_000)
  }, 60_000)

  test('2,000 rows stand in the page in under 300 ms, with fewer than 6,000 elements', async () => {
    await open(async (page) => {
      const measured = await page.evaluate(() => [1, 2, 3].map(() => (window as unknown as RowListPage).measure(2_000)))
      console.log(`2,000 rows: ${measured.map(({ ms }) => Math.round(ms)).join(', ')} ms, ${measured[0]!.elements} elements`)
      expect(Math.min(...measured.map(({ ms }) => ms))).toBeLessThan(300)
      expect(measured[0]!.elements).toBeLessThan(6_000)
      expect(measured[0]!.elements).toBeGreaterThan(200)
    })
  }, 60_000)
})
