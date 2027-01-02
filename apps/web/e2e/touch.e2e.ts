/**
 * WEB-12 (#482) step 11: touch on a phone, in the `mobile-chromium` and `mobile-webkit` projects only (the config). On a
 * running workspace at 390 px the shared app is compact, and a chat row of the chat list (`?route=allSessions`, then
 * "Back to list") opens its menu (a drawer) on a long press: pointer events with `pointerType: 'touch'`, held, as a
 * finger does, on a row that is on screen (checked with `elementFromPoint`).
 *
 * - A long press opens the menu within 2 s, and every target in it is at least 24 × 24 px (WCAG 2.2 target size).
 * - A tap on each action of the menu does something: the drawer closes, moves to its sub-list, or opens what the
 *   action opens. Archive takes the chat out of the list; Delete asks first and then deletes it.
 */
import type { Locator, Page } from '@playwright/test'
import { expect, test } from './support/fixtures.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from './support/runners.ts'
import { en } from './support/session-checks.ts'
import { createReadyWorkspace, deleteWorkspaces } from './support/workspace.ts'

/** The chat row's own button (EntityRow's main button holds the long-press handlers). */
const chatRow = (page: Page, sessionId: string) => page.locator(`[data-session-id="${sessionId}"] button.entity-row-btn`).first()
const drawer = (page: Page) => page.locator('[role="dialog"][data-vaul-drawer]').filter({ visible: true }).last()

/** Whether a finger on the row's left part would touch the row itself (not a panel over it, not off screen). */
const onScreen = (row: Locator) => row.evaluate((el) => {
  const box = el.getBoundingClientRect()
  const hit = document.elementFromPoint(box.x + 24, box.y + box.height / 2)
  return !!hit && el.contains(hit)
}).catch(() => false)

/**
 * The chat list on screen. A compact app opens on a chat (the list's first) with the list beside it, off screen:
 * "Back to list" brings it in, as a person would tap it.
 */
async function showList(page: Page, row: Locator): Promise<void> {
  await expect(row).toBeAttached({ timeout: 60_000 })
  if (!(await onScreen(row))) {
    const back = page.getByRole('button', { name: en('common.backToList') })
    if (await back.isVisible()) await back.tap()
  }
  await expect.poll(() => onScreen(row), { message: 'the chat row on screen' }).toBe(true)
}

/**
 * A long press: `pointerdown` with `pointerType: 'touch'` on the row's left part, held, then `pointerup` once the menu
 * shows. Resolves with the time from the press to the menu.
 */
async function longPress(page: Page, row: Locator): Promise<number> {
  await showList(page, row)
  const box = (await row.boundingBox())!
  const at = { clientX: box.x + 24, clientY: box.y + box.height / 2 }
  const init = { pointerType: 'touch', isPrimary: true, pointerId: 7, button: 0, buttons: 1, bubbles: true, cancelable: true, ...at }
  const pressed = Date.now()
  await row.dispatchEvent('pointerdown', init)
  await expect(drawer(page)).toBeVisible({ timeout: 2_000 })
  const took = Date.now() - pressed
  await row.dispatchEvent('pointerup', { ...init, buttons: 0 })
  return took
}

/** The drawer's targets smaller than 24 × 24 px (`name w×h`). */
function smallTargets(menu: Locator): Promise<string[]> {
  return menu.evaluate((root) => {
    const targets = root.querySelectorAll<HTMLElement>('button, a[href], [role="button"], [role="menuitem"], input, [tabindex]:not([tabindex="-1"])')
    return [...targets]
      .filter(el => el.getClientRects().length > 0)
      .map(el => ({ el, box: el.getBoundingClientRect() }))
      .filter(({ box }) => box.width < 24 || box.height < 24)
      .map(({ el, box }) => `${(el.getAttribute('aria-label') || el.textContent || el.tagName).trim().slice(0, 40)} ${Math.round(box.width)}×${Math.round(box.height)}`)
  })
}

/** The labels of the drawer's actions (its rows), in order. */
const actionsOf = (menu: Locator) => menu.locator('button').filter({ hasNotText: /^$/ }).evaluateAll(buttons =>
  buttons.filter(b => !b.getAttribute('aria-label')).map(b => (b.textContent ?? '').trim()).filter(Boolean))

