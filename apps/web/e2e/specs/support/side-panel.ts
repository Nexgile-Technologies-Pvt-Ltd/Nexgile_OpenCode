/**
 * The panel beside a document's text, on both screens: a test names what it wants to see by the id of the panel that is
 * registered for it (`registerSpecSidePanel`), and holds with `specs.new_screens` off and on.
 *
 * - Before, each panel has a tab of its own. On the new screens (PGE-3) there are the four tabs Agent, Comments, Connections and
 *   History, and each panel is a section in one of them (`side-panel-places.ts`).
 * - `openPanel(page, 'sources')` opens the tab, goes to the section and unfolds it. In a narrow window it opens the panel over the
 *   text first. `{ byKey: true }` does it with the keyboard.
 * - `showTab(page, 'history')` is for what the page itself has in a tab (the steps of an approval, the signatures, the place in the
 *   repository, the details). It does nothing on a page of before, which has all of that beside the text.
 * - `commentsBeside(page)`: after a page was opened, as `openSpec` does.
 * - `inPanel(page, 'history', look)`: the same for a narrow window: `look` sees it, and then the panel is closed again.
 */
import type { Page } from '@playwright/test'
import { expect } from '../../support/fixtures.ts'
import { placeOfPanel, type SideTab } from '../../../src/specs/editor/side-panel-places.ts'

interface How {
  /** With Tab and Enter instead of the mouse. */
  byKey?: boolean
}

/** Whether this is a page of the new screens. The document is open. */
export const isNewPage = async (page: Page): Promise<boolean> => (await page.locator('[data-document-frame]').count()) > 0

/** The same, once the page shows one of the two panels. */
async function hasFourTabs(page: Page): Promise<boolean> {
  await expect(page.locator('[data-document-frame], [data-side-panel-tab]').first()).toBeAttached({ timeout: 30_000 })
  return await isNewPage(page)
}

export async function showTab(page: Page, tab: SideTab, { byKey = false }: How = {}): Promise<void> {
  if (!(await isNewPage(page))) return
  const button = page.locator(`[data-frame-tab="${tab}"]`)
  if (!(await button.isVisible())) {
    const edge = page.locator(`[data-frame-edge] [data-frame-open="${tab}"]`)
    if (await edge.isVisible()) await edge.click()
    else await page.locator('.frame-bar [data-frame-open]').click()
  }
  if (byKey) {
    const open = page.locator('[data-frame-tab][aria-selected="true"]')
    await open.focus()
    for (let presses = 0; presses < 4 && (await button.getAttribute('aria-selected')) !== 'true'; presses++) await page.keyboard.press('ArrowRight')
  } else if ((await button.getAttribute('aria-selected')) !== 'true') {
    await button.click()
  }
  await expect(button).toHaveAttribute('aria-selected', 'true')
}

/** Beside the text: the comments, where the agent stands until somebody chooses otherwise. Nothing on a page of before, nor where the panel would lie over the text. */
export async function commentsBeside(page: Page): Promise<void> {
  if (await page.locator('[data-frame-tab="comments"]').isVisible()) await showTab(page, 'comments')
}

export async function openPanel(page: Page, id: string, { byKey = false }: How = {}): Promise<void> {
  if (!(await hasFourTabs(page))) {
    const tab = page.locator(`[data-side-panel-tab="${id}"]`)
    if (!byKey) return tab.click()
    await tab.focus()
    return page.keyboard.press('Enter')
  }
  const { tab, isTab } = placeOfPanel(id)
  await showTab(page, tab, { byKey })
  if (isTab) return
  const section = page.locator(`[data-side-section="${id}"]`)
  await expect(section).toBeVisible()
  const fold = section.locator('[data-side-section-fold]')
  if ((await fold.count()) > 0 && (await fold.getAttribute('aria-expanded')) === 'false') {
    await fold.focus()
    if (byKey) await page.keyboard.press('Enter')
    else await fold.click()
  }
}

/** The person sees what the panel shows. */
export async function expectPanelOpen(page: Page, id: string): Promise<void> {
  if (!(await hasFourTabs(page))) return expect(page.locator(`[data-side-panel-tab="${id}"]`)).toHaveAttribute('aria-selected', 'true')
  const { tab, isTab } = placeOfPanel(id)
  await expect(page.locator(`[data-frame-tab="${tab}"]`)).toHaveAttribute('aria-selected', 'true')
  if (!isTab) await expect(page.locator(`[data-side-panel-body="${id}"]`)).toBeVisible()
}

/** The document has no such panel for this person: no tab of before, and no section where it would be. */
export async function expectNoPanel(page: Page, id: string): Promise<void> {
  if (!(await hasFourTabs(page))) return expect(page.locator(`[data-side-panel-tab="${id}"]`)).toHaveCount(0)
  await showTab(page, placeOfPanel(id).tab)
  await expect(page.locator(`[data-side-section="${id}"]`)).toHaveCount(0)
}

export async function inPanel(page: Page, tab: SideTab, look: () => Promise<void>): Promise<void> {
  const isOver = await page.locator('.frame-bar [data-frame-open]').isVisible()
  await showTab(page, tab)
  await look()
  if (isOver) await page.locator('[data-frame-close-panel]').click()
}
