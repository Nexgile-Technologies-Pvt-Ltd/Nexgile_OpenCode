/**
 * The window's top-right corner belongs to the title-bar controls, which float above the app: on
 * Windows the caption buttons − □ × (TitleBar.tsx WindowsCaptionButtons), on every platform the
 * window actions of an open chat (terminal, editor, …) and the floating sidebar toggle when the
 * hidden sidebar belongs on the right. The title row of the column at the window's right edge keeps
 * that corner free in its own layout (PanelHeaderRow's reserve), and a crowded header gives way
 * inside its own area (truncated title, icon-only buttons, a ⋯ menu).
 *
 * So no visible control of any main screen may overlap those controls: the chat (also with the code
 * editor open), the Board and its task editor, Workflows, Projects and a project, Artifacts and an
 * artifact — with the sidebar on the left, on the right, and hidden on either side, in a normal and
 * a narrow window. (A Board header that put New Task under the caption buttons is what this guards.)
 */
import type { Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { startFakeLlmServer, type FakeLlmServer } from './support/fake-llm-server'
import { sendPrompt, setUpFakeModel, startNewSession, transcriptMessage } from './support/chat'
import { currentWorkspace, navigateTo, seedArtifact } from './support/artifacts'

const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'

/**
 * A normal window, the size the app opens at (window-manager.ts width / height), and the narrowest
 * the app allows (minWidth / minHeight). Not 1440 x 900: on Linux that is the whole xvfb screen, and
 * Chromium on X11 makes a window asked for at exactly a screen's size 1px smaller each way (so window
 * managers do not take it for full screen), so the page would be 1439px wide, never 1440.
 */
const SIZES = [
  { name: 'normal', width: 1400, height: 900 },
  { name: 'narrow', width: 800, height: 600 },
] as const

interface CornerCheck {
  /** The title-bar controls showing (caption buttons, window actions, floating toggle) */
  corner: string[]
  /** Visible controls overlapping one of them */
  offenders: string[]
}

/** Every visible control outside the title-bar controls that overlaps one of them. */
function controlsUnderCorner(window: Page): Promise<CornerCheck> {
  return window.evaluate(() => {
    const cornerEls = [...document.querySelectorAll<HTMLElement>(
      '[data-window-caption], [data-titlebar-actions], [data-titlebar-floating-toggle="right"]',
    )].filter(el => el.checkVisibility())
    const corner = cornerEls.map(el => ({ el, rect: el.getBoundingClientRect() }))
    const controls = 'button, a[href], input, select, textarea, [role="button"], [role="tab"], [role="switch"], [role="combobox"], [contenteditable="true"]'
    const offenders: string[] = []
    for (const el of document.querySelectorAll<HTMLElement>(controls)) {
      if (cornerEls.some(c => c.contains(el))) continue
      if (!el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue
      const r = el.getBoundingClientRect()
      if (r.width < 1 || r.height < 1) continue
      const under = corner.find(({ rect: c }) =>
        r.left < c.right - 0.5 && r.right > c.left + 0.5 && r.top < c.bottom - 0.5 && r.bottom > c.top + 0.5)
      if (!under) continue
      const name = el.getAttribute('aria-label') || el.textContent?.trim().slice(0, 40) || el.tagName.toLowerCase()
      const what = under.el.hasAttribute('data-window-caption') ? 'caption buttons'
        : under.el.hasAttribute('data-titlebar-actions') ? 'window actions' : 'sidebar toggle'
      offenders.push(`"${name}" (x ${Math.round(r.left)}..${Math.round(r.right)}, y ${Math.round(r.top)}..${Math.round(r.bottom)}) under the ${what} (x ${Math.round(under.rect.left)}..${Math.round(under.rect.right)})`)
    }
    return {
      corner: corner.map(({ el }) => el.hasAttribute('data-window-caption') ? 'caption' : el.hasAttribute('data-titlebar-actions') ? 'actions' : 'toggle'),
      offenders,
    }
  })
}

let llm: FakeLlmServer

test.afterEach(async () => {
  await llm?.close()
})

test('no control of a main screen sits under the title-bar controls in the top-right corner', async ({ launch }) => {
  test.setTimeout(600_000)
  llm = await startFakeLlmServer({ reply: 'Noted.' })
  const { app, window, pageErrors } = await launch()
  await setUpFakeModel(window, llm)
  await startNewSession(window)
  await sendPrompt(window, 'Hello there')
  await expect(transcriptMessage(window, 'Noted.')).toBeVisible({ timeout: 60_000 })
  const chatRoute = (await window.locator('[data-panel-role="content"]').first().getAttribute('data-panel-route'))!
  expect(chatRoute).toContain('session/')

  const ws = await currentWorkspace(window)
  const projectSlug = await window.evaluate(async (wsId) => {
    const api = (globalThis as unknown as { electronAPI: { createProject(ws: string, input: { name: string }): Promise<{ slug: string }> } }).electronAPI
    return (await api.createProject(wsId, { name: 'Corner check project with a fairly long name' })).slug
  }, ws.id)
  const artifact = await seedArtifact(window, ws, 'doc')

  const content = window.locator('[data-panel-role="content"]')
  // The content panel's title row (the Board's first column has a "New Task" + of its own)
  const titleRow = content.locator('[data-panel-header]').first()
  const screens: { name: string; open: () => Promise<void>; close?: () => Promise<void> }[] = [
    {
      name: 'chat',
      open: async () => {
        await navigateTo(window, chatRoute)
        await expect(transcriptMessage(window, 'Noted.')).toBeVisible()
      },
    },
    {
      name: 'chat with the code editor',
      open: async () => {
        await navigateTo(window, chatRoute)
        await expect(transcriptMessage(window, 'Noted.')).toBeVisible()
        await window.keyboard.press(`${MOD}+e`)
        await expect(window.getByTestId('workbench')).toBeVisible()
      },
      close: async () => {
        await window.keyboard.press(`${MOD}+e`)
        await expect(window.getByTestId('workbench')).toHaveCount(0)
      },
    },
    {
      name: 'Board',
      open: async () => {
        await navigateTo(window, 'board')
        await expect(titleRow.getByRole('button', { name: 'New Task', exact: true })).toBeVisible()
      },
    },
    {
      name: 'Board task editor',
      open: async () => {
        await navigateTo(window, 'board')
        await titleRow.getByRole('button', { name: 'New Task', exact: true }).click()
        await expect(titleRow.getByRole('button', { name: 'Create & Run', exact: true })).toBeVisible()
      },
      close: async () => {
        await titleRow.getByRole('button', { name: 'Board', exact: true }).click()
        await expect(titleRow.getByRole('button', { name: 'New Task', exact: true })).toBeVisible()
      },
    },
    {
      name: 'Workflows',
      open: async () => {
        await navigateTo(window, 'workflows')
        await expect(window.getByRole('textbox', { name: 'Search runs' })).toBeVisible()
      },
    },
    {
      name: 'Projects',
      open: async () => {
        await navigateTo(window, 'projects')
        // The Projects home (Workstreams): its title can truncate away in a narrow panel, its New button stays
        await expect(content.getByRole('button', { name: 'New workstream', exact: true })).toBeVisible()
      },
    },
    {
      name: 'a project',
      open: async () => {
        await navigateTo(window, `projects/project/${projectSlug}`)
        await expect(window.getByTestId('project-workspace')).toBeVisible()
      },
    },
    {
      name: 'Artifacts',
      open: async () => {
        await navigateTo(window, 'artifacts')
        await expect(window.getByTestId('artifacts-gallery')).toBeVisible()
      },
    },
    {
      name: 'an artifact',
      open: async () => {
        await navigateTo(window, `artifacts/${artifact.config.id}`)
        await expect(window.getByTestId('artifact-view')).toHaveAttribute('data-artifact-id', artifact.config.id)
      },
    },
  ]

  const failures: string[] = []
  let checked = 0

  /** Sizes the window (restored, not maximized) and waits until the page has that width. */
  async function sizeWindow(size: (typeof SIZES)[number]): Promise<void> {
    await expect(async () => {
      await app.evaluate(({ BrowserWindow }, { width, height }) => {
        const win = BrowserWindow.getAllWindows()[0]!
        if (win.isMaximized()) win.unmaximize()
        win.setSize(width, height)
      }, size)
      await expect.poll(() => window.evaluate(() => globalThis.innerWidth), { timeout: 2_000 }).toBe(size.width)
    }).toPass({ timeout: 15_000 })
  }

  async function checkEveryScreen(layout: string): Promise<void> {
    for (const size of SIZES) {
      for (const screen of screens) {
        // Every screen at the size it is meant to be checked at (a window left maximized would hide a narrow case)
        await sizeWindow(size)
        await screen.open()
        // Out of the way of hover states and tooltips
        await window.mouse.move(300, 400)
        // Layout changes animate (panel FLIPs): give a moving header time to settle
        let last: CornerCheck = { corner: [], offenders: [] }
        const settled = await expect.poll(async () => (last = await controlsUnderCorner(window)).offenders, { timeout: 3_000 })
          .toEqual([]).then(() => true, () => false)
        checked++
        const width = await window.evaluate(() => globalThis.innerWidth)
        if (width !== size.width) failures.push(`${layout}, ${size.name}, ${screen.name}: checked at ${width}px, not ${size.width}px`)
        if (process.platform === 'win32' && !last.corner.includes('caption')) {
          failures.push(`${layout}, ${size.name}, ${screen.name}: the caption buttons are not showing`)
        }
        if (!settled) failures.push(...last.offenders.map(o => `${layout}, ${size.name}, ${screen.name}: ${o}`))
        if (process.env.E2E_SCREENSHOT_DIR) {
          await window.screenshot({ path: `${process.env.E2E_SCREENSHOT_DIR}/corner-${layout}-${size.name}-${screen.name.replace(/\W+/g, '-')}.png` })
        }
        await screen.close?.()
      }
    }
  }

  // Focus mode hides the sidebar and the list; the sidebar's toggle then floats in the title row
  const focusMode = async (on: boolean) => {
    await window.keyboard.press(`${MOD}+Period`)
    await expect(window.locator('[data-titlebar-floating-toggle]')).toHaveCount(on ? 1 : 0)
  }

  // Sidebar on the left, then hidden (the floating toggle at the window's left)
  await checkEveryScreen('sidebar left')
  await focusMode(true)
  await checkEveryScreen('sidebar hidden left')
  await focusMode(false)

  // Sidebar on the right: its first row holds the window controls; hidden, its toggle floats there
  await navigateTo(window, chatRoute)
  await window.getByRole('button', { name: 'Nexgile Code menu' }).click()
  await window.getByRole('menuitem', { name: 'View' }).click()
  await window.getByRole('menuitem', { name: 'Move Sidebar Right' }).click()
  await expect(window.locator('[data-shell-desktop][data-sidebar-position="right"]')).toBeVisible()
  await expect(async () => {
    if (await window.getByRole('menu').count()) await window.keyboard.press('Escape')
    await expect(window.getByRole('menu')).toHaveCount(0, { timeout: 2_000 })
  }).toPass({ timeout: 15_000 })
  await checkEveryScreen('sidebar right')
  await focusMode(true)
  await checkEveryScreen('sidebar hidden right')
  await focusMode(false)

  expect(checked).toBe(4 * SIZES.length * screens.length)
  expect(failures).toEqual([])
  expect(pageErrors).toEqual([])
})
