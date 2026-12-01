/**
 * Movable side bar and panels (issue #84, E13-2, KR-19).
 *
 * The sidebar moves from the left to the right window edge (app menu, Settings → Appearance) and
 * stays resizable there; the choice survives a restart. Content panels move left / right in the
 * panel stack (panel menu, keyboard), and the code editor moves to the other side of the chat.
 */
import type { Locator, Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { startFakeLlmServer, type FakeLlmServer } from './support/fake-llm-server'
import { sendPrompt, setUpFakeModel, startNewSession, transcriptMessage } from './support/chat'
import { closeSettings, openSettingsPage } from './support/settings-dialog'

const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'

type Box = { x: number; y: number; width: number; height: number }

async function box(locator: Locator): Promise<Box> {
  const b = await locator.boundingBox()
  expect(b, 'element has a box').not.toBeNull()
  return b!
}

const right = (b: Box) => b.x + b.width

/** Overlap of two boxes (0 when they don't touch). */
function overlapArea(a: Box, b: Box): number {
  const w = Math.min(right(a), right(b)) - Math.max(a.x, b.x)
  const h = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y)
  return w > 0 && h > 0 ? w * h : 0
}

const sidebar = (window: Page) => window.locator('[data-panel-role="sidebar"]')
const contentPanels = (window: Page) => window.locator('[data-panel-role="content"]')
const editorPane = (window: Page) => window.locator('[data-panel-role="editor"]')

/** Routes of the content panels, left to right on screen. */
async function panelRoutesOnScreen(window: Page): Promise<string[]> {
  return window.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>('[data-panel-role="content"]')]
      .map(el => ({ x: el.getBoundingClientRect().x, route: el.dataset.panelRoute ?? '' }))
      .sort((a, b) => a.x - b.x)
      .map(p => p.route))
}

/** The title-bar row's buttons in the sidebar never sit under the floating window actions. */
async function expectTitleBarClear(window: Page): Promise<void> {
  const actions = window.locator('[data-titlebar-actions]')
  if (!(await actions.isVisible())) return
  const actionsBox = await box(actions)
  const navButtons = window.locator('[data-titlebar-nav] button')
  for (let i = 0; i < await navButtons.count(); i++) {
    expect(overlapArea(await box(navButtons.nth(i)), actionsBox)).toBe(0)
  }
  // Nor do the header buttons of whatever column is at the window's right edge.
  const edgeButtons = window.locator('[data-panel-edge-right] [data-panel-header] button')
  for (let i = 0; i < await edgeButtons.count(); i++) {
    const b = edgeButtons.nth(i)
    if (await b.isVisible()) expect(overlapArea(await box(b), actionsBox)).toBe(0)
  }
}

let llm: FakeLlmServer

test.beforeEach(async () => {
  llm = await startFakeLlmServer({ reply: 'Noted.' })
})

test.afterEach(async () => {
  await llm.close()
})

