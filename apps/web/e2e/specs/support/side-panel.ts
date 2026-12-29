/**
 * The panel beside a document's text: a test names what it wants to see by the id of the panel that is registered for it
 * (`registerSpecSidePanel`).
 *
 * - Beside a document in its frame (PGE-3) there are the four tabs Agent, Comments, Connections and History, and each panel is a
 *   section in one of them (`side-panel-places.ts`). A document without the frame, which is shared alone or is a note of the
 *   organisation, has a tab for each panel: `openPanel`, `expectPanelOpen`, `expectNoPanel` and `panelsOffered` know both.
 * - `openPanel(page, 'sources')` opens the tab, goes to the section and unfolds it. In a narrow window it opens the panel over the
 *   text first. `{ byKey: true }` does it with the keyboard.
 * - `showTab(page, 'history')` is for what the page itself has in a tab (the steps of an approval, the signatures, the place in the
 *   repository, the details). It does nothing without the frame.
 * - `commentsBeside(page)`: after a page was opened, as `openSpec` does.
 * - `panelsOffered(page)`: the ids of all panels that this person has. `SIDE_PANEL`: the panel itself.
 * - `closeAgent(page)`: closes the agent where it stands: its drawer, or the panel with the four tabs.
 * - `leaveAgent(page)`: away from the chat: the panel with the four tabs shows Comments again (closed where it lies over the text).
 * - `inPanel(page, 'history', look)`: the same for a narrow window: `look` sees it, and then the panel is closed again.
 */
import type { Page } from '@playwright/test'
import { expect } from '../../support/fixtures.ts'
import { placeOfPanel, type SideTab } from '../../../src/specs/editor/side-panel-places.ts'

/** The panel itself, in the frame and without it. */
export const SIDE_PANEL = '[data-side-panel], .frame-panel'

interface How {
  /** With Tab and Enter instead of the mouse. */
  byKey?: boolean
}

/** Whether the document stands in the frame with the tree and the four tabs. It is open. */
export const hasFrame = async (page: Page): Promise<boolean> => (await page.locator('[data-document-frame]').count()) > 0

/** The same, once the page shows one of the two panels. */
async function hasFourTabs(page: Page): Promise<boolean> {
  await expect(page.locator('[data-document-frame], [data-side-panel-tab]').first()).toBeAttached({ timeout: 30_000 })
  return await hasFrame(page)
}

export async function showTab(page: Page, tab: SideTab, { byKey = false }: How = {}): Promise<void> {
  if (!(await hasFrame(page))) return
  const button = page.locator(`[data-frame-tab="${tab}"]`)
  // the window may just have another width: one of the three is there in a moment
  const way = page.locator(`[data-frame-tab="${tab}"], [data-frame-edge]:not([inert]) [data-frame-open="${tab}"], .frame-bar [data-frame-open]`).filter({ visible: true }).first()
  await expect(way).toBeVisible({ timeout: 30_000 })
  if (!(await button.isVisible())) await way.click()
  if (byKey) {
    const open = page.locator('[data-frame-tab][aria-selected="true"]')
    await open.focus()
    for (let presses = 0; presses < 4 && (await button.getAttribute('aria-selected')) !== 'true'; presses++) await page.keyboard.press('ArrowRight')
  } else if ((await button.getAttribute('aria-selected')) !== 'true') {
    await button.click()
  }
  await expect(button).toHaveAttribute('aria-selected', 'true')
}

/** Beside the text: the comments, where the agent stands until somebody chooses otherwise. Nothing without the frame, nor where the panel would lie over the text. */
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
  // what the agent did last is a line, until somebody opens it
  const last = page.locator('[data-agent-job-last]')
  if (id === 'agent') {
    await expect(section.or(last)).toBeVisible()
    if (await last.isVisible()) await (byKey ? last.press('Enter') : last.click())
  }
  // Comments stands there for a moment before the agent opens by itself beside a page that was just opened: then the tab is pressed
  if (tab !== 'agent' && !byKey) {
    await expect(async () => {
      await showTab(page, tab)
      await expect(section).toBeVisible({ timeout: 2_000 })
    }).toPass({ timeout: 20_000 })
  }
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
  // the agent's job has no fold: it is there or it is not
  if (!isTab) await expect(page.locator(id === 'agent' ? '[data-side-section="agent"]' : `[data-side-panel-body="${id}"]`)).toBeVisible()
}

/** The document has no such panel for this person: no tab of its own, and no section where it would be. */
export async function expectNoPanel(page: Page, id: string): Promise<void> {
  if (!(await hasFourTabs(page))) return expect(page.locator(`[data-side-panel-tab="${id}"]`)).toHaveCount(0)
  await showTab(page, placeOfPanel(id).tab)
  await expect(page.locator(`[data-side-section="${id}"]`)).toHaveCount(0)
}

/** The ids of all panels that this person has, on whichever tab they stand. The tab that was open is open again. */
export async function panelsOffered(page: Page): Promise<string[]> {
  if (!(await hasFourTabs(page))) return page.locator('[data-side-panel-tab]').evaluateAll((all) => all.map((one) => one.getAttribute('data-side-panel-tab')!))
  const open = (await page.locator('[data-frame-tab][aria-selected="true"]').getAttribute('data-frame-tab')) as SideTab
  const tabs = await page.locator('[data-frame-tab]').evaluateAll((all) => all.map((one) => one.getAttribute('data-frame-tab') as SideTab))
  // what a tab holds is drawn when it opens
  for (const tab of tabs) await showTab(page, tab)
  await showTab(page, open)
  return page.locator('[data-side-section]').evaluateAll((all) => all.map((one) => one.getAttribute('data-side-section')!))
}

export async function leaveAgent(page: Page): Promise<void> {
  const isOver = await page.locator('.frame-bar [data-frame-open]').isVisible()
  await showTab(page, 'comments')
  if (isOver) await page.locator('[data-frame-close-panel]').click()
}

export const closeAgent = (page: Page): Promise<void> => page.locator('[data-agent-drawer-close], [data-frame-close-panel]').filter({ visible: true }).first().click()

export async function inPanel(page: Page, tab: SideTab, look: () => Promise<void>): Promise<void> {
  const isOver = await page.locator('.frame-bar [data-frame-open]').isVisible()
  await showTab(page, tab)
  await look()
  if (isOver) await page.locator('[data-frame-close-panel]').click()
}
