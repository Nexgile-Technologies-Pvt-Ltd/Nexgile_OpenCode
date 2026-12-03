/**
 * Branch-only diagnostic (DSK-12, never for main): which frame macOS gives the window back after artifact fullscreen
 * on the 1024 x 768 runner, where launchApp grew the window past the screen. Each variant logs `[fsdiag]` lines.
 */
import type { ElectronApplication, Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { enterWithoutConnection } from './support/setup'

type Api = { getWorkspaces(): Promise<{ id: string }[]>; createArtifact(ws: string, input: unknown): Promise<{ id: string }> }

async function openDoc(window: Page): Promise<void> {
  await enterWithoutConnection(window)
  const id = await window.evaluate(async () => {
    const api = (globalThis as unknown as { electronAPI: Api }).electronAPI
    const [workspace] = await api.getWorkspaces()
    const created = await api.createArtifact(workspace!.id, { type: 'doc', name: 'Fullscreen diag', description: 'diag', icon: 'page', content: '# Diag\n\nText.' })
    return created.id
  })
  await window.evaluate((id) => { globalThis.dispatchEvent(new CustomEvent('craft-agent-navigate', { detail: { route: `artifacts/${id}` }, bubbles: true })) }, id)
  await expect(window.getByTestId('artifact-name')).toHaveText('Fullscreen diag')
}

const state = (app: ElectronApplication) => app.evaluate(({ BrowserWindow, screen }) => {
  const w = BrowserWindow.getAllWindows()[0]!
  return { bounds: w.getBounds(), normal: w.getNormalBounds(), max: w.isMaximized(), full: w.isFullScreen(), area: screen.getPrimaryDisplay().workArea }
})

async function cycle(app: ElectronApplication, window: Page, label: string): Promise<void> {
  console.log(`[fsdiag] ${label} before`, JSON.stringify(await state(app)))
  await window.getByRole('button', { name: 'Full screen', exact: true }).click()
  await expect.poll(() => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.isFullScreen())).toBe(true)
  await window.getByTestId('artifact-fullscreen').getByRole('button', { name: 'Exit full screen', exact: true }).click()
  await expect.poll(() => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.isFullScreen())).toBe(false)
  await window.waitForTimeout(1500)
  console.log(`[fsdiag] ${label} after`, JSON.stringify(await state(app)))
}

const inside = ({ BrowserWindow, screen }: typeof import('electron'), width: number) => {
  const area = screen.getPrimaryDisplay().workArea
  const w = Math.min(width, area.width - 100)
  const h = Math.min(800, area.height - 60)
  BrowserWindow.getAllWindows()[0]!.setBounds({ x: area.x + Math.round((area.width - w) / 2), y: area.y + Math.round((area.height - h) / 2), width: w, height: h })
}

test.describe.configure({ mode: 'serial' })

test('fsdiag A: as the test does (setBounds inside the work area)', async ({ launch }) => {
  const { app, window } = await launch()
  await openDoc(window)
  console.log('[fsdiag] A launched', JSON.stringify(await state(app)))
  await app.evaluate(inside, 1280)
  await cycle(app, window, 'A1')
  await app.evaluate(inside, 900)
  await cycle(app, window, 'A2')
})

test('fsdiag B: unmaximize first when maximized, then setBounds', async ({ launch }) => {
  const { app, window } = await launch()
  await openDoc(window)
  console.log('[fsdiag] B launched', JSON.stringify(await state(app)))
  await app.evaluate(({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows()[0]!; if (w.isMaximized()) w.unmaximize() })
  console.log('[fsdiag] B unmaximized', JSON.stringify(await state(app)))
  await app.evaluate(inside, 1280)
  await cycle(app, window, 'B1')
})

test('fsdiag C: setBounds, wait 1.5 s, then fullscreen', async ({ launch }) => {
  const { app, window } = await launch()
  await openDoc(window)
  await app.evaluate(inside, 1280)
  await window.waitForTimeout(1500)
  await cycle(app, window, 'C1')
})

test('fsdiag D: setSize inside the work area first (as a user resize), then setBounds', async ({ launch }) => {
  const { app, window } = await launch()
  await openDoc(window)
  await app.evaluate(({ BrowserWindow, screen }) => { const a = screen.getPrimaryDisplay().workArea; BrowserWindow.getAllWindows()[0]!.setSize(a.width - 200, a.height - 100) })
  await window.waitForTimeout(500)
  await app.evaluate(inside, 1280)
  await cycle(app, window, 'D1')
})

test('fsdiag E: native setFullScreen instead of the button', async ({ launch }) => {
  const { app, window } = await launch()
  await openDoc(window)
  await app.evaluate(inside, 1280)
  console.log('[fsdiag] E before', JSON.stringify(await state(app)))
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setFullScreen(true))
  await expect.poll(() => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.isFullScreen())).toBe(true)
  await window.waitForTimeout(1000)
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setFullScreen(false))
  await expect.poll(() => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.isFullScreen())).toBe(false)
  await window.waitForTimeout(1500)
  console.log('[fsdiag] E after', JSON.stringify(await state(app)))
})
