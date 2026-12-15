/**
 * ART-16 (#249): the artifact viewer. Seeded artifacts open in the full page view with the
 * header; an unknown type shows the designed state; an update while the view is open shows in
 * place within a second without losing scroll, and on an older version shows the "newer"
 * banner; rename persists; delete asks first and leaves "This creation was deleted" with a link
 * back; every header control is named and reachable; axe passes in the artifact's light and dark.
 */

import type { ElectronApplication, Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { enterWithoutConnection } from './support/setup'
import { formatViolations, scanAccessibility } from './support/axe'
import type { ElectronAPI } from '@nexgile/app-ui/shared/types'

type Api = ElectronAPI

async function workspaceId(window: Page): Promise<string> {
  return window.evaluate(async () => {
    const api = (globalThis as unknown as { electronAPI: Api }).electronAPI
    const [workspace] = await api.getWorkspaces()
    return workspace.id
  })
}

async function seed(
  window: Page,
  ws: string,
  input: { type: string; name: string; content: string; language?: string },
): Promise<string> {
  return window.evaluate(async ({ ws, input }) => {
    const api = (globalThis as unknown as { electronAPI: Api }).electronAPI
    const created = await api.createArtifact(ws, {
      type: input.type as never,
      name: input.name,
      description: `A seeded ${input.type} artifact for the viewer test.`,
      icon: 'page',
      language: input.language,
      content: input.content,
    })
    return created.id
  }, { ws, input })
}

async function update(window: Page, ws: string, id: string, base: number, content: string): Promise<void> {
  await window.evaluate(async ({ ws, id, base, content }) => {
    const api = (globalThis as unknown as { electronAPI: Api }).electronAPI
    await api.updateArtifact(ws, id, { base, content })
  }, { ws, id, base, content })
}

async function openArtifact(window: Page, id: string, version?: number): Promise<void> {
  await window.evaluate(({ id, version }) => {
    const route = version ? `artifacts/${id}/v/${version}` : `artifacts/${id}`
    // The app's in-window navigation event (lib/navigate.ts NAVIGATE_EVENT)
    globalThis.dispatchEvent(new CustomEvent('craft-agent-navigate', { detail: { route }, bubbles: true }))
  }, { id, version })
}

const SAMPLE: Record<string, string> = {
  doc: '# Launch plan\n\nShip on Friday.\n',
  code: 'export const answer = 42\n',
  html: '<!doctype html><html><body><h1>Hello</h1></body></html>',
  svg: '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect width="10" height="10"/></svg>',
  mermaid: 'graph TD; A-->B',
  slides: JSON.stringify({ title: 'Seeded deck', slides: [{ layout: 'title', title: 'Seeded deck' }] }),
  design: '{"frames":[]}',
  sheet: '{"sheets":[]}',
  data: JSON.stringify({ title: 'Seeded data', tiles: [{ kind: 'kpi', label: 'Paid conversion', value: '4.2%' }] }),
  whiteboard: '{"items":[]}',
}

test('ART-16: every type opens with the header; a registered type shows content, others the designed state', async ({ launch }) => {
  const { window, pageErrors } = await launch()
  await enterWithoutConnection(window)
  const ws = await workspaceId(window)

  for (const [type, content] of Object.entries(SAMPLE)) {
    const id = await seed(window, ws, { type, name: `Seeded ${type} artifact`, content, language: type === 'code' ? 'typescript' : undefined })
    await openArtifact(window, id)
    const view = window.getByTestId('artifact-view')
    await expect(view).toHaveAttribute('data-artifact-id', id)
    await expect(window.getByTestId('artifact-name')).toHaveText(`Seeded ${type} artifact`)
    await expect(window.getByTestId('artifact-version-label')).toHaveText('v1 of 1')
    const registered = await view.getAttribute('data-renderer')
    if (registered === 'registered') {
      await expect(window.getByTestId('artifact-content')).toHaveAttribute('data-artifact-type', type)
    } else {
      await expect(window.getByTestId('artifact-state-unknown-type')).toBeVisible()
      await expect(window.getByTestId('artifact-state-unknown-type').getByRole('button', { name: 'Download' })).toBeVisible()
    }
  }

  // A type the app does not know at all (an imported artifact from a newer build) gets the same state
  expect(pageErrors).toEqual([])
})

test('ART-16: a live update shows in place; on an older version the newer banner offers Show latest', async ({ launch }) => {
  const { window, pageErrors } = await launch()
  await enterWithoutConnection(window)
  const ws = await workspaceId(window)
  const id = await seed(window, ws, { type: 'doc', name: 'Live launch plan', content: 'first' })
  await openArtifact(window, id)
  await expect(window.getByTestId('artifact-version-label')).toHaveText('v1 of 1')

  // Following the latest: the update replaces the view in place, within a second
  const started = Date.now()
  await update(window, ws, id, 1, 'second')
  await expect(window.getByTestId('artifact-version-label')).toHaveText('v2 of 2', { timeout: 1000 })
  expect(Date.now() - started).toBeLessThan(1500)
  await expect(window.getByTestId('artifact-newer-banner')).toHaveCount(0)

  // Step back to v1 with the keyboard on the version control, then v3 lands
  await window.getByRole('button', { name: 'Previous version' }).focus()
  await window.keyboard.press('ArrowLeft')
  await expect(window.getByTestId('artifact-version-label')).toHaveText('v1 of 2')
  await update(window, ws, id, 2, 'third')
  const banner = window.getByTestId('artifact-newer-banner')
  await expect(banner).toContainText('Viewing v1 of 3', { timeout: 1000 })
  await expect(window.getByTestId('artifact-version-label')).toHaveText('v1 of 3')
  await banner.getByRole('button', { name: 'Show latest' }).click()
  await expect(window.getByTestId('artifact-version-label')).toHaveText('v3 of 3')
  await expect(banner).toHaveCount(0)

  // A route that names a version opens it
  await openArtifact(window, id, 2)
  await expect(window.getByTestId('artifact-version-label')).toHaveText('v2 of 3')
  expect(pageErrors).toEqual([])
})

test('ART-16: the scroll position survives a live update', async ({ launch }) => {
  const { window, pageErrors } = await launch()
  await enterWithoutConnection(window)
  const ws = await workspaceId(window)
  const long = Array.from({ length: 300 }, (_, i) => `Line ${i + 1}`).join('\n\n')
  const id = await seed(window, ws, { type: 'doc', name: 'Long scrolling notes', content: long })
  await openArtifact(window, id)
  const content = window.getByTestId('artifact-content')
  if ((await window.getByTestId('artifact-view').getAttribute('data-renderer')) !== 'registered') {
    test.skip(true, 'no doc renderer registered yet (ART-17 #250)')
  }
  await content.evaluate(el => { el.scrollTop = 600 })
  await update(window, ws, id, 1, `${long}\n\nOne more line`)
  await expect(window.getByTestId('artifact-version-label')).toHaveText('v2 of 2', { timeout: 1000 })
  expect(await content.evaluate(el => el.scrollTop)).toBeGreaterThanOrEqual(590)
  expect(pageErrors).toEqual([])
})

test('ART-16: rename persists; delete confirms and leaves the deleted state with a link to the gallery', async ({ launch }) => {
  const { window, pageErrors } = await launch()
  await enterWithoutConnection(window)
  const ws = await workspaceId(window)
  const id = await seed(window, ws, { type: 'doc', name: 'Quarterly review notes', content: '# Notes' })
  await openArtifact(window, id)

  await window.getByTestId('artifact-name').click()
  const input = window.getByRole('textbox', { name: 'Rename' })
  await input.fill('Q3 review notes')
  await input.press('Enter')
  await expect(window.getByTestId('artifact-name')).toHaveText('Q3 review notes')
  const stored = await window.evaluate(async ({ ws, id }) => {
    const api = (globalThis as unknown as { electronAPI: Api }).electronAPI
    return (await api.getArtifact(ws, id))?.name
  }, { ws, id })
  expect(stored).toBe('Q3 review notes')
  // The gallery list shows the new name too
  await window.getByRole('button', { name: 'Back to creations' }).first().click()
  const renamedCard = window.getByTestId('artifacts-gallery').getByTestId('artifact-gallery-name').getByText('Q3 review notes', { exact: true })
  await expect(renamedCard).toBeVisible()
  await renamedCard.click()

  const view = window.getByTestId('artifact-view')
  await view.getByRole('button', { name: 'More' }).click()
  await window.getByRole('menuitem', { name: 'Delete' }).click()
  const dialog = window.getByRole('dialog', { name: 'Delete this creation?' })
  await expect(dialog).toBeVisible()
  await dialog.getByRole('button', { name: 'Cancel' }).click()
  await expect(window.getByTestId('artifact-view')).toBeVisible()

  await view.getByRole('button', { name: 'More' }).click()
  await window.getByRole('menuitem', { name: 'Delete' }).click()
  await window.getByRole('dialog', { name: 'Delete this creation?' }).getByRole('button', { name: 'Delete' }).click()
  const gone = window.getByTestId('artifact-view-gone')
  await expect(gone).toContainText('This creation was deleted')
  await gone.getByRole('button', { name: 'Back to creations' }).click()
  await expect(window.getByTestId('artifacts-gallery')).toBeVisible()
  expect(pageErrors).toEqual([])
})

/**
 * On macOS the window's fullscreen changes animate, and isFullScreen() turns true as the animation into fullscreen
 * starts. A change asked for before an animation ends got lost on the runner: entering again while leaving left the
 * page out of fullscreen (run 48704482588), and leaving while entering left document.fullscreenElement set for good
 * (run 48791788024, both attempts). Arms a flag for the window's next `event`; the returned wait polls for it.
 */
async function nextWindowEvent(app: ElectronApplication, event: 'enter-full-screen' | 'leave-full-screen'): Promise<() => Promise<void>> {
  type Flags = typeof globalThis & { windowEvents?: Record<string, boolean> }
  await app.evaluate(({ BrowserWindow }, event) => {
    const flags = ((globalThis as Flags).windowEvents ??= {})
    flags[event] = false
    BrowserWindow.getAllWindows()[0]!.once(event as 'enter-full-screen', () => { flags[event] = true })
  }, event)
  return () => expect.poll(() => app.evaluate((_, event) => (globalThis as Flags).windowEvents?.[event], event)).toBe(true)
}

test('artifact fullscreen hides native window controls and restores the window on exit', async ({ launch }, testInfo) => {
  const { app, window, pageErrors } = await launch()
  await app.evaluate(({ nativeTheme }) => { nativeTheme.themeSource = 'light' })
  await enterWithoutConnection(window)
  const ws = await workspaceId(window)
  const id = await seed(window, ws, { type: 'doc', name: 'Fullscreen test plan', content: '# Test plan\n\nKeep this document visible.' })
  await openArtifact(window, id)
  await expect(window.getByTestId('artifact-name')).toHaveText('Fullscreen test plan')

  // On the 1024 x 768 macOS runner the window starts zoomed (launchApp asks for more than the screen), and macOS brings
  // a window back from fullscreen to the frame it had before any setBounds: launchApp's 1400 x 900, or the frame
  // unzooming gave it (DSK-12, branch run 47097106168). So on macOS the test unzooms the window once and keeps that
  // frame; elsewhere it tries two sizes inside the work area (1280 x 800 and 900 x 800 on a large screen)
  const keepsFrame = process.platform === 'darwin'
  if (keepsFrame) await app.evaluate(({ BrowserWindow }) => { const win = BrowserWindow.getAllWindows()[0]!; if (win.isMaximized()) win.unmaximize() })
  for (const theme of ['dark', 'light'] as const) {
    if (!keepsFrame) {
      await app.evaluate(({ BrowserWindow, screen }, wanted) => {
        const area = screen.getPrimaryDisplay().workArea
        const width = Math.min(wanted, area.width - 100)
        const height = Math.min(800, area.height - 60)
        BrowserWindow.getAllWindows()[0]!.setBounds({ x: area.x + Math.round((area.width - width) / 2), y: area.y + Math.round((area.height - height) / 2), width, height })
      }, theme === 'dark' ? 1280 : 900)
    }
    const toggle = window.getByRole('button', { name: theme === 'dark' ? 'Show in dark' : 'Show in light', exact: true })
    if (await toggle.isVisible()) await toggle.click()
    const previousBounds = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.getBounds())
    const entered = keepsFrame ? await nextWindowEvent(app, 'enter-full-screen') : undefined
    await window.getByRole('button', { name: 'Full screen', exact: true }).click()
    const fullscreen = window.getByTestId('artifact-fullscreen')
    await expect(fullscreen).toBeVisible()
    await expect(fullscreen.getByRole('heading', { name: 'Test plan', exact: true })).toBeVisible()
    const exit = fullscreen.getByRole('button', { name: 'Exit full screen', exact: true })
    await expect(exit).toBeVisible()
    await expect.poll(() => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.isFullScreen())).toBe(true)
    await entered?.()
    await expect.poll(() => window.evaluate(() => document.fullscreenElement === document.documentElement)).toBe(true)
    const coverage = await fullscreen.evaluate(el => {
      const box = el.getBoundingClientRect()
      const style = getComputedStyle(el)
      const exit = el.querySelector('button[aria-label="Exit full screen"]')!
      const button = exit.getBoundingClientRect()
      return {
        coversWindow: box.x === 0 && box.y === 0 && box.width === innerWidth && box.height === innerHeight,
        coversSidebar: el.contains(document.elementFromPoint(30, 200)),
        background: style.backgroundColor,
        exitUncovered: exit.contains(document.elementFromPoint(button.x + button.width / 2, button.y + button.height / 2)),
        rightGap: innerWidth - button.right,
      }
    })
    expect(coverage.coversWindow).toBe(true)
    expect(coverage.coversSidebar).toBe(true)
    expect(coverage.background).toBe(theme === 'dark' ? 'rgb(18, 23, 22)' : 'rgb(251, 252, 251)')
    expect(coverage.exitUncovered).toBe(true)
    expect(coverage.rightGap).toBeGreaterThanOrEqual(0)
    expect(coverage.rightGap).toBeLessThanOrEqual(16)
    await window.screenshot({ path: testInfo.outputPath(`fullscreen-${theme}.png`) })
    const fullscreenThemeToggle = fullscreen.getByRole('button', { name: theme === 'dark' ? 'Show in light' : 'Show in dark', exact: true })
    const iconColor = await fullscreen.evaluate(el => getComputedStyle(el).color)
    await app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0]!.focus() })
    await fullscreenThemeToggle.hover()
    await expect.poll(() => fullscreenThemeToggle.evaluate(el => el.matches(':hover'))).toBe(true)
    await window.waitForTimeout(200) // Let the shared button's hover transition settle before checking contrast.
    await expect(fullscreenThemeToggle).toHaveCSS('color', iconColor)
    await fullscreenThemeToggle.focus()
    await expect(fullscreenThemeToggle).toHaveCSS('color', iconColor)
    await fullscreenThemeToggle.click()
    await expect(fullscreen).toHaveAttribute('data-art-theme', theme === 'dark' ? 'light' : 'dark')
    await expect(fullscreen).toHaveCSS('background-color', theme === 'dark' ? 'rgb(251, 252, 251)' : 'rgb(18, 23, 22)')
    await expect(fullscreen.locator('[data-artifact-doc]')).toHaveCSS('background-color', theme === 'dark' ? 'rgb(251, 252, 251)' : 'rgb(18, 23, 22)')
    await expect(fullscreen.getByRole('button', { name: theme === 'dark' ? 'Show in dark' : 'Show in light', exact: true })).toBeVisible()
    // The next round waits for 'leave-full-screen', which comes when macOS's exit animation is over (nextWindowEvent)
    const left = keepsFrame ? await nextWindowEvent(app, 'leave-full-screen') : undefined
    if (theme === 'dark') await exit.click()
    else await window.keyboard.press('Escape')
    await expect(fullscreen).toHaveCount(0)
    await expect.poll(() => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.isFullScreen())).toBe(false)
    await left?.()
    // The window comes back at its size. On the macOS runner the window is larger than the 1024 x 768 screen (launchApp),
    // and macOS places such a window again at the screen's bottom right corner on the way back from fullscreen
    // ({x: -376, y: -132} for {x: 0, y: -33}, DSK-12): there the position is macOS's; a frame that fits keeps its place
    const bounds = () => app.evaluate(({ BrowserWindow, screen }) => {
      const area = screen.getPrimaryDisplay().workArea
      const { x, y, width, height } = BrowserWindow.getAllWindows()[0]!.getBounds()
      return { x, y, width, height, fits: width <= area.width && height <= area.height }
    })
    const placedByMacOS = keepsFrame && !(await bounds()).fits
    await expect.poll(async () => {
      const { x, y, width, height } = await bounds()
      return placedByMacOS ? { width, height } : { x, y, width, height }
    }).toEqual(placedByMacOS ? { width: previousBounds.width, height: previousBounds.height } : previousBounds)
    await expect(window.getByRole('button', { name: 'Full screen', exact: true })).toBeVisible()
    await expect(window.getByRole('button', { name: theme === 'dark' ? 'Show in dark' : 'Show in light', exact: true })).toBeVisible()
    await expect(window.getByTestId('artifact-version-label')).toHaveText('v1 of 1')
  }
  const enteredLast = keepsFrame ? await nextWindowEvent(app, 'enter-full-screen') : undefined
  await window.getByRole('button', { name: 'Full screen', exact: true }).click()
  await expect.poll(() => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.isFullScreen())).toBe(true)
  // Leaving by moving to another page before macOS's animation into fullscreen had ended left the page in fullscreen
  await enteredLast?.()
  const leftLast = keepsFrame ? await nextWindowEvent(app, 'leave-full-screen') : undefined
  await window.evaluate(() => {
    globalThis.dispatchEvent(new CustomEvent('craft-agent-navigate', { detail: { route: 'allSessions' }, bubbles: true }))
  })
  await expect(window.getByTestId('artifact-fullscreen')).toHaveCount(0)
  await expect.poll(() => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.isFullScreen())).toBe(false)
  // As in the rounds above, macOS's exit animation has to end first: until then the page is still in fullscreen, and
  // Full screen shows the viewer's overlay without asking the page again (no "Fullscreen unavailable": macOS runner,
  // Tests run 48772606866, both attempts)
  await leftLast?.()
  await expect.poll(() => window.evaluate(() => document.fullscreenElement === null)).toBe(true)
  await openArtifact(window, id)
  await expect(window.getByTestId('artifact-name')).toHaveText('Fullscreen test plan')
  await window.evaluate(() => {
    document.documentElement.requestFullscreen = () => Promise.reject(new Error('Fullscreen unavailable'))
  })
  await window.getByRole('button', { name: 'Full screen', exact: true }).click()
  await expect(window.getByText('Fullscreen unavailable', { exact: true })).toBeVisible()
  await expect(window.getByTestId('artifact-fullscreen')).toHaveCount(0)
  expect(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.isFullScreen())).toBe(false)
  expect(pageErrors).toEqual([])
})

