/**
 * Background running (issue #77): tray / menu-bar icon, launch at login, and
 * scheduled automations that keep firing with the window closed.
 *
 * Covers checklist row CW-67 ("Keep running in the background (app open,
 * computer awake)").
 *
 * The OS tray icon itself cannot be clicked from Playwright, so the tests click
 * its menu items through the handle the main process exposes for tests
 * (`globalThis.__nexgileTray`), which runs the same click handlers.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ElectronApplication } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { enterWithoutConnection } from './support/setup'
import { isWritten } from './support/files'

// Scheduled script automations run with this runtime (the test runner's own
// JavaScript runtime), so the test needs no Bun/Node on the PATH of the app.
process.env.NEXGILE_NODE = process.execPath

interface TrayMenuItemSnapshot { id: string; label: string; checked: boolean; enabled: boolean }

/** The bits of Electron's Menu / MenuItem the tests use (e2e code has no Electron types). */
interface TrayMenuItem extends TrayMenuItemSnapshot { click(): void }
interface TrayMenu { items: TrayMenuItem[]; getMenuItemById(id: string): TrayMenuItem | null }
interface TrayHandle { refresh(): void; getMenu(): TrayMenu | null }

/** The tray menu as it stands, read in the main process. */
function trayMenu(app: ElectronApplication): Promise<TrayMenuItemSnapshot[] | null> {
  return app.evaluate(() => {
    const handle = (globalThis as { __nexgileTray?: TrayHandle }).__nexgileTray
    if (!handle) return null
    handle.refresh()
    const menu = handle.getMenu()
    if (!menu) return null
    return menu.items.filter(item => item.id).map(item => ({ id: item.id, label: item.label, checked: item.checked, enabled: item.enabled }))
  })
}

/** Click a tray menu item, as the user would from the menu bar / system tray. */
async function clickTrayItem(app: ElectronApplication, id: string): Promise<void> {
  await app.evaluate((_electron, itemId) => {
    const handle = (globalThis as { __nexgileTray?: TrayHandle }).__nexgileTray
    const item = handle?.getMenu()?.getMenuItemById(itemId)
    if (!item) throw new Error(`tray menu item ${itemId} not found`)
    // MenuItem.click() flips a checkbox itself, as a real click does.
    item.click()
  }, id)
}

const visibleWindowCount = (app: ElectronApplication) =>
  app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().filter(w => !w.isDestroyed() && w.isVisible()).length)

function workspaceRoot(configDir: string): string {
  const config = JSON.parse(readFileSync(join(configDir, 'config.json'), 'utf-8')) as { workspaces: { rootPath: string }[] }
  return config.workspaces[0]!.rootPath
}

function readJson(path: string): Record<string, unknown> {
  return JSON.parse(readFileSync(path, 'utf-8')) as Record<string, unknown>
}