test('moves the sidebar, panels and the editor, and keeps the layout after a restart', async ({ launch }) => {
  const first = await launch()
  const { window } = first
  await setUpFakeModel(window, llm)
  await startNewSession(window)
  await sendPrompt(window, 'Hello there')
  await expect(transcriptMessage(window, 'Noted.')).toBeVisible({ timeout: 60_000 })

  const viewportWidth = await window.evaluate(() => document.documentElement.clientWidth)

  // Default: the sidebar at the window's left edge, the chat to its right.
  let sidebarBox = await box(sidebar(window))
  let chatBox = await box(contentPanels(window).first())
  expect(sidebarBox.x).toBeLessThanOrEqual(1)
  expect(right(sidebarBox)).toBeLessThanOrEqual(chatBox.x + 1)

  // App menu → View → Move Sidebar Right.
  await window.getByRole('button', { name: 'Nexgile Code menu' }).click()
  await window.getByRole('menuitem', { name: 'View' }).click()
  await window.getByRole('menuitem', { name: 'Move Sidebar Right' }).click()
  await expect(window.locator('[data-shell-desktop][data-sidebar-position="right"]')).toBeVisible()

  // Mirrored: the sidebar is flush with the window's right edge and the chat sits left of it.
  // The side preference commits before the panel's transform animation has settled.
  await expect.poll(async () => right(await box(contentPanels(window).first())) - (await box(sidebar(window))).x).toBeLessThanOrEqual(1)
  await expect.poll(async () => (await box(contentPanels(window).first())).x).toBeLessThanOrEqual(0.5)
  sidebarBox = await box(sidebar(window))
  chatBox = await box(contentPanels(window).first())
  expect(Math.abs(right(sidebarBox) - viewportWidth)).toBeLessThanOrEqual(1)
  expect(right(chatBox)).toBeLessThanOrEqual(sidebarBox.x + 1)
  expect(chatBox.x).toBeLessThanOrEqual(1)
  // The sidebar's title row clears the window actions that now float over it.
  await expect(window.locator('[data-titlebar-nav="right"]')).toBeVisible()
  await expectTitleBarClear(window)
  // The menu now offers the way back.
  await window.getByRole('button', { name: 'Nexgile Code menu' }).click()
  await window.getByRole('menuitem', { name: 'View' }).click()
  await expect(window.getByRole('menuitem', { name: 'Move Sidebar Left' })).toBeVisible()
  // Escape closes the menu and its submenu (pressed again if a press went unanswered, seen once in a full run)
  await expect(async () => {
    await window.keyboard.press('Escape')
    await expect(window.getByRole('menu')).toHaveCount(0, { timeout: 2_000 })
  }).toPass({ timeout: 15_000 })

  // Dragged to its narrowest, the sidebar's title row still fits its buttons beside the window
  // actions (and, on Windows, the caption buttons).
  const seam = await box(window.locator('[data-shell-resize-handle="right"]').first())
  await window.mouse.move(seam.x + seam.width / 2, seam.y + seam.height / 2)
  await window.mouse.down()
  await window.mouse.move(seam.x + 200, seam.y + seam.height / 2, { steps: 4 })
  await window.mouse.move(seam.x + 400, seam.y + seam.height / 2, { steps: 4 })
  await window.mouse.up()
  await expect.poll(async () => (await box(sidebar(window))).width).toBeLessThanOrEqual(sidebarBox.width)
  await expectTitleBarClear(window)
  sidebarBox = await box(sidebar(window))
  chatBox = await box(contentPanels(window).first())

  // Resizing works from the right: dragging the seam left widens the sidebar.
  const widthBefore = sidebarBox.width
  const handle = window.locator('[data-shell-resize-handle="right"]').first()
  const handleBox = await box(handle)
  // The seam sits between the chat and the sidebar
  expect(handleBox.x).toBeGreaterThan(right(chatBox) - 10)
  expect(right(handleBox)).toBeLessThan(sidebarBox.x + 10)
  const startX = handleBox.x + handleBox.width / 2
  const y = handleBox.y + handleBox.height / 2
  await window.mouse.move(startX, y)
  await window.mouse.down()
  await window.mouse.move(startX - 30, y, { steps: 3 })
  await window.mouse.move(startX - 60, y, { steps: 3 })
  await window.mouse.up()
  // (the width follows the pointer: the seam is centred in the gap, so allow its few pixels)
  await expect.poll(async () => (await box(sidebar(window))).width).toBeGreaterThan(widthBefore + 55)
  sidebarBox = await box(sidebar(window))
  expect(sidebarBox.width).toBeLessThan(widthBefore + 65)
  expect(Math.abs(right(sidebarBox) - viewportWidth)).toBeLessThanOrEqual(1)
  const resizedWidth = Math.round(sidebarBox.width)

  // Collapsed on the right, navigation remains in an icon rail and expands on that side.
  await window.keyboard.press(`${MOD}+b`)
  await expect(sidebar(window).locator('[data-sidebar-collapsed]')).toHaveAttribute('data-sidebar-collapsed', 'true')
  await expect(sidebar(window).getByRole('button', { name: 'Search', exact: true })).toBeVisible()
  await expectTitleBarClear(window)
  await sidebar(window).getByRole('button', { name: 'Toggle Sidebar', exact: true }).click()
  await expect(window.locator('[data-titlebar-floating-toggle]')).toHaveCount(0)
  await expect.poll(async () => Math.round(right(await box(sidebar(window))))).toBe(viewportWidth)

  expect(first.pageErrors).toEqual([])
  await first.app.close()

  // After a restart the sidebar is still on the right, at the width it was given.
  const second = await launch()
  const win = second.window
  await expect(win.locator('[data-shell-desktop][data-sidebar-position="right"]')).toBeVisible({ timeout: 60_000 })
  await win.locator('[data-session-id] > button').first().click()
  await expect(transcriptMessage(win, 'Noted.')).toBeVisible()
  await expect.poll(async () => Math.round(right(await box(sidebar(win))))).toBe(viewportWidth)
  sidebarBox = await box(sidebar(win))
  expect(Math.round(sidebarBox.width)).toBe(resizedWidth)
  expect(right(await box(contentPanels(win).first()))).toBeLessThanOrEqual(sidebarBox.x + 1)

  // A second chat in a new panel (Cmd/Ctrl+T) opens beside the first.
  const firstRoute = (await panelRoutesOnScreen(win))[0]
  await win.keyboard.press(`${MOD}+t`)
  await expect(contentPanels(win)).toHaveCount(2)
  const order = await panelRoutesOnScreen(win)
  expect(order[0]).toBe(firstRoute)
  const secondRoute = order[1]
  expect(secondRoute).not.toBe(firstRoute)

  // Panel menu → Move Panel Right swaps them.
  await win.locator(`[data-panel-route="${firstRoute}"] [data-panel-menu]`).first().click()
  await expect(win.getByRole('menuitem', { name: 'Move Panel Left' })).toBeDisabled()
  await win.getByRole('menuitem', { name: 'Move Panel Right' }).click()
  await expect.poll(() => panelRoutesOnScreen(win)).toEqual([secondRoute, firstRoute])
  // …and the keyboard moves the focused (moved) panel back.
  await win.keyboard.press(`${MOD}+Alt+Shift+ArrowLeft`)
  await expect.poll(() => panelRoutesOnScreen(win)).toEqual([firstRoute, secondRoute])
  // The URL, which restores the panels, keeps the order.
  await win.keyboard.press(`${MOD}+Alt+Shift+ArrowRight`)
  await expect.poll(() => panelRoutesOnScreen(win)).toEqual([secondRoute, firstRoute])
  await expect.poll(() => win.evaluate(() => {
    const panels = new URL(document.location.href).searchParams.get('panels') ?? ''
    return panels.split(',').map(p => p.replace(/:[\d.]+$/, ''))
  })).toEqual([secondRoute, firstRoute])
  await win.keyboard.press(`${MOD}+Alt+Shift+ArrowLeft`)
  await expect.poll(() => panelRoutesOnScreen(win)).toEqual([firstRoute, secondRoute])

  // The panel menu also closes a panel. Back to one chat, so the editor fits beside it.
  await win.locator(`[data-panel-route="${secondRoute}"] [data-panel-menu]`).first().click()
  await win.getByRole('menuitem', { name: 'Close Panel' }).click()
  await expect(contentPanels(win)).toHaveCount(1)

  // The code editor opens right of the chat (between it and the sidebar), then moves to its left.
  await win.keyboard.press(`${MOD}+e`)
  await expect(editorPane(win)).toBeVisible()
  let editorBox = await box(editorPane(win))
  let chat = await box(contentPanels(win).first())
  expect(editorBox.x).toBeGreaterThanOrEqual(right(chat) - 1)
  expect(right(editorBox)).toBeLessThanOrEqual((await box(sidebar(win))).x + 1)
  await expectTitleBarClear(win)

  await win.locator('[data-editor-move]').click()
  await expect(editorPane(win)).toHaveAttribute('data-editor-position', 'left')
  editorBox = await box(editorPane(win))
  chat = await box(contentPanels(win).first())
  // Leftmost column now, flush with the window's left edge, the chat after it
  expect(editorBox.x).toBeLessThanOrEqual(1)
  expect(right(editorBox)).toBeLessThanOrEqual(chat.x + 1)
  expect(right(chat)).toBeLessThanOrEqual((await box(sidebar(win))).x + 1)
  // Its resize edge moved to the side facing the chat (its right edge): dragging it left narrows
  // the editor, dragging it back right widens it again (it starts at the most the window allows).
  const resizer = editorPane(win).getByRole('separator', { name: 'Resize editor' })
  const resizerBox = await box(resizer)
  expect(Math.abs(right(resizerBox) - right(editorBox))).toBeLessThanOrEqual(4)
  const editorWidth = editorBox.width
  const dragEditorEdge = async (dx: number) => {
    const b = await box(resizer)
    await win.mouse.move(b.x + b.width / 2, b.y + 200)
    await win.mouse.down()
    await win.mouse.move(b.x + b.width / 2 + dx, b.y + 200, { steps: 4 })
    await win.mouse.up()
  }
  await dragEditorEdge(-80)
  await expect.poll(async () => (await box(editorPane(win))).width).toBeLessThan(editorWidth - 75)
  expect((await box(editorPane(win))).width).toBeGreaterThan(editorWidth - 85)
  await dragEditorEdge(40)
  await expect.poll(async () => (await box(editorPane(win))).width).toBeGreaterThan(editorWidth - 45)
  expect((await box(editorPane(win))).width).toBeLessThan(editorWidth - 35)
  await expectTitleBarClear(win)

  // Settings → Appearance moves the sidebar back to the left; the editor stays left of the chat.
  await openSettingsPage(win, 'Appearance')
  await win.getByRole('radiogroup', { name: 'Sidebar position' }).getByRole('radio', { name: 'Left' }).click()
  await expect(win.getByRole('radiogroup', { name: 'Code editor position' }).getByRole('radio', { name: 'Left' })).toHaveAttribute('aria-checked', 'true')
  await closeSettings(win)
  await expect(win.locator('[data-shell-desktop][data-sidebar-position="left"]')).toBeVisible()
  // As above, the panels are still moving when the side commits: on Windows the editor was read 2 px short of the
  // sidebar's edge (run 46661711155)
  await expect.poll(async () => (await box(editorPane(win))).x - right(await box(sidebar(win)))).toBeGreaterThanOrEqual(-1)
  sidebarBox = await box(sidebar(win))
  editorBox = await box(editorPane(win))
  chat = await box(contentPanels(win).first())
  expect(sidebarBox.x).toBeLessThanOrEqual(1)
  expect(editorBox.x).toBeGreaterThanOrEqual(right(sidebarBox) - 1)
  expect(right(editorBox)).toBeLessThanOrEqual(chat.x + 1)
  // The chat is the rightmost column now: its header clears the window actions
  await expect(contentPanels(win).first()).toHaveAttribute('data-panel-edge-right', '')
  await expectTitleBarClear(win)

  expect(second.pageErrors).toEqual([])
})