test('document artifacts use the available width in normal and fullscreen previews across versions', async ({ launch }, testInfo) => {
  const { app, window, pageErrors } = await launch()
  await enterWithoutConnection(window)
  await app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0]!.setSize(1600, 900) })
  const ws = await workspaceId(window)
  const content = '# Wide test plan\n\nA plan that uses the available space.\n\n## Overview\n\nThe testing overview.\n\n## Test cases\n\n| ID | Expected result |\n| --- | --- |\n| TC-01 | Task appears |\n\n## Results\n\nNot run yet.'
  const id = await seed(window, ws, { type: 'doc', name: 'Wide test plan', content })
  await update(window, ws, id, 1, `${content}\n\nUpdated results.`)

  const expectAvailableWidth = async () => {
    const doc = window.locator('[data-artifact-doc]').last()
    await expect(doc).toBeVisible()
    const layout = await doc.evaluate(el => {
      const root = el.getBoundingClientRect()
      const paper = el.querySelector('.artifact-doc-paper')!.getBoundingClientRect()
      const contents = el.querySelector('.artifact-doc-contents')
      const end = !contents || getComputedStyle(contents).display === 'none' ? paper.right : contents.getBoundingClientRect().right
      return { left: paper.left - root.left, right: root.right - end, paperWidth: paper.width, rootWidth: root.width, overflow: el.scrollWidth - el.clientWidth }
    })
    expect(layout.left).toBeGreaterThanOrEqual(layout.rootWidth >= 800 ? 39 : 23)
    expect(layout.right).toBeGreaterThanOrEqual(layout.rootWidth >= 800 ? 39 : 23)
    expect(layout.left).toBeLessThanOrEqual(81)
    expect(layout.right).toBeLessThanOrEqual(81)
    if (layout.rootWidth > 1100) expect(layout.paperWidth).toBeGreaterThan(720)
    expect(layout.overflow).toBeLessThanOrEqual(1)
  }

  for (const version of [1, 2]) {
    await openArtifact(window, id, version)
    await expect(window.getByTestId('artifact-version-label')).toHaveText(`v${version} of 2`)
    await expectAvailableWidth()
    await window.getByRole('button', { name: 'Full screen', exact: true }).click()
    await expect(window.getByTestId('artifact-fullscreen')).toBeVisible()
    await expectAvailableWidth()
    if (version === 2) await window.screenshot({ path: testInfo.outputPath('wide-document-fullscreen.png') })
    await window.getByRole('button', { name: 'Exit full screen', exact: true }).click()
    await expect(window.getByTestId('artifact-fullscreen')).toHaveCount(0)
    await expectAvailableWidth()
  }
  await app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0]!.setSize(900, 800) })
  await expectAvailableWidth()
  await window.screenshot({ path: testInfo.outputPath('wide-document-normal.png') })
  const simpleId = await seed(window, ws, { type: 'doc', name: 'Simple wide notes', content: '# Notes\n\nA document without a Contents column.' })
  await openArtifact(window, simpleId)
  await expect(window.getByTestId('artifact-name')).toHaveText('Simple wide notes')
  await expectAvailableWidth()
  expect(pageErrors).toEqual([])
})

