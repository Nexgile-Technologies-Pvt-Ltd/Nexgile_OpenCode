/**
 * The actions above a document (`DocumentActions.tsx`), as a person reaches them. On the page of a spec they stand in menus such as Insert,
 * Agent and Review, and an entry is on the page only while its menu is open; on other documents each one is a button. So a locator alone does
 * not find an entry, and `toHaveCount(0)` holds for everybody: a test that asks who has an action asks here.
 *
 * - `documentActions(page)`: the ids of all of them, in the order of the page. It leaves the menus closed.
 * - `documentAction(page, id)`: this one, on the page: its menu is open.
 * - `runDocumentAction(page, id)`: presses it. `focusDocumentAction` goes to it with the keyboard alone, for a test that then presses Enter.
 * - `expectDocumentAction(page, id, text?)`: a person finds it, with this text. It leaves the menus closed.
 * - `expectNoDocumentAction(page, id)`: the document is open, and none of its menus has it.
 * - `expectFocusAt(page, id)`: the focus is where a person would press it again: on its button, or on the one that opens its menu.
 */
import type { Locator, Page } from '@playwright/test'
import { expect } from './specs-fixtures.ts'

const toolbar = (page: Page) => page.locator('[data-document-toolbar]')
const menus = (page: Page) => toolbar(page).locator('button[aria-haspopup="menu"]')
const entries = (page: Page) => page.locator('[role="menu"]').filter({ has: page.locator('[data-document-action]') })
const idsIn = (place: Locator) => place.locator('[data-document-action]').evaluateAll((all) => all.map((e) => e.getAttribute('data-document-action')!))

/** Opens one menu after the other and looks into it, until `look` answers true. Then this menu stays open. */
async function lookInto(page: Page, look: (entries: Locator, menu: Locator) => Promise<boolean>, open = (menu: Locator) => menu.click()): Promise<boolean> {
  await closeDocumentMenu(page)
  for (const menu of await menus(page).all()) {
    await open(menu)
    await expect(entries(page)).toBeVisible()
    if (await look(entries(page), menu)) return true
    await closeDocumentMenu(page)
  }
  return false
}

export async function closeDocumentMenu(page: Page): Promise<void> {
  if ((await entries(page).count()) > 0) await page.keyboard.press('Escape')
  await expect(entries(page)).toHaveCount(0)
}

export async function documentActions(page: Page): Promise<string[]> {
  const ids = await idsIn(toolbar(page))
  await lookInto(page, async (open) => {
    ids.push(...(await idsIn(open)))
    return false
  })
  return ids
}

export async function documentAction(page: Page, id: string): Promise<Locator> {
  const action = page.locator(`:is([data-document-toolbar], [role="menu"]) [data-document-action="${id}"]`)
  // some register a moment after the document is there
  await expect(async () => {
    const isThere = (await action.count()) > 0 || (await lookInto(page, async () => (await action.count()) > 0))
    expect(isThere, `the document has the action ${id}`).toBe(true)
  }).toPass({ timeout: 15_000 })
  return action
}

export async function runDocumentAction(page: Page, id: string): Promise<void> {
  await (await documentAction(page, id)).click()
}

export async function focusDocumentAction(page: Page, id: string): Promise<void> {
  await expectDocumentAction(page, id)
  const button = toolbar(page).locator(`[data-document-action="${id}"]`)
  if ((await button.count()) > 0) return await button.focus()
  await lookInto(
    page,
    async (open) => {
      const at = (await idsIn(open)).indexOf(id)
      for (let i = 0; i <= at; i++) {
        if (i > 0) await page.keyboard.press('ArrowDown')
        // a menu that the keyboard has opened begins at its first entry
        await expect(open.locator('[data-document-action]').nth(i)).toBeFocused()
      }
      return at >= 0
    },
    (menu) => menu.press('Enter'),
  )
}

export async function expectDocumentAction(page: Page, id: string, text?: string): Promise<void> {
  const action = await documentAction(page, id)
  await expect(action).toBeVisible()
  if (text !== undefined) await expect(action).toHaveText(text)
  await closeDocumentMenu(page)
}

export async function expectNoDocumentAction(page: Page, id: string): Promise<void> {
  await expect(page.locator('[data-editor-ready="true"]')).toBeVisible({ timeout: 30_000 })
  expect(await documentActions(page)).not.toContain(id)
}

export async function expectFocusAt(page: Page, id: string): Promise<void> {
  const button = toolbar(page).locator(`[data-document-action="${id}"]`)
  if ((await button.count()) > 0) return await expect(button).toBeFocused()
  const focused = menus(page).and(page.locator(':focus'))
  await expect(focused).toHaveCount(1)
  const name = await focused.innerText()
  await documentAction(page, id)
  await expect(menus(page).and(page.locator('[aria-expanded="true"]'))).toHaveText(name)
  await closeDocumentMenu(page)
}
