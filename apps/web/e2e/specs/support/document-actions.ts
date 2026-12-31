/**
 * The actions above a document, as a person reaches them. A locator alone does not find one, and `toHaveCount(0)` holds for everybody:
 * a test that asks who has an action asks here.
 *
 * - On the page of a document (PGE-2, `DocumentPageBar.tsx`) two stand in the bar, and all others behind its three dots. The agent is a
 *   tab of the panel, which counts as the action `agent.chat`.
 * - A document without the frame, shared alone or a note of the organisation (`DocumentActions.tsx`), has a button for each one, or a menu.
 *
 * - `documentActions(page)`: the ids of all of them, in the order of the page. It leaves the menus closed.
 * - `documentAction(page, id)`: this one, on the page: its menu is open.
 * - `runDocumentAction(page, id)`: presses it. `focusDocumentAction` goes to it with the keyboard alone, for a test that then presses Enter.
 * - `expectDocumentAction(page, id, text?)`: a person finds it, with this text. It leaves the menus closed.
 * - `expectNoDocumentAction(page, id)`: the document is open, and none of its menus has it.
 * - `expectFocusAt(page, id)`: the focus is where a person would press it again: on its button, or on the one that opens its menu.
 * - `runSelectionAction(page, id)`: the same at selected text, where some stand behind More. `selectionActions(page)`: the ids of all.
 * - `pressStep(page, phase, action)`, `stepAction`, `focusStep`, `stepsOffered(page, phase)`: Approve, Send back and the others of a phase.
 * - `inDocumentMenu(page, selector)`: what is no registered action, such as the plus for an API contract. `isInDocumentMenu`: whether it is there.
 * - `chooseMode(page, mode)`: Editing, Suggesting or Viewing. `modesOffered(page)`: which of them a person may choose.
 * - `approvedNotice(page)`: what says that the document is approved and cannot be edited; `ownApproval(page)`: the same for who approved it.
 */
import type { Locator, Page } from '@playwright/test'
import { closeMenu } from '../../support/menu.ts'
import { hasFrame } from './side-panel.ts'
import { expect } from './specs-fixtures.ts'

type Mode = 'editing' | 'suggesting' | 'viewing'

/** The bar keeps a button that has no room any more, to measure it: nobody sees it, and its action is behind the three dots. */
const SHOWN = ':not([data-out])'
const toolbar = (page: Page) => page.locator('[data-document-toolbar], .frame-page-bar')
const menus = (page: Page) => toolbar(page).locator('button[aria-haspopup="menu"], [data-page-bar-menu]')
/** The open menu. With a search over its entries it is a box with a menu in it. */
const entries = (page: Page) => page.locator('[data-page-bar-entries]').or(page.locator('[role="menu"]:not([data-page-bar-entries] [role="menu"], [data-page-bar-entries])').filter({ has: page.locator('[data-document-action]') }))
const idsIn = (place: Locator) => place.locator(`[data-document-action]${SHOWN}`).evaluateAll((all) => all.map((e) => e.getAttribute('data-document-action')!))
const agentTabs = (page: Page) => page.locator('[data-frame-tab="agent"], [data-frame-open="agent"]')
/** The one of them that is in use: the tab, or the button at the edge while the panel is folded. Behind a panel that lies over the text the edge is inert. */
const agentTab = (page: Page) => page.locator('[data-frame-tab="agent"], [data-frame-open="agent"]:not([inert] *)').filter({ visible: true })
/** On a phone one button of the bar stands for the four tabs. */
const phoneTabs = (page: Page) => page.locator('.frame-bar [data-frame-open]').filter({ visible: true })

/** Opens one menu after the other and looks into it, until `look` answers true. Then this menu stays open. */
async function lookInto(page: Page, look: (entries: Locator, menu: Locator) => Promise<boolean>, open = (menu: Locator) => menu.click()): Promise<boolean> {
  await closeDocumentMenu(page)
  // the bar comes a moment after the frame, and its three dots with the document: before that no menu is found, and none is opened
  if (await hasFrame(page)) await expect(menus(page).first()).toBeVisible({ timeout: 30_000 })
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
  if ((await hasFrame(page)) && (await agentTabs(page).count()) > 0) ids.push('agent.chat')
  return ids
}

export async function documentAction(page: Page, id: string): Promise<Locator> {
  if (id === 'agent.chat') {
    await expect(toolbar(page)).toBeVisible({ timeout: 30_000 })
    if (await hasFrame(page)) {
      await expect(agentTab(page).or(phoneTabs(page)).first()).toBeVisible({ timeout: 30_000 })
      return (await agentTab(page).count()) > 0 ? agentTab(page) : phoneTabs(page)
    }
  }
  // a button that found no room in the bar stays there, hidden, and stands in the menu
  const action = page.locator(`:is([data-document-toolbar], .frame-page-bar, [data-page-bar-entries], [role="menu"]) [data-document-action="${id}"]`).filter({ visible: true })
  // some register a moment after the document is there
  await expect(async () => {
    const isThere = (await action.count()) > 0 || (await lookInto(page, async () => (await action.count()) > 0))
    expect(isThere, `the document has the action ${id}`).toBe(true)
  }).toPass({ timeout: 15_000 })
  return action
}