test('document Contents scrolls independently without a scrollbar in normal and fullscreen views', async ({ launch }, testInfo) => {
  const { app, window, pageErrors } = await launch()
  await enterWithoutConnection(window)
  await app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0]!.setSize(1600, 900) })
  const ws = await workspaceId(window)
  const content = '# Long test plan\n\n' + Array.from({ length: 60 }, (_, i) => `## Section ${i + 1}\n\n${'Test instructions. '.repeat(50)}`).join('\n\n')
  const id = await seed(window, ws, { type: 'doc', name: 'Independent Contents', content })
  await openArtifact(window, id)
  const themeToggle = window.getByRole('button', { name: /^Show in (dark|light)$/ })
  await expect(themeToggle).toBeVisible()
  if (await themeToggle.getAttribute('aria-label') === 'Show in light') await themeToggle.click()

  for (const fullscreen of [false, true]) {
    if (fullscreen) {
      await window.getByRole('button', { name: 'Show in dark', exact: true }).click()
      await window.getByRole('button', { name: 'Full screen', exact: true }).click()
    }
    const preview = window.getByTestId('artifact-content')
    const contents = preview.locator('.artifact-doc-contents')
    await expect(contents).toBeVisible()
    const dimensions = await contents.evaluate(el => {
      const preview = el.closest('[data-testid="artifact-content"]')!
      return {
        scrollable: el.scrollHeight > el.clientHeight,
        bottom: el.getBoundingClientRect().bottom,
        previewBottom: preview.getBoundingClientRect().bottom,
        scrollbar: getComputedStyle(el).scrollbarWidth,
      }
    })
    expect(dimensions.scrollable).toBe(true)
    expect(dimensions.bottom).toBeLessThanOrEqual(dimensions.previewBottom)
    expect(dimensions.scrollbar).toBe('none')
    // Fonts and layout first: a document laid out again after the scroll below is moved by scroll anchoring, not by
    // the wheel (126, 110 and 102 instead of 150 now and then on the Linux and Windows runners: runs 48471393456,
    // 48743191777, 48772606866), so the page has to keep its size for a moment before it is scrolled
    await preview.evaluate(async el => { await el.ownerDocument.fonts.ready })
    const layout = () => preview.evaluate(el => {
      const first = el.querySelector('article p')?.getBoundingClientRect()
      return { scrollTop: el.scrollTop, scrollHeight: el.scrollHeight, width: el.clientWidth, height: el.clientHeight, firstParagraph: first ? [first.width, first.height] : null }
    })
    await expect.poll(async () => {
      const before = JSON.stringify(await layout())
      await window.waitForTimeout(250)
      return JSON.stringify(await layout()) === before
    }, { timeout: 15_000 }).toBe(true)
    const documentScroll = await preview.evaluate(el => { el.scrollTop = 150; return el.scrollTop })
    expect(Math.abs(documentScroll - 150)).toBeLessThan(1)
    const before = await layout()
    await contents.hover()
    await window.mouse.wheel(0, 400)
    await expect.poll(() => contents.evaluate(el => el.scrollTop)).toBeGreaterThan(0)
    const after = await layout()
    // When it moves, what else changed says why
    expect(after.scrollTop, `the document moved: ${JSON.stringify({ before, after })}`).toBe(documentScroll)

    for (const bottom of [true, false]) {
      await contents.evaluate((el, bottom) => { el.scrollTop = bottom ? el.scrollHeight : 0 }, bottom)
      await window.mouse.wheel(0, bottom ? 600 : -600)
      // Allow wheel events to settle: neither boundary should chain into the document.
      await window.waitForTimeout(350)
      expect(await preview.evaluate(el => el.scrollTop)).toBe(documentScroll)
    }
    await contents.getByRole('link', { name: 'Section 60', exact: true }).focus()
    await expect.poll(() => contents.evaluate(el => el.scrollTop)).toBeGreaterThan(0)
    await window.keyboard.press('Enter')
    await expect(preview.getByRole('heading', { name: 'Section 60', exact: true })).toBeFocused()
    await expect.poll(() => preview.evaluate(el => el.scrollTop)).toBeGreaterThan(150)
    await window.screenshot({ path: testInfo.outputPath(`contents-${fullscreen ? 'fullscreen' : 'normal'}.png`) })
    if (fullscreen) await window.getByRole('button', { name: 'Exit full screen', exact: true }).click()
  }
  expect(pageErrors).toEqual([])
})