test.describe('background running (CW-67)', () => {
  test('keeps running with the window closed, fires a scheduled automation, and reopens from the tray', async ({ launch, profile }) => {
    test.setTimeout(300_000)

    // First launch: set up the default workspace, then quit.
    const first = await launch()
    await enterWithoutConnection(first.window)
    await expect(first.window.getByRole('button', { name: 'Select Workspace' })).toContainText('My Workspace')
    await first.app.close()

    // A scheduled automation that runs every minute and records each run.
    const root = workspaceRoot(profile.configDir)
    const marker = join(profile.home, 'scheduled-runs.txt')
    mkdirSync(join(root, 'scripts'), { recursive: true })
    writeFileSync(join(root, 'scripts', 'record-run.cjs'),
      "require('fs').appendFileSync(process.argv[2], new Date().toISOString() + '\\n')\n")
    writeFileSync(join(root, 'automations.json'), JSON.stringify({
      version: 2,
      automations: {
        SchedulerTick: [{
          name: 'Record a run',
          cron: '* * * * *',
          actions: [{ type: 'script', script: 'scripts/record-run.cjs', runtime: 'node', args: [marker] }],
        }],
      },
    }, null, 2))

    const { app, window, pageErrors } = await launch()
    await expect(window.getByRole('button', { name: 'Select Workspace' })).toContainText('My Workspace')

    // The tray menu: open window, new session, status, pause schedules, quit.
    await expect.poll(async () => (await trayMenu(app))?.map(item => item.id)).toEqual(expect.arrayContaining([
      'tray-open-window', 'tray-new-session', 'tray-running-status', 'tray-schedule-status', 'tray-pause-schedules', 'tray-quit',
    ]))
    await expect.poll(async () => (await trayMenu(app))?.find(item => item.id === 'tray-schedule-status')?.label)
      .toBe('1 scheduled automation')
    expect((await trayMenu(app))?.find(item => item.id === 'tray-running-status')?.label).toBe('No sessions running')
    expect((await trayMenu(app))?.find(item => item.id === 'tray-next-run')?.label).toMatch(/^Next run: /)
    expect(pageErrors).toEqual([])

    // Close the window the way the user does (the window's close button).
    await app.evaluate(({ BrowserWindow }) => { for (const w of BrowserWindow.getAllWindows()) w.close() })
    await expect.poll(() => visibleWindowCount(app), { timeout: 15_000 }).toBe(0)

    // The app keeps running in the tray, and the scheduler keeps firing.
    expect(app.process().exitCode).toBeNull()
    await expect.poll(() => existsSync(marker), { timeout: 90_000, intervals: [1_000] }).toBe(true)
    expect(app.process().exitCode).toBeNull()
    expect(await visibleWindowCount(app)).toBe(0)
    // The run is written to the history after the script has ended, so a moment after its file is there.
    const history = join(root, 'automations-history.jsonl')
    await expect.poll(() => existsSync(history) ? readFileSync(history, 'utf-8') : '').toContain('"ok":true')

    // "Open Nexgile Code" in the tray brings the window back.
    const reopened = app.waitForEvent('window')
    await clickTrayItem(app, 'tray-open-window')
    const window2 = await reopened
    await window2.waitForLoadState('domcontentloaded')
    await expect(window2.getByRole('button', { name: 'Select Workspace' })).toContainText('My Workspace')
    await expect.poll(() => visibleWindowCount(app)).toBe(1)

    // "Pause Schedules" in the tray pauses scheduled automations and is saved.
    await clickTrayItem(app, 'tray-pause-schedules')
    await expect.poll(async () => (await trayMenu(app))?.find(item => item.id === 'tray-pause-schedules')?.checked).toBe(true)
    expect((await trayMenu(app))?.find(item => item.id === 'tray-schedule-status')?.label).toBe('Scheduled automations paused')
    expect(readJson(join(profile.configDir, 'config.json')).schedulesPaused).toBe(true)
    const runsWhenPaused = readFileSync(marker, 'utf-8').trim().split('\n').length
    // No run in the next full minute while paused.
    await window2.waitForTimeout(65_000)
    expect(readFileSync(marker, 'utf-8').trim().split('\n').length).toBe(runsWhenPaused)
  })

  test('"New Session" in the tray opens the window on a new session while the app runs in the background', async ({ launch }) => {
    const { app, window } = await launch()
    await enterWithoutConnection(window)
    await expect(window.getByText('No sessions yet')).toBeVisible()

    await app.evaluate(({ BrowserWindow }) => { for (const w of BrowserWindow.getAllWindows()) w.close() })
    await expect.poll(() => visibleWindowCount(app), { timeout: 15_000 }).toBe(0)
    expect(app.process().exitCode).toBeNull()

    const reopened = app.waitForEvent('window')
    await clickTrayItem(app, 'tray-new-session')
    const window2 = await reopened
    await window2.waitForLoadState('domcontentloaded')
    await expect(window2.getByText('No sessions yet')).toBeHidden()
    await expect(window2.locator('[contenteditable="true"]').first()).toBeVisible()
  })

  test('settings turn on launch at login and background running; keep awake still works', async ({ launch, profile }) => {
    const { app, window, pageErrors } = await launch()
    await enterWithoutConnection(window)
    await expect(window.getByRole('button', { name: 'Select Workspace' })).toContainText('My Workspace')

    await window.getByRole('button', { name: 'Settings' }).first().click()
    await window.getByRole('navigation', { name: 'Settings' }).getByRole('button', { name: 'App', exact: true }).click()

    const launchAtLogin = window.getByRole('switch', { name: /Open at login/ })
    const keepRunning = window.getByRole('switch', { name: /Keep running in the background/ })
    const keepAwake = window.getByRole('switch', { name: /Keep screen awake/ })
    await expect(launchAtLogin).toHaveAttribute('aria-checked', 'false')
    await expect(keepRunning).toHaveAttribute('aria-checked', 'true')

    // Launch at login: on Linux an XDG autostart entry that starts the app with the login flag.
    await launchAtLogin.click()
    await expect(launchAtLogin).toHaveAttribute('aria-checked', 'true')
    if (process.platform === 'linux') {
      const entry = join(profile.home, '.config', 'autostart', 'nexgile-code.desktop')
      await expect.poll(() => isWritten(entry)).toBe(true)
      expect(readFileSync(entry, 'utf-8')).toMatch(/^Exec=.*--launched-at-login$/m)
      await launchAtLogin.click()
      await expect(launchAtLogin).toHaveAttribute('aria-checked', 'false')
      await expect.poll(() => existsSync(entry)).toBe(false)
    } else {
      // Windows matches its Run entry by program and arguments, and the app adds a launch flag:
      // ask whether this program starts at login at all (openAtLogin compares the arguments too).
      const loginState = () => app.evaluate(({ app: electronApp }) => {
        const settings = electronApp.getLoginItemSettings()
        return process.platform === 'win32' ? settings.executableWillLaunchAtLogin : settings.openAtLogin
      })
      await expect.poll(loginState).toBe(true)
      await launchAtLogin.click()
      await expect(launchAtLogin).toHaveAttribute('aria-checked', 'false')
      await expect.poll(loginState).toBe(false)
    }

    // Background running off: saved, and closing the last window would quit (Windows/Linux).
    await keepRunning.click()
    await expect(keepRunning).toHaveAttribute('aria-checked', 'false')
    await expect.poll(() => readJson(join(profile.configDir, 'config.json')).keepRunningInBackground).toBe(false)
    await keepRunning.click()
    await expect.poll(() => readJson(join(profile.configDir, 'config.json')).keepRunningInBackground).toBe(true)

    // The existing "Keep screen awake" setting still saves.
    await keepAwake.click()
    await expect(keepAwake).toHaveAttribute('aria-checked', 'true')
    await expect.poll(() => readJson(join(profile.configDir, 'config.json')).keepAwakeWhileRunning).toBe(true)

    expect(pageErrors).toEqual([])
  })

  test('with background running off, closing the window quits the app (Windows, Linux)', async ({ launch }) => {
    test.skip(process.platform === 'darwin', 'macOS apps stay open without windows by convention')
    const { app, window } = await launch()
    await enterWithoutConnection(window)
    await expect(window.getByRole('button', { name: 'Select Workspace' })).toContainText('My Workspace')
    await window.evaluate(() => (window as unknown as { electronAPI: { setBackgroundSettings(patch: object): Promise<unknown> } })
      .electronAPI.setBackgroundSettings({ keepRunningInBackground: false }))

    const exited = new Promise<number | null>(resolve => app.process().once('exit', code => resolve(code)))
    await app.evaluate(({ BrowserWindow }) => { for (const w of BrowserWindow.getAllWindows()) w.close() })
    expect(await exited).toBe(0)
  })
})