export async function runDocumentAction(page: Page, id: string): Promise<void> {
  // the bar folds an action into its menu once somebody else comes or the page is longer: it is looked for again then
  await expect(async () => await (await documentAction(page, id)).click({ timeout: 5_000 })).toPass({ timeout: 40_000 })
  if (id !== 'agent.chat' || !(await hasFrame(page))) return
  // on a phone the one button opens the tab that was used last
  const tab = page.locator('[data-frame-tab="agent"]')
  await expect(tab).toBeVisible()
  if ((await tab.getAttribute('aria-selected')) !== 'true') await tab.click()
}

export async function focusDocumentAction(page: Page, id: string): Promise<void> {
  await expectDocumentAction(page, id)
  const button = toolbar(page).locator(`[data-document-action="${id}"]${SHOWN}`)
  if ((await button.count()) > 0) return await button.focus()
  await focusEntry(page, `[data-document-action="${id}"]`)
}

/** To an entry of a menu with the keyboard alone. */
async function focusEntry(page: Page, selector: string): Promise<void> {
  await lookInto(
    page,
    async (open) => {
      const all = open.locator('[role^="menuitem"]')
      const at = await all.evaluateAll((every, wanted) => every.findIndex((one) => one.matches(wanted)), selector)
      if (at < 0) return false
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
  if (text !== undefined && !(id === 'agent.chat' && (await hasFrame(page)))) await expect(action).toHaveText(text)
  await closeDocumentMenu(page)
}

export async function expectNoDocumentAction(page: Page, id: string): Promise<void> {
  await expect(page.locator('[data-editor-ready="true"]')).toBeVisible({ timeout: 30_000 })
  expect(await documentActions(page)).not.toContain(id)
}

export async function expectFocusAt(page: Page, id: string): Promise<void> {
  const button = toolbar(page).locator(`[data-document-action="${id}"]${SHOWN}`)
  if ((await button.count()) > 0) return await expect(button).toBeFocused()
  const focused = menus(page).and(page.locator(':focus'))
  await expect(focused).toHaveCount(1)
  if (await hasFrame(page)) return await expectDocumentAction(page, id)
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

/** What is no registered action, such as the way to Build or the plus for an API contract: an entry of the menu, which is open then. */
export async function inDocumentMenu(page: Page, selector: string): Promise<Locator> {
  await expect(page.locator('[data-document-frame]')).toBeVisible({ timeout: 30_000 })
  await lookInto(page, async () => true)
  return entries(page).locator(selector)
}

const stepSelector = (phase: string, action: string) => `[data-step-action="${action}"][data-step-phase="${phase}"]`

/** Presses what a person may do with a phase, such as `approve`. */
export async function pressStep(page: Page, phase: string, action: string): Promise<void> {
  await (await stepAction(page, phase, action)).click()
}

/** That entry. Its menu is open. */
export async function stepAction(page: Page, phase: string, action: string): Promise<Locator> {
  await expect.poll(() => stepsOffered(page, phase), { timeout: 15_000 }).toContain(action)
  return await inDocumentMenu(page, stepSelector(phase, action))
}

/** With the keyboard: it has the focus, and Enter presses it. */
export async function focusStep(page: Page, phase: string, action: string): Promise<void> {
  await expect.poll(() => stepsOffered(page, phase), { timeout: 15_000 }).toContain(action)
  await focusEntry(page, stepSelector(phase, action))
}

/** Whether a person finds it there. It leaves the menu closed. */
export async function isInDocumentMenu(page: Page, selector: string): Promise<boolean> {
  const isThere = (await (await inDocumentMenu(page, selector)).count()) > 0
  await closeDocumentMenu(page)
  return isThere
}

/** `inDocumentMenu` with the keyboard. */
export const focusInDocumentMenu = focusEntry

/** What a person may do with a phase now. It leaves the menu closed. */
export async function stepsOffered(page: Page, phase: string): Promise<string[]> {
  await expect(page.locator('[data-document-frame]')).toBeVisible({ timeout: 30_000 })
  await lookInto(page, async () => true)
  const steps = await entries(page).locator(`[data-step-phase="${phase}"]`).evaluateAll((all) => all.map((one) => one.getAttribute('data-step-action')!))
  await closeDocumentMenu(page)
  return steps
}

export async function chooseMode(page: Page, mode: Mode): Promise<void> {
  await expect(toolbar(page).first()).toBeVisible({ timeout: 30_000 })
  await lookInto(page, async () => true)
  await page.locator(`[data-mode="${mode}"]`).click()
}

/** The modes that a person may choose now, in their order. */
export async function modesOffered(page: Page): Promise<string[]> {
  await lookInto(page, async () => true)
  const modes = await page.locator('[data-mode]:not([aria-disabled="true"])').evaluateAll((all) => all.map((one) => one.getAttribute('data-mode')!))
  await closeDocumentMenu(page)
  return modes
}

/** What says that the document is approved and cannot be edited: a card in the panel. */
export const approvedNotice = (page: Page): Locator => page.locator('[data-document-alert="locked"] [data-alert-card] p + p')
/** The same for whoever approved it: only the bar says it, and no card tells them what they did themselves (QAL-1). */
export const ownApproval = (page: Page): Locator => page.locator('.frame-page-bar [data-bar-part="state"]').filter({ hasText: /approved/i })