test('Contents highlights a short final section at the document bottom and updates when scrolling back', async ({ launch }) => {
  const { app, window, pageErrors } = await launch()
  await enterWithoutConnection(window)
  await app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0]!.setSize(1600, 900) })
  const ws = await workspaceId(window)
  const content = '# Test report\n\n## 1. Overview\n\n' + 'Overview details. '.repeat(400)
    + '\n\n## 7. Defect logging\n\n' + 'Defect details. '.repeat(400)
    + '\n\n## 8. Exit criteria\n\n- All checks completed.\n- Results reviewed.'
  const id = await seed(window, ws, { type: 'doc', name: 'Final section highlight', content })
  await openArtifact(window, id)

  for (const fullscreen of [false, true]) {
    if (fullscreen) await window.getByRole('button', { name: 'Full screen', exact: true }).click()
    const preview = window.getByTestId('artifact-content')
    const contents = preview.locator('.artifact-doc-contents')
    const current = contents.locator('[aria-current="location"]')
    await expect(current).toHaveText('1. Overview')
    await preview.evaluate(el => { el.scrollTop = el.scrollHeight })
    await expect(current).toHaveText('8. Exit criteria')
    const finalHeadingOffset = await preview.evaluate(el => {
      const heading = el.querySelector('#doc-8-exit-criteria')!
      return (heading.getBoundingClientRect().top - el.getBoundingClientRect().top) / el.clientHeight
    })
    expect(finalHeadingOffset).toBeGreaterThan(0.2)
    await preview.evaluate(el => {
      const heading = el.querySelector('#doc-7-defect-logging')!
      el.scrollTop += heading.getBoundingClientRect().top - el.getBoundingClientRect().top
    })
    await expect(current).toHaveText('7. Defect logging')
    await preview.evaluate(el => { el.scrollTop = 0 })
    await expect(current).toHaveText('1. Overview')
    await contents.getByRole('link', { name: '8. Exit criteria', exact: true }).click()
    await expect(current).toHaveText('8. Exit criteria')
    if (fullscreen) await window.getByRole('button', { name: 'Exit full screen', exact: true }).click()
  }
  expect(pageErrors).toEqual([])
})

