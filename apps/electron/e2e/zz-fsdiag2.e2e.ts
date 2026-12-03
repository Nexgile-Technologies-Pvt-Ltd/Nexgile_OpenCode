/**
 * Branch-only diagnostic (DSK-12, never for main): on the macOS runner the artifact's second fullscreen, entered
 * right after the first one ended, makes the window fullscreen but `document.fullscreenElement` stays unset.
 * Logs `[fsdiag2]` lines: the window's fullscreen events, the native and the HTML state over time.
 */
import type { ElectronApplication, Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { enterWithoutConnection } from './support/setup'

type Api = { getWorkspaces(): Promise<{ id: string }[]>; createArtifact(ws: string, input: unknown): Promise<{ id: string }> }

async function openDoc(app: ElectronApplication, window: Page): Promise<void> {
  await app.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows()[0]!
    if (win.isMaximized()) win.unmaximize()
    const log: string[] = ((globalThis as Record<string, unknown>).fsEvents = []) as string[]
    const t0 = Date.now()
    for (const name of ['enter-full-screen', 'leave-full-screen', 'enter-html-full-screen', 'leave-html-full-screen']) {
      win.on(name as 'enter-full-screen', () => log.push(`${Date.now() - t0} ${name}`))
    }
  })
  await enterWithoutConnection(window)
  const id = await window.evaluate(async () => {
    const api = (globalThis as unknown as { electronAPI: Api }).electronAPI
    const [workspace] = await api.getWorkspaces()
    return (await api.createArtifact(workspace!.id, { type: 'doc', name: 'Fullscreen diag', description: 'diag', icon: 'page', content: '# Diag\n\nText.' })).id
  })
  await window.evaluate((id) => { globalThis.dispatchEvent(new CustomEvent('craft-agent-navigate', { detail: { route: `artifacts/${id}` }, bubbles: true })) }, id)
  await expect(window.getByTestId('artifact-name')).toHaveText('Fullscreen diag')
}

async function sample(app: ElectronApplication, window: Page, label: string, ms: number): Promise<void> {
  const out: string[] = []
  for (let t = 0; t <= ms; t += 250) {
    const native = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.isFullScreen())
    const html = await window.evaluate(() => document.fullscreenElement === null ? 'none' : document.fullscreenElement === document.documentElement ? 'root' : 'other')
    const overlay = await window.getByTestId('artifact-fullscreen').count()
    out.push(`${t}:${native ? 'N' : 'n'}${html}${overlay}`)
    await window.waitForTimeout(250)
  }
  const events = await app.evaluate(() => ((globalThis as Record<string, unknown>).fsEvents as string[]).splice(0))
  console.log(`[fsdiag2] ${label} ${out.join(' ')} | events ${events.join(', ')}`)
}

async function enter(window: Page) { await window.getByRole('button', { name: 'Full screen', exact: true }).click() }
async function exitByButton(window: Page) { await window.getByTestId('artifact-fullscreen').getByRole('button', { name: 'Exit full screen', exact: true }).click() }

test.describe.configure({ mode: 'serial' })

test('fsdiag2 A: enter, exit, enter again at once (as the test does)', async ({ launch }) => {
  const { app, window } = await launch()
  await openDoc(app, window)
  await enter(window)
  await sample(app, window, 'A enter1', 2000)
  await exitByButton(window)
  await expect.poll(() => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.isFullScreen())).toBe(false)
  await sample(app, window, 'A after-exit1', 0)
  await enter(window)
  await sample(app, window, 'A enter2', 4000)
  if (await window.getByTestId('artifact-fullscreen').count()) await exitByButton(window)
  await sample(app, window, 'A exit2', 3000)
})

test('fsdiag2 B: enter again only 2 s after the first fullscreen ended', async ({ launch }) => {
  const { app, window } = await launch()
  await openDoc(app, window)
  await enter(window)
  await sample(app, window, 'B enter1', 2000)
  await exitByButton(window)
  await sample(app, window, 'B exit1', 2000)
  await enter(window)
  await sample(app, window, 'B enter2', 3000)
  if (await window.getByTestId('artifact-fullscreen').count()) await exitByButton(window)
  await sample(app, window, 'B exit2', 2000)
})

test('fsdiag2 C: the second one left with Escape (the light round)', async ({ launch }) => {
  const { app, window } = await launch()
  await openDoc(app, window)
  await enter(window)
  await sample(app, window, 'C enter1', 2000)
  await window.keyboard.press('Escape')
  await sample(app, window, 'C esc1', 2000)
  await enter(window)
  await sample(app, window, 'C enter2', 3000)
})
