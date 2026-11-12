/**
 * Output panel, log export and in-task update status (#87).
 *
 * - KR-117: MCP server logs (connection lifecycle and a stdio server's stderr)
 *   and hook logs show in the Output panel.
 * - KR-133: "Export logs" writes a debug zip; the log folders are listed;
 *   Toggle Developer Tools and What's New are still in the menus.
 * - CW-22: the first launch after an update shows the update status inside the
 *   task, not only in Settings.
 */
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { unzipSync, strFromU8 } from 'fflate'
import { expect, test } from './support/fixtures'
import { REPO_ROOT, breakKnownFolders } from './support/app'
import { startFakeLlmServer, type FakeLlmServer } from './support/fake-llm-server'
import { completeOnboardingWithFakeLlm, openCustomizeEntry, sendPrompt, transcriptMessage } from './support/setup'

const REPLY = 'Logs please.'
const STDERR_FIXTURE = join(REPO_ROOT, 'packages', 'shared', 'src', 'mcp', '__tests__', 'fixtures', 'mcp-server-stderr.mjs')

let llm: FakeLlmServer

test.beforeEach(async () => {
  llm = await startFakeLlmServer({ reply: REPLY })
})

test.afterEach(async () => {
  await llm.close()
})

function workspaceRoot(configDir: string): string {
  const config = JSON.parse(readFileSync(join(configDir, 'config.json'), 'utf-8')) as { workspaces: Array<{ rootPath: string }> }
  return config.workspaces[0]!.rootPath
}

/** A local (stdio) MCP source that writes to stderr. */
function addNoisySource(root: string): void {
  const dir = join(root, 'sources', 'noisy')
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'config.json'), JSON.stringify({
    id: 'noisy_1', name: 'Noisy', slug: 'noisy', enabled: true, provider: 'noisy', type: 'mcp',
    mcp: { transport: 'stdio', command: 'node', args: [STDERR_FIXTURE], authType: 'none' },
    connectionStatus: 'connected',
  }, null, 2))
}

/** An automation with a webhook to the fake server ("Run Test" in its menu runs it). */
function addWebhookAutomation(root: string, url: string): void {
  writeFileSync(join(root, 'automations.json'), JSON.stringify({
    version: 2,
    automations: {
      LabelAdd: [{ id: 'a1b2c3', name: 'Ping webhook', actions: [{ type: 'webhook', url, method: 'POST' }] }],
    },
  }, null, 2))
}

test('KR-117: MCP server logs and hook runs show in the Output panel', async ({ launch, profile }) => {
  const { window, pageErrors } = await launch()
  await completeOnboardingWithFakeLlm(window, llm)
  const root = workspaceRoot(profile.configDir)
  addNoisySource(root)
  addWebhookAutomation(root, `${llm.baseUrl}/hook`)

  // A chat with the source turned on starts the MCP server
  await window.getByRole('button', { name: 'Choose Sources' }).click()
  await window.getByText('Noisy', { exact: true }).click()
  await window.getByRole('textbox', { name: 'Search sources...' }).press('Escape')
  await expect(window.getByRole('textbox', { name: 'Search sources...' })).toBeHidden()
  await sendPrompt(window, 'Start the noisy source')
  await expect(transcriptMessage(window, REPLY)).toBeVisible({ timeout: 90_000 })

  // Output panel: View/Help → Output, ⌘⇧U / Ctrl+Shift+U
  await window.keyboard.press(process.platform === 'darwin' ? 'Meta+Shift+U' : 'Control+Shift+U')
  const log = window.getByRole('log', { name: 'MCP servers log' })
  await expect(log).toBeVisible()
  await expect(log).toContainText('[noisy]')
  await expect(log).toContainText('Connecting (stdio:')
  await expect(log).toContainText('[stderr] stderr-fixture: starting up', { timeout: 30_000 })
  await expect(log).toContainText(/Connected in \d+ ms: 1 tools/)
  // Credential-looking values are redacted before they are shown
  await expect(log).toContainText('api_key=[REDACTED]')
  await expect(log).not.toContainText('fixture-secret-123')

  // Filter by text
  await window.getByRole('searchbox', { name: 'Filter' }).fill('starting up')
  await expect(log.locator('div')).toHaveCount(1)
  await window.getByRole('searchbox', { name: 'Filter' }).fill('')
  // Settings opens as a dialog over the app
  await window.getByRole('dialog').getByRole('button', { name: 'Close', exact: true }).click()

  // Hooks: run an automation, its result is logged live in the Hooks channel
  await openCustomizeEntry(window, 'Automations')
  await window.getByText('Ping webhook').first().click()
  await expect(window.getByRole('heading', { name: 'Ping webhook', level: 2 })).toBeVisible()
  await window.getByRole('button', { name: 'More' }).last().click()
  await window.getByRole('menuitem', { name: 'Run Test' }).click()
  await window.keyboard.press(process.platform === 'darwin' ? 'Meta+Shift+U' : 'Control+Shift+U')
  await window.getByRole('radio', { name: 'Hooks' }).click()
  const hooksLog = window.getByRole('log', { name: 'Hooks log' })
  await expect(hooksLog).toContainText('[automation a1b2c3')
  await expect(hooksLog).toContainText(`Webhook POST ${llm.baseUrl}/hook →`)

  // The lines are also on disk, for the next launch and the debug zip
  const logsDir = join(profile.configDir, 'logs')
  await expect.poll(() => existsSync(join(logsDir, 'output-mcp.log')) && readFileSync(join(logsDir, 'output-mcp.log'), 'utf-8')).toContain('stderr-fixture')
  await expect.poll(() => existsSync(join(logsDir, 'output-hooks.log')) && readFileSync(join(logsDir, 'output-hooks.log'), 'utf-8')).toContain('Webhook POST')

  expect(pageErrors).toEqual([])
})

