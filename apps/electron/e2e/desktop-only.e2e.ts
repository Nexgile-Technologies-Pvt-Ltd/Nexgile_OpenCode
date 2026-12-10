/**
 * Issue #7: Nexgile Code is a desktop app only. No remote-server workspaces,
 * no server mode, no Telegram / WhatsApp / Lark messaging surface.
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from './support/fixtures'
import { startFakeLlmServer, type FakeLlmServer } from './support/fake-llm-server'
import { sendMessage, setUpCustomEndpoint } from './support/custom-endpoint'

const REPLY = 'Desktop-only reply from the fake model.'

let llm: FakeLlmServer

/** Text of every electron-log main.log under `dirs` (the app writes it under its userData folder). */
function mainLogFiles(dirs: string[]): string {
  const out: string[] = []
  const walk = (dir: string) => {
    if (!existsSync(dir)) return
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name)
      if (entry.isDirectory()) walk(full)
      else if (entry.name === 'main.log') out.push(readFileSync(full, 'utf-8'))
    }
  }
  dirs.forEach(walk)
  return out.join('\n')
}

test.beforeEach(async () => {
  llm = await startFakeLlmServer({ reply: REPLY, model: 'fake-model' })
})

test.afterEach(async () => {
  await llm.close()
})

test('shows no remote-server, server-mode or messaging surface', async ({ launch }) => {
  const { window, pageErrors } = await launch()
  await setUpCustomEndpoint(window, llm.baseUrl)

  // Settings: no Messaging or Server page
  await window.getByRole('button', { name: 'Settings' }).first().click()
  const nav = window.getByRole('dialog').getByRole('navigation', { name: 'Settings' })
  await expect(nav.getByRole('button', { name: 'App', exact: true })).toBeVisible()
  await expect(nav.getByRole('button', { name: 'Messaging', exact: true })).toHaveCount(0)
  await expect(nav.getByRole('button', { name: 'Server', exact: true })).toHaveCount(0)
  // Settings > App: no switch for remote agents (there are none)
  await nav.getByRole('button', { name: 'App', exact: true }).click()
  await expect(window.getByRole('dialog').getByText('Keep screen awake', { exact: true })).toBeVisible()
  await expect(window.getByRole('dialog').getByText(/remote agents|remote-server/i)).toHaveCount(0)
  await window.getByRole('dialog').getByRole('button', { name: 'Close' }).click()
  await expect(window.getByRole('dialog')).toBeHidden()

  // Session menu: no "Connect Messaging"
  await sendMessage(window, 'Hello from the desktop-only test')
  await expect(window.getByRole('paragraph').filter({ hasText: REPLY }).first()).toBeVisible()
  await window.locator('[data-session-id]').first().click({ button: 'right' })
  await expect(window.getByRole('menuitem', { name: 'Export as HTML…' })).toBeVisible()
  await expect(window.getByRole('menuitem', { name: /Messaging|Telegram|WhatsApp|Lark/i })).toHaveCount(0)
  // Escape closes the menu (pressed again if the first one went unanswered, seen once in a full run)
  await expect(async () => {
    await window.keyboard.press('Escape')
    await expect(window.getByRole('menu')).toHaveCount(0, { timeout: 2_000 })
  }).toPass({ timeout: 15_000 })

  // Add Workspace: "Create new", "Open folder" and (HND-05) "Open a cloud workspace" from Nexgile Cloud, never a server
  await window.getByRole('button', { name: 'Select Workspace' }).first().click()
  await window.getByRole('menuitem', { name: 'Add Workspace…' }).click()
  await expect(window.getByRole('button', { name: /^Create new/ })).toBeVisible()
  await expect(window.getByRole('button', { name: /^Open folder/ })).toBeVisible()
  await expect(window.getByRole('button', { name: /^Open a cloud workspace/ })).toBeVisible()
  await expect(window.getByText('Connect to remote server')).toHaveCount(0)
  await expect(window.getByText(/remote/i)).toHaveCount(0)

  expect(pageErrors).toEqual([])
})

test('clears a remote-server workspace and old server-mode settings on startup', async ({ launch, profile }) => {
  const first = await launch()
  await setUpCustomEndpoint(first.window, llm.baseUrl)
  await first.app.close()

  // Settings an older build could have left behind
  const configPath = join(profile.configDir, 'config.json')
  const config = JSON.parse(readFileSync(configPath, 'utf-8'))
  const localIds = config.workspaces.map((w: { id: string }) => w.id)
  config.workspaces.push({
    id: 'ws-remote-e2e',
    name: 'Old Remote Workspace',
    rootPath: join(profile.configDir, 'workspaces', 'old-remote'),
    createdAt: Date.now(),
    remoteServer: { url: 'wss://example.invalid:9100', token: 'remote-token', remoteWorkspaceId: 'r1' },
  })
  config.activeWorkspaceId = 'ws-remote-e2e'
  config.serverConfig = { enabled: true, host: '0.0.0.0', port: 9100, token: 'server-token' }
  config.allowRemoteEvaluate = true
  writeFileSync(configPath, JSON.stringify(config, null, 2))

  const { window, pageErrors } = await launch()
  await expect(window.getByRole('button', { name: 'Send message' })).toBeVisible()

  const after = JSON.parse(readFileSync(configPath, 'utf-8'))
  expect(after.workspaces.map((w: { id: string }) => w.id)).toEqual(localIds)
  expect(localIds).toContain(after.activeWorkspaceId)
  expect('serverConfig' in after).toBe(false)
  expect('allowRemoteEvaluate' in after).toBe(false)

  const backupPath = join(profile.configDir, 'removed-remote-workspaces.json')
  expect(existsSync(backupPath)).toBe(true)
  const backup = JSON.parse(readFileSync(backupPath, 'utf-8'))
  expect(backup.map((w: { id: string }) => w.id)).toEqual(['ws-remote-e2e'])
  await expect
    .poll(() => mainLogFiles([profile.userDataDir, profile.configDir, profile.home]))
    .toContain('Removed 1 remote-server workspace(s)')

  // The workspace list in the app no longer offers it
  await window.getByRole('button', { name: 'Select Workspace' }).first().click()
  await expect(window.getByRole('menuitem', { name: 'Add Workspace…' })).toBeVisible()
  await expect(window.getByRole('menuitem', { name: /Old Remote Workspace/ })).toHaveCount(0)
  await window.keyboard.press('Escape')

  expect(pageErrors).toEqual([])
})