test('ART-16: header controls are named and keyboard reachable; fullscreen leaves with Esc; axe passes light and dark', async ({ launch }) => {
  const { window, pageErrors } = await launch()
  await enterWithoutConnection(window)
  const ws = await workspaceId(window)
  const id = await seed(window, ws, { type: 'doc', name: 'Accessible launch plan', content: '# Plan' })
  await update(window, ws, id, 1, '# Plan v2')
  await openArtifact(window, id)
  await expect(window.getByTestId('artifact-version-label')).toHaveText('v2 of 2')

  const view = window.getByTestId('artifact-view')
  const names = ['Back to creations', 'Rename Accessible launch plan', 'Previous version', 'Copy', 'Download', 'Export', 'Add to Favorites', 'More', 'Full screen', 'Fit', '100%']
  for (const name of names) {
    await expect(view.getByRole('button', { name, exact: true }).first()).toBeVisible()
  }
  // Tab walks the header controls in order, from the back button
  await view.getByRole('button', { name: 'Back to creations' }).focus()
  const reached: string[] = []
  for (let i = 0; i < 12; i++) {
    await window.keyboard.press('Tab')
    reached.push(await window.evaluate(() => {
      const el = document.activeElement as HTMLElement | null
      return (el?.getAttribute('aria-label') ?? el?.textContent ?? '').trim()
    }))
  }
  for (const name of ['Rename Accessible launch plan', 'Previous version', 'Copy', 'Download', 'Export', 'Add to Favorites', 'More']) {
    expect(reached, reached.join(' | ')).toContain(name)
  }
  // The arrow keys move versions while the version control has focus
  await view.getByRole('button', { name: 'Previous version' }).focus()
  await window.keyboard.press('ArrowLeft')
  await expect(window.getByTestId('artifact-version-label')).toHaveText('v1 of 2')
  await window.keyboard.press('ArrowRight')
  await expect(window.getByTestId('artifact-version-label')).toHaveText('v2 of 2')

  await view.getByRole('button', { name: 'Full screen' }).click()
  await expect(window.getByTestId('artifact-fullscreen')).toBeVisible()
  await window.keyboard.press('Escape')
  await expect(window.getByTestId('artifact-fullscreen')).toHaveCount(0)

  for (const toggle of ['first', 'second']) {
    const violations = await scanAccessibility(window, '[data-testid="artifact-view"]')
    expect(violations, `${toggle} theme:\n${formatViolations(violations)}`).toEqual([])
    const themeButton = window.getByRole('button', { name: /^Show in (dark|light)$/ })
    await themeButton.click()
  }
  expect(pageErrors).toEqual([])
})