/** Closes whatever an action opened (a dialog, a sub-list, the editor), back to the page. */
async function closeDialogs(page: Page): Promise<void> {
  for (let i = 0; i < 3 && await page.getByRole('dialog').filter({ visible: true }).count(); i++) await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog').filter({ visible: true })).toHaveCount(0)
  // "VS Code in the browser" (`cloud.web_editor`) lies over the whole phone until its cross is tapped
  const editor = page.locator('[data-editor-panel]').filter({ visible: true })
  if (!(await editor.count())) return
  await editor.getByRole('button', { name: en('cloud.webEditor.close'), exact: true }).tap()
  await expect(editor).toHaveCount(0)
}

test.describe('touch on a phone', () => {
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)

  test.afterEach(async ({ page, org }) => {
    await page.goto('about:blank')
    await deleteWorkspaces(org)
  })

  test('a long press on a chat row opens its menu within 2 s, with targets of 24 × 24 px or more; a tap on each action works', async ({ page, context, org, fakeGithub, scriptedModel, consoleGuard }) => {
    test.setTimeout(600_000)
    // "Copy path" writes to the clipboard, which a page may be refused without a gesture the browser counts
    consoleGuard.allow(/clipboard/i)
    const model = await scriptedModel(() => ({ content: 'OK.' }), { reply: 'OK.' })
    const { workspace } = await createReadyWorkspace(page, org, { fakeGithub, model })
    const sessions = await page.evaluate(async () => {
      const api = (globalThis as unknown as { electronAPI: { getWindowWorkspace(): Promise<string | null>; createSession(ws: string, options?: { name?: string }): Promise<{ id: string }> } }).electronAPI
      const ws = (await api.getWindowWorkspace())!
      const kept = await api.createSession(ws, { name: 'Touch: actions' })
      const deleted = await api.createSession(ws, { name: 'Touch: delete' })
      return { kept: kept.id, deleted: deleted.id }
    })
    const list = `/o/${org.slug}/agents/w/${workspace.id}?route=allSessions`
    await page.goto(list)
    const row = chatRow(page, sessions.kept)

    const took = await longPress(page, row)
    console.log(`[web-12] ${test.info().project.name}: the long press opened the menu ${took} ms after the press`)
    expect(await smallTargets(drawer(page)), 'targets under 24 × 24 px').toEqual([])
    const actions = await actionsOf(drawer(page))
    expect(actions.length).toBeGreaterThan(3)
    await closeDialogs(page)

    // Each action but the ones that take the chat away, then Archive, then Delete on the other chat
    const archive = en('sessionMenu.archive')
    const remove = en('common.delete')
    for (const action of actions.filter(a => a !== archive && a !== remove)) {
      await longPress(page, row)
      const menu = drawer(page)
      const header = await menu.locator('h2').first().textContent()
      const pages = context.pages().length
      await menu.getByRole('button', { name: action, exact: true }).tap()
      // Something happened: the drawer went, its header changed (a sub-list), or a tab opened. Read in one look: a drawer that
      // went between "is it there" and "what is its header" would be waited for
      await expect.poll(async () => (await menu.locator('h2').allTextContents())[0] !== header || context.pages().length > pages, { message: `a tap on "${action}"`, timeout: 5_000 }).toBe(true)
      for (const extra of context.pages().slice(pages)) await extra.close()
      await closeDialogs(page)
      // An action that opened the chat (a panel) leaves the list off screen: back to it
      if (!(await onScreen(row)) && !(await page.getByRole('button', { name: en('common.backToList') }).isVisible())) await page.goto(list)
    }

    await longPress(page, row)
    await drawer(page).getByRole('button', { name: archive, exact: true }).tap()
    await expect(row).toHaveCount(0, { timeout: 10_000 })

    const other = chatRow(page, sessions.deleted)
    await longPress(page, other)
    await drawer(page).getByRole('button', { name: remove, exact: true }).tap()
    const confirm = page.getByRole('alertdialog').or(page.getByRole('dialog')).filter({ visible: true }).last()
    await confirm.getByRole('button', { name: remove, exact: true }).tap()
    await expect(other).toHaveCount(0, { timeout: 10_000 })
  })
})