test('KR-133: Export logs writes a debug zip and the log folders are listed', async ({ launch, profile }) => {
  const { app, window, pageErrors } = await launch()
  await completeOnboardingWithFakeLlm(window, llm)
  // Windows can fail to resolve Downloads (Electron's getPath throws): the zip goes to <home>/Downloads.
  await breakKnownFolders(app)

  await window.keyboard.press(process.platform === 'darwin' ? 'Meta+Shift+U' : 'Control+Shift+U')
  await expect(window.getByText('Logs folder', { exact: true })).toBeVisible()
  await expect(window.getByText(join(profile.configDir, 'logs'))).toBeVisible()

  await window.getByRole('button', { name: 'Export logs' }).click()
  await expect(window.getByText('Logs exported')).toBeVisible()

  // The toast names the zip, saved in the Downloads folder
  const zipPath = (await window.getByText(/nexgile-code-logs-\d{8}-\d{6}\.zip$/).textContent())!.trim()
  expect(basename(dirname(zipPath))).toBe('Downloads')
  // In the test's home, never the real user's Downloads
  expect(dirname(dirname(zipPath))).toBe(profile.home)
  expect(existsSync(zipPath)).toBe(true)
  const files = unzipSync(readFileSync(zipPath))
  expect(Object.keys(files)).toContain('system-info.json')
  expect(Object.keys(files)).toContain('README.txt')
  expect(Object.keys(files).some(f => f.startsWith('app-logs/main'))).toBe(true)
  const info = JSON.parse(strFromU8(files['system-info.json']!))
  expect(info.app.version).toMatch(/^\d+\.\d+\.\d+/)
  expect(info.workspaces).toHaveLength(1)

  await window.getByRole('dialog').getByRole('button', { name: 'Close', exact: true }).click()

  // Help menu (the app logo menu on Windows and Linux): Output, logs, DevTools; What's New in More
  await window.getByRole('button', { name: 'Nexgile Code menu' }).click()
  await window.getByRole('menuitem', { name: 'Help' }).click()
  await expect(window.getByRole('menuitem', { name: /^Output/ })).toBeVisible()
  await expect(window.getByRole('menuitem', { name: 'Open Logs Folder' })).toBeVisible()
  await expect(window.getByRole('menuitem', { name: 'Export Logs…' })).toBeVisible()
  await expect(window.getByRole('menuitem', { name: /Toggle DevTools/ })).toBeVisible()
  await window.keyboard.press('Escape')
  await window.keyboard.press('Escape')

  expect(pageErrors).toEqual([])
})

