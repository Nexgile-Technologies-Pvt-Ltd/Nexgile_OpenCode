/**
 * The actions above a document, as a person reaches them. A locator alone does not find one, and `toHaveCount(0)` holds for everybody:
 * a test that asks who has an action asks here.
 *
 * - On the new screens (PGE-2, `DocumentPageBar.tsx`) two stand in the bar, and all others behind its three dots. The agent is a tab of the
 *   panel, which counts as the action `agent.chat`.
 * - On the screens of before (`DocumentActions.tsx`) they stand in menus such as Insert, Agent and Review on the page of a spec, and on
 *   other documents each one is a button.
 *
 * - `documentActions(page)`: the ids of all of them, in the order of the page. It leaves the menus closed.
 * - `documentAction(page, id)`: this one, on the page: its menu is open.
 * - `runDocumentAction(page, id)`: presses it. `focusDocumentAction` goes to it with the keyboard alone, for a test that then presses Enter.
 * - `expectDocumentAction(page, id, text?)`: a person finds it, with this text. It leaves the menus closed.
 * - `expectNoDocumentAction(page, id)`: the document is open, and none of its menus has it.
 * - `expectFocusAt(page, id)`: the focus is where a person would press it again: on its button, or on the one that opens its menu.
 * - `runSelectionAction(page, id)`: the same at selected text, where some stand behind More. `selectionActions(page)`: the ids of all.
 * - `chooseMode(page, mode)`: Editing, Suggesting or Viewing. `modesOffered(page)`: which of them a person may choose.
 * - `approvedNotice(page)`: what says that the document is approved and cannot be edited.
 */
import type { Locator, Page } from '@playwright/test'
import { closeMenu } from '../../support/menu.ts'
import { expect } from './specs-fixtures.ts'

type Mode = 'editing' | 'suggesting' | 'viewing'

const toolbar = (page: Page) => page.locator('[data-document-toolbar], .frame-page-bar')
const menus = (page: Page) => toolbar(page).locator('button[aria-haspopup="menu"], [data-page-bar-menu]')
/** The open menu. With a search over its entries it is a box with a menu in it. */
const entries = (page: Page) => page.locator('[data-page-bar-entries]').or(page.locator('[role="menu"]:not([data-page-bar-entries] [role="menu"], [data-page-bar-entries])').filter({ has: page.locator('[data-document-action]') }))
const idsIn = (place: Locator) => place.locator('[data-document-action]').evaluateAll((all) => all.map((e) => e.getAttribute('data-document-action')!))
const agentTab = (page: Page) => page.locator('[data-frame-tab="agent"], [data-frame-open="agent"]')
/** Whether this is a page of the new screens. The document is open. */
const isNewPage = async (page: Page) => (await page.locator('[data-document-frame]').count()) > 0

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
  await closeMenu(entries(page))
}

export async function documentActions(page: Page): Promise<string[]> {
  const ids = await idsIn(toolbar(page))
  await lookInto(page, async (open) => {
    ids.push(...(await idsIn(open)))
    return false
  })
  if ((await isNewPage(page)) && (await agentTab(page).count()) > 0) ids.push('agent.chat')
  return ids
}

export async function documentAction(page: Page, id: string): Promise<Locator> {
  if (id === 'agent.chat') {
    await expect(toolbar(page)).toBeVisible({ timeout: 30_000 })
    if (await isNewPage(page)) return agentTab(page)
  }
  const action = page.locator(`:is([data-document-toolbar], .frame-page-bar, [data-page-bar-entries], [role="menu"]) [data-document-action="${id}"]`)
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
      if ((await idsIn(open)).indexOf(id) < 0) return false
      const all = open.locator('[role^="menuitem"]')
      const at = await all.evaluateAll((every, wanted) => every.findIndex((one) => one.getAttribute('data-document-action') === wanted), id)
      for (let i = 0; i <= at; i++) {
        if (i > 0) await page.keyboard.press('ArrowDown')
        // a menu that the keyboard has opened begins at its first entry
        await expect(all.nth(i)).toBeFocused()
      }
      return true
    },
    (menu) => menu.press('Enter'),
  )
}

export async function expectDocumentAction(page: Page, id: string, text?: string): Promise<void> {
  const action = await documentAction(page, id)
  await expect(action).toBeVisible()
  if (text !== undefined && !(id === 'agent.chat' && (await isNewPage(page)))) await expect(action).toHaveText(text)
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
  if (await isNewPage(page)) return await expectDocumentAction(page, id)
  const name = await focused.innerText()
  await documentAction(page, id)
  await expect(menus(page).and(page.locator('[aria-expanded="true"]'))).toHaveText(name)
  await closeDocumentMenu(page)
}

const selectionBar = (page: Page) => page.locator('[data-selection-menu]')
const moreAtSelection = (page: Page) => page.getByRole('menu').filter({ has: page.locator('[data-document-action]') })

export async function selectionActions(page: Page): Promise<string[]> {
  await expect(selectionBar(page)).toBeVisible()
  const ids = await idsIn(selectionBar(page))
  const more = selectionBar(page).locator('[data-selection-more]')
  if ((await more.count()) > 0) {
    await more.click()
    await expect(moreAtSelection(page)).toBeVisible()
    ids.push(...(await idsIn(moreAtSelection(page))))
    await closeMenu(moreAtSelection(page))
  }
  return ids
}

export async function runSelectionAction(page: Page, id: string): Promise<void> {
  const button = selectionBar(page).locator(`[data-document-action="${id}"]`)
  const more = selectionBar(page).locator('[data-selection-more]')
  await expect(selectionBar(page)).toBeVisible()
  if ((await button.count()) === 0 && (await more.count()) > 0) {
    await more.click()
    return await moreAtSelection(page).locator(`[data-document-action="${id}"]`).click()
  }
  await button.click()
}

/** Entries of the menu on the new screens, radio buttons of before. */
export async function chooseMode(page: Page, mode: Mode): Promise<void> {
  await expect(toolbar(page).first()).toBeVisible({ timeout: 30_000 })
  if (await isNewPage(page)) await lookInto(page, async () => true)
  await page.locator(`[data-mode="${mode}"]`).click()
}

/** The modes that a person may choose now, in their order. */
export async function modesOffered(page: Page): Promise<string[]> {
  const isNew = await isNewPage(page)
  if (isNew) await lookInto(page, async () => true)
  const modes = await page.locator('[data-mode]:not([aria-disabled="true"])').evaluateAll((all) => all.map((one) => one.getAttribute('data-mode')!))
  if (isNew) await closeDocumentMenu(page)
  return modes
}

/** What says that the document is approved and cannot be edited: a card in the panel on the new screens, a banner before. */
export const approvedNotice = (page: Page): Locator => page.locator('[data-approved-banner], [data-document-alert="locked"] [data-alert-card] p + p')