/** Scroll the panel stack to its start or end, as dragging its scrollbar would. */
async function scrollStack(window: Page, to: 'start' | 'end'): Promise<void> {
  await window.evaluate((to) => {
    const scroller = document.querySelector<HTMLElement>('.panel-scroll')!
    scroller.scrollLeft = to === 'start' ? 0 : scroller.scrollWidth
  }, to)
  await window.waitForTimeout(100)
}

test('keeps the sidebar and moved panels in view when the panels overflow a small window (QA 2026-11-10 item 15)', async ({ launch }) => {
  const { app, window, pageErrors } = await launch()
  // A 1280x680 window at 125% scaling on Windows is 1024 CSS pixels wide.
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setSize(1024, 600))
  await setUpFakeModel(window, llm)
  await startNewSession(window)
  await sendPrompt(window, 'Hello there')
  await expect(transcriptMessage(window, 'Noted.')).toBeVisible({ timeout: 60_000 })
  const viewportWidth = await window.evaluate(() => document.documentElement.clientWidth)

  // Two chat panels and the editor: more than the window holds.
  await window.keyboard.press(`${MOD}+t`)
  await expect(contentPanels(window)).toHaveCount(2)
  await window.keyboard.press(`${MOD}+e`)
  await expect(editorPane(window)).toBeVisible()
  await expect.poll(() => window.evaluate(() => {
    const s = document.querySelector<HTMLElement>('.panel-scroll')!
    return s.scrollWidth > s.clientWidth
  })).toBe(true)

  // However far the panels are scrolled, the sidebar stays on its edge.
  for (const to of ['end', 'start', 'end'] as const) {
    await scrollStack(window, to)
    const sidebarBox = await box(sidebar(window))
    expect(sidebarBox.x, `sidebar after scrolling to the ${to}`).toBeLessThanOrEqual(1)
    expect(sidebarBox.x).toBeGreaterThanOrEqual(-1)
  }

  // Move Panel Right from the first panel: the panel moves and is brought into view beside the
  // sidebar, not left behind under the editor.
  await scrollStack(window, 'start')
  const [firstRoute, secondRoute] = await panelRoutesOnScreen(window)
  await window.locator(`[data-panel-route="${firstRoute}"] [data-panel-menu]`).first().click()
  await window.getByRole('menuitem', { name: 'Move Panel Right' }).click()
  await expect.poll(() => panelRoutesOnScreen(window)).toEqual([secondRoute, firstRoute])
  await expect.poll(async () => {
    const moved = await box(window.locator(`[data-panel-route="${firstRoute}"]`).first())
    const sidebarBox = await box(sidebar(window))
    const editorBox = await box(editorPane(window))
    return moved.x >= right(sidebarBox) - 1 && moved.x < editorBox.x - 100
  }).toBe(true)
  // …and the keyboard moves it back, bringing it into view again.
  await window.keyboard.press(`${MOD}+Alt+Shift+ArrowLeft`)
  await expect.poll(() => panelRoutesOnScreen(window)).toEqual([firstRoute, secondRoute])
  await expect.poll(async () => (await box(window.locator(`[data-panel-route="${firstRoute}"]`).first())).x)
    .toBeGreaterThanOrEqual(right(await box(sidebar(window))) - 1)

  // Mirrored, the sidebar stays flush with the right edge whichever way the panels are scrolled.
  await window.getByRole('button', { name: 'Nexgile Code menu' }).click()
  await window.getByRole('menuitem', { name: 'View' }).click()
  await window.getByRole('menuitem', { name: 'Move Sidebar Right' }).click()
  await expect(window.locator('[data-shell-desktop][data-sidebar-position="right"]')).toBeVisible()
  for (const to of ['start', 'end'] as const) {
    await scrollStack(window, to)
    await expect.poll(async () => Math.abs(right(await box(sidebar(window))) - viewportWidth), `sidebar after scrolling to the ${to}`)
      .toBeLessThanOrEqual(1)
  }

  expect(pageErrors).toEqual([])
})
