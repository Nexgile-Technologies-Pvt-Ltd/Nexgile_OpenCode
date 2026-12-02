/** CI-only diagnostic (DSK-12, never on main): where macOS puts the window after leaving fullscreen on the runner screen. */
import type { ElectronApplication, Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { enterWithoutConnection } from './support/setup'
import type { ElectronAPI } from '@nexgile/app-ui/shared/types'

type Api = ElectronAPI
type Log = Array<[string, unknown]>

async function state(app: ElectronApplication) {
  return app.evaluate(({ BrowserWindow, screen }) => {
    const win = BrowserWindow.getAllWindows()[0]!
    return { bounds: win.getBounds(), normal: win.getNormalBounds(), content: win.getContentBounds(), visible: win.isVisible(), full: win.isFullScreen(), max: win.isMaximized(), resizable: win.isResizable(), min: win.getMinimumSize(), work: screen.getPrimaryDisplay().workArea, size: screen.getPrimaryDisplay().size }
  })
}

async function openDoc(window: Page) {
  await enterWithoutConnection(window)
  const id = await window.evaluate(async () => {
    const api = (globalThis as unknown as { electronAPI: Api }).electronAPI
    const [workspace] = await api.getWorkspaces()
    const created = await api.createArtifact(workspace.id, { type: 'doc' as never, name: 'Diag test plan', description: 'diag', icon: 'page', content: '# Diag\n\nText.' })
    return created.id
  })
  await window.evaluate(({ id }) => { globalThis.dispatchEvent(new CustomEvent('craft-agent-navigate', { detail: { route: `artifacts/${id}` }, bubbles: true })) }, { id })
  await expect(window.getByTestId('artifact-name')).toHaveText('Diag test plan')
}

async function htmlFullscreenRoundTrip(app: ElectronApplication, window: Page, log: Log, label: string) {
  await window.getByRole('button', { name: 'Full screen', exact: true }).click()
  await expect.poll(() => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.isFullScreen()), { timeout: 15_000 }).toBe(true)
  log.push([`${label} in`, await state(app)])
  await window.getByTestId('artifact-fullscreen').getByRole('button', { name: 'Exit full screen', exact: true }).click()
  await expect.poll(() => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.isFullScreen()), { timeout: 15_000 }).toBe(false)
  log.push([`${label} out`, await state(app)])
  await window.waitForTimeout(2_000)
  log.push([`${label} out+2s`, await state(app)])
}

test('diag A: as artifacts-viewer does (setSize 1280x800, then 900x800)', async ({ launch }) => {
  const { app, window } = await launch()
  const log: Log = [['launched', await state(app)]]
  await openDoc(window)
  for (const width of [1280, 900]) {
    await app.evaluate(({ BrowserWindow }, w) => { BrowserWindow.getAllWindows()[0]!.setSize(w, 800) }, width)
    log.push([`set ${width}`, await state(app)])
    await htmlFullscreenRoundTrip(app, window, log, `html ${width}`)
  }
  throw new Error(`DIAG-A ${JSON.stringify(log)}`)
})

test('diag B: native setFullScreen after setSize 1280x800', async ({ launch }) => {
  const { app, window } = await launch()
  const log: Log = [['launched', await state(app)]]
  await openDoc(window)
  await app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0]!.setSize(1280, 800) })
  log.push(['set 1280', await state(app)])
  await app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0]!.setFullScreen(true) })
  await expect.poll(() => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.isFullScreen()), { timeout: 15_000 }).toBe(true)
  log.push(['native in', await state(app)])
  await app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0]!.setFullScreen(false) })
  await expect.poll(() => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.isFullScreen()), { timeout: 15_000 }).toBe(false)
  log.push(['native out', await state(app)])
  await window.waitForTimeout(2_000)
  log.push(['native out+2s', await state(app)])
  throw new Error(`DIAG-B ${JSON.stringify(log)}`)
})

test('diag C: setBounds inside the work area, then html fullscreen', async ({ launch }) => {
  const { app, window } = await launch()
  const log: Log = [['launched', await state(app)]]
  await openDoc(window)
  await app.evaluate(({ BrowserWindow, screen }) => {
    const area = screen.getPrimaryDisplay().workArea
    BrowserWindow.getAllWindows()[0]!.setBounds({ x: area.x + 20, y: area.y + 10, width: 900, height: Math.min(600, area.height - 20) })
  })
  log.push(['setBounds', await state(app)])
  await htmlFullscreenRoundTrip(app, window, log, 'html fit')
  await window.waitForTimeout(500)
  await app.evaluate(({ BrowserWindow, screen }) => {
    const area = screen.getPrimaryDisplay().workArea
    BrowserWindow.getAllWindows()[0]!.setBounds({ x: area.x + 40, y: area.y + 20, width: 800, height: Math.min(500, area.height - 40) })
  })
  log.push(['setBounds again', await state(app)])
  await htmlFullscreenRoundTrip(app, window, log, 'html fit 2')
  throw new Error(`DIAG-C ${JSON.stringify(log)}`)
})