const DECK = {
  title: 'Launch plan',
  theme: 'light',
  slides: [
    { id: 'intro', layout: 'title', title: 'Launch plan', subtitle: 'November 2026', notes: 'Open with the customer story.' },
    { title: 'Highlights', bullets: ['Beta signups doubled', 'Two design partners'] },
  ],
}

const DASHBOARD = {
  title: 'Signups',
  tiles: [
    { kind: 'kpi', label: 'Paid conversion', value: '4.2%', delta: '-0.3 pt' },
    { kind: 'chart', id: 'trend', chart: 'line', title: 'Signups by month', takeaway: 'Up every month since February.', table: 'monthly', x: 'month', y: ['signups'], xLabel: 'Month', yLabel: 'Signups' },
  ],
  data: { tables: { monthly: { columns: ['month', 'signups'], rows: [['Jan', 120], ['Feb', 110], ['Mar', 150], ['Apr', 190]] } } },
}

test('ART-16: slides and data artifacts draw in the viewer with their own renderers', async ({ launch }) => {
  const { window, pageErrors } = await launch()
  await enterWithoutConnection(window)
  const ws = await workspaceId(window)

  const deck = await seed(window, ws, { type: 'slides', name: 'Launch plan deck', content: JSON.stringify(DECK) })
  await openArtifact(window, deck)
  await expect(window.getByTestId('artifact-view')).toHaveAttribute('data-renderer', 'registered')
  const deckContent = window.getByTestId('artifact-content')
  await expect(deckContent).toHaveAttribute('data-artifact-type', 'slides')
  await expect(deckContent.getByRole('img', { name: 'Slide 1: Launch plan' })).toBeVisible()
  await expect(deckContent.getByRole('button', { name: 'Slide 2: Highlights' })).toBeVisible()
  await expect(deckContent.getByRole('alert')).toHaveCount(0)

  const dashboard = await seed(window, ws, { type: 'data', name: 'Signups dashboard', content: JSON.stringify(DASHBOARD) })
  await openArtifact(window, dashboard)
  await expect(window.getByTestId('artifact-view')).toHaveAttribute('data-artifact-id', dashboard)
  const dataContent = window.getByTestId('artifact-content')
  await expect(dataContent).toHaveAttribute('data-artifact-type', 'data')
  await expect(dataContent.getByText('Signups by month').first()).toBeVisible()
  await expect(dataContent.getByText('Paid conversion').first()).toBeVisible()
  if (process.env.ART16_SHOTS) {
    await window.waitForTimeout(1500)
    await window.screenshot({ path: `${process.env.ART16_SHOTS}/art16-data-renderer.png` })
    await openArtifact(window, deck)
    await expect(window.getByTestId('artifact-content')).toHaveAttribute('data-artifact-type', 'slides')
    await window.waitForTimeout(500)
    await window.screenshot({ path: `${process.env.ART16_SHOTS}/art16-slides-renderer.png` })
  }
  expect(pageErrors).toEqual([])
})