test('KR-133: Export logs says when the zip cannot be written (QA 2026-11-10 item 9)', async ({ launch, profile }) => {
  const { app, window, pageErrors } = await launch()
  await completeOnboardingWithFakeLlm(window, llm)
  // Downloads can't be resolved and the fallback <home>/Downloads is a file: nowhere to write the zip
  await breakKnownFolders(app)
  mkdirSync(profile.home, { recursive: true })
  rmSync(join(profile.home, 'Downloads'), { recursive: true, force: true })
  writeFileSync(join(profile.home, 'Downloads'), 'not a folder')

  // Output panel button
  await window.keyboard.press(process.platform === 'darwin' ? 'Meta+Shift+U' : 'Control+Shift+U')
  await window.getByRole('button', { name: 'Export logs' }).click()
  await expect(window.getByText('Could not export logs').first()).toBeVisible()
  await expect(window.getByRole('button', { name: 'Export logs' })).toBeEnabled()
  // The reason stays on the row after the toast has gone
  await expect(window.getByTestId('export-logs-error')).toContainText(/Could not export logs: .*Downloads/)
  await window.getByRole('dialog').getByRole('button', { name: 'Close', exact: true }).click()

  // Help > Export Logs… in the app menu
  await window.getByRole('button', { name: 'Nexgile Code menu' }).click()
  await window.getByRole('menuitem', { name: 'Help' }).click()
  await window.getByRole('menuitem', { name: 'Export Logs…' }).click()
  await expect(window.getByText('Could not export logs')).not.toHaveCount(0)

  // Help > Export Logs… in the macOS menu bar (the only platform with a native menu) shows an error dialog
  if (process.platform === 'darwin') await checkNativeMenuExportError(app)

  expect(pageErrors).toEqual([])
})

async function checkNativeMenuExportError(app: import('@playwright/test').ElectronApplication): Promise<void> {
  await app.evaluate(({ dialog }) => {
    ;(globalThis as any).__shownErrors = []
    dialog.showMessageBox = (async (...args: unknown[]) => {
      const options = args.find(a => a && typeof a === 'object' && 'message' in (a as object)) as { message: string; detail?: string }
      ;(globalThis as any).__shownErrors.push(`${options.message}: ${options.detail ?? ''}`)
      return { response: 0, checkboxChecked: false }
    }) as typeof dialog.showMessageBox
  })
  await app.evaluate(({ Menu }) => {
    const find = (items: Electron.MenuItem[]): Electron.MenuItem | undefined => {
      for (const item of items) {
        if (item.label === 'Export Logs…') return item
        const inner = item.submenu ? find(item.submenu.items) : undefined
        if (inner) return inner
      }
      return undefined
    }
    const item = find(Menu.getApplicationMenu()?.items ?? [])
    if (!item) throw new Error('no Export Logs… item in the application menu')
    item.click()
  })
  await expect.poll(() => app.evaluate(() => (globalThis as any).__shownErrors as string[])).toEqual([
    expect.stringMatching(/^Could not export logs: .+/),
  ])
}

test('CW-22: the first launch after an update shows the update status inside the task', async ({ launch, profile }) => {
  const first = await launch()
  await completeOnboardingWithFakeLlm(first.window, llm)
  await sendPrompt(first.window, 'Hello before the update')
  await expect(transcriptMessage(first.window, REPLY)).toBeVisible({ timeout: 90_000 })
  await first.app.close()

  // Pretend the previous launch was an older version
  const configPath = join(profile.configDir, 'config.json')
  const config = JSON.parse(readFileSync(configPath, 'utf-8'))
  expect(config.lastLaunchedVersion).toMatch(/^\d+\.\d+\.\d+/)
  const currentVersion = config.lastLaunchedVersion as string
  config.lastLaunchedVersion = '0.0.1'
  writeFileSync(configPath, JSON.stringify(config, null, 2))

  const second = await launch()
  const { window } = second
  await window.getByRole('button', { name: REPLY }).first().click()
  const status = window.getByRole('status', { name: 'App update status' })
  await expect(status).toContainText(`Updated to ${currentVersion}`)
  await expect(status.getByRole('button', { name: "What's New" })).toBeVisible()
  await status.getByRole('button', { name: 'Dismiss' }).click()
  await expect(status).toBeHidden()
  await expect.poll(() => JSON.parse(readFileSync(configPath, 'utf-8')).lastLaunchedVersion).toBe(currentVersion)
  expect(second.pageErrors).toEqual([])
})
