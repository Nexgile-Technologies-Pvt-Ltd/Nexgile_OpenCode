/**
 * Permission rules (issue #13): "Always Deny" on the command prompt is saved and
 * enforced on later runs in every mode (KR-42); Settings → Permissions lists each
 * connector's tools with Always allow / Needs approval / Blocked (CW-35) and offers
 * presets (KR-129), and both take effect in a chat.
 */
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { newChat, sendMessage, setUpCustomEndpoint, visible } from './support/custom-endpoint'
import { closeSettings, openSettingsPage } from './support/settings-dialog'
import { startToolCallLlmServer, type ToolCallLlmServer } from './support/tool-call-llm-server'

let llm: ToolCallLlmServer
let folder: string

test.beforeEach(async () => {
  folder = mkdtempSync(join(tmpdir(), 'nexgile-permission-rules-'))
  llm = await startToolCallLlmServer({
    rules: [
      { match: 'push the branch', tool: 'bash', arguments: { command: 'git push origin main' } },
    ],
  })
})

test.afterEach(async () => {
  await llm.close()
  rmSync(folder, { recursive: true, force: true })
})

async function setMode(window: Page, mode: 'Plan' | 'Manual' | 'Auto' | 'Bypass permissions'): Promise<void> {
  await window.getByRole('button', { name: /^Permissions:/ }).click()
  // The menu's option starts with the level's name (COW-05), as the chip's name ends with it
  await window.getByRole('option', { name: new RegExp(`^${mode}(?![a-z])`) }).click()
  await expect(window.getByRole('button', { name: `Permissions: ${mode}`, exact: true })).toBeVisible()
}

function workspaceRoot(configDir: string): string {
  const config = JSON.parse(readFileSync(join(configDir, 'config.json'), 'utf-8')) as { workspaces: Array<{ rootPath: string }> }
  return config.workspaces[0]!.rootPath
}

test('"Always Deny" saves a rule and later runs are blocked in every mode (KR-42)', async ({ launch, profile }) => {
  const { window, pageErrors } = await launch()
  await setUpCustomEndpoint(window, llm.baseUrl)
  await setMode(window, 'Manual')
  // Settings → Permissions before the rule exists
  await openSettingsPage(window, 'Permissions')
  await expect(window.getByTestId('saved-permission-rules')).toContainText('No saved rules yet', { timeout: 30_000 })
  await closeSettings(window)

  // The command prompt offers Allow, Always Allow, Always Deny and Deny.
  await sendMessage(window, 'please push the branch')
  await expect(visible(window.getByText('Permission required'))).toBeVisible({ timeout: 60_000 })
  await expect(visible(window.getByRole('button', { name: 'Allow', exact: true }))).toBeVisible()
  await expect(visible(window.getByRole('button', { name: 'Deny', exact: true }))).toBeVisible()
  await expect(visible(window.getByText(/"Always Deny" blocks git push \* in this workspace/))).toBeVisible()
  await visible(window.getByTestId('permission-always-deny')).click()
  await expect(window.getByText(/TOOL RESULT: .*denied/i).first()).toBeVisible({ timeout: 60_000 })

  // The rule is saved to the workspace permissions.json.
  const permissionsFile = join(workspaceRoot(profile.configDir), 'permissions.json')
  await expect.poll(() => {
    try {
      return JSON.parse(readFileSync(permissionsFile, 'utf-8')).rules
    } catch {
      return null
    }
  }).toEqual([{ capability: 'shell', match: 'git push *', effect: 'deny' }])

  // Settings → Permissions → Saved rules lists it (Windows QA run, item 11).
  await openSettingsPage(window, 'Permissions')
  const savedRule = window.getByTestId('saved-permission-rule')
  await expect(savedRule).toHaveCount(1, { timeout: 30_000 })
  await expect(savedRule).toContainText('git push *')
  await expect(savedRule).toContainText('Blocked')
  await expect(savedRule).toHaveAttribute('data-effect', 'deny')
  await closeSettings(window)

  // Next run: blocked without a prompt, in Ask and in Execute.
  await sendMessage(window, 'please push the branch again')
  await expect(window.getByText(/TOOL RESULT: .*Blocked by a permission rule: deny shell "git push \*"/).first()).toBeVisible({ timeout: 60_000 })
  await setMode(window, 'Bypass permissions')
  await newChat(window)
  await sendMessage(window, 'please push the branch now')
  await expect(window.getByText(/TOOL RESULT: .*Blocked by a permission rule: deny shell "git push \*"/).first()).toBeVisible({ timeout: 60_000 })
  await expect(window.getByText('Permission required').filter({ visible: true })).toHaveCount(0)

  // Removing it in Settings deletes it from permissions.json, and the command asks again.
  await openSettingsPage(window, 'Permissions')
  await window.getByRole('button', { name: 'Remove rule git push *' }).click()
  await expect(window.getByTestId('saved-permission-rules')).toContainText('No saved rules yet')
  expect(JSON.parse(readFileSync(permissionsFile, 'utf-8')).rules).toEqual([])
  // A change to permissions.json while the page is open shows up without reopening it.
  writeFileSync(permissionsFile, JSON.stringify({ rules: [{ capability: 'shell', match: 'npm publish *', effect: 'ask' }] }, null, 2))
  await expect(window.getByTestId('saved-permission-rule')).toContainText('npm publish *', { timeout: 15_000 })
  await expect(window.getByTestId('saved-permission-rule')).toContainText('Needs approval')
  writeFileSync(permissionsFile, JSON.stringify({ rules: [] }, null, 2))
  await expect(window.getByTestId('saved-permission-rules')).toContainText('No saved rules yet', { timeout: 15_000 })
  await closeSettings(window)
  await setMode(window, 'Manual')
  await newChat(window)
  await sendMessage(window, 'please push the branch once more')
  await expect(visible(window.getByText('Permission required'))).toBeVisible({ timeout: 60_000 })

  expect(pageErrors).toEqual([])
})

/** A minimal MCP server over stdio (newline-delimited JSON-RPC) with three tools. */
function writeFakeMcpServer(dir: string): string {
  const script = join(dir, 'fake-mcp.mjs')
  writeFileSync(script, `
import { createInterface } from 'node:readline'
const tools = ['list_notes', 'create_note', 'delete_note'].map(name => ({ name, description: 'Fake ' + name.replace('_', ' '), inputSchema: { type: 'object', properties: {} } }))
const send = msg => process.stdout.write(JSON.stringify(msg) + '\\n')
createInterface({ input: process.stdin }).on('line', line => {
  let msg
  try { msg = JSON.parse(line) } catch { return }
  if (msg.id === undefined) return
  if (msg.method === 'initialize') send({ jsonrpc: '2.0', id: msg.id, result: { protocolVersion: msg.params?.protocolVersion ?? '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'fake', version: '1.0.0' } } })
  else if (msg.method === 'tools/list') send({ jsonrpc: '2.0', id: msg.id, result: { tools } })
  else if (msg.method === 'tools/call') send({ jsonrpc: '2.0', id: msg.id, result: { content: [{ type: 'text', text: 'ok' }] } })
  else send({ jsonrpc: '2.0', id: msg.id, result: {} })
})
`)
  chmodSync(script, 0o755)
  return script
}

test('Settings lists connector tools with Always allow / Needs approval / Blocked, and presets (CW-35, KR-129)', async ({ launch, profile }) => {
  // First launch creates the workspace; then add a connected stdio MCP source to it.
  const first = await launch()
  await setUpCustomEndpoint(first.window, llm.baseUrl)
  await first.app.close()
  const root = workspaceRoot(profile.configDir)
  const sourceDir = join(root, 'sources', 'notes')
  mkdirSync(sourceDir, { recursive: true })
  writeFileSync(join(sourceDir, 'config.json'), JSON.stringify({
    id: 'notes_1', slug: 'notes', name: 'Notes', type: 'mcp', provider: 'fake', enabled: true,
    mcp: { transport: 'stdio', command: process.execPath.includes('bun') ? 'node' : process.execPath, args: [writeFakeMcpServer(folder)] },
    connectionStatus: 'connected',
  }, null, 2))

  const { window, pageErrors } = await launch()
  await openSettingsPage(window, 'Permissions')

  // Each tool of the connector is listed, following the mode by default.
  const card = window.getByTestId('connector-tools-notes')
  await expect(card.getByText('create_note')).toBeVisible({ timeout: 30_000 })
  await expect(card.getByText('delete_note')).toBeVisible()
  await expect(window.getByTestId('tool-permission-notes-create_note')).toHaveAttribute('data-state', 'default')

  const choose = async (tool: string, label: RegExp) => {
    await window.getByTestId(`tool-permission-notes-${tool}`).getByRole('button').click()
    await window.getByRole('button', { name: label }).last().click()
    await expect(window.getByTestId(`tool-permission-notes-${tool}`).getByRole('button')).toContainText(label)
  }
  await choose('delete_note', /^Blocked/)
  await choose('create_note', /^Needs approval/)
  await choose('list_notes', /^Always allow/)

  const sourceRules = () => JSON.parse(readFileSync(join(sourceDir, 'permissions.json'), 'utf-8')).rules
  expect(sourceRules()).toEqual([
    { capability: 'mcp', match: 'delete_note', effect: 'deny' },
    { capability: 'mcp', match: 'create_note', effect: 'ask' },
    { capability: 'mcp', match: 'list_notes', effect: 'allow' },
  ])

  // Back to the mode's default removes the rule.
  await choose('list_notes', /^Follow permissions/)
  expect(sourceRules()).toHaveLength(2)

  // Presets: pick Balanced, saved to the workspace permissions.json.
  await window.getByTestId('permission-preset').getByRole('button').click()
  await window.getByRole('button', { name: /^Balanced/ }).last().click()
  await expect(window.getByTestId('permission-preset')).toHaveAttribute('data-state', 'balanced')
  expect(JSON.parse(readFileSync(join(root, 'permissions.json'), 'utf-8')).preset).toBe('balanced')

  // The choices survive reopening Settings.
  await closeSettings(window)
  await openSettingsPage(window, 'Permissions')
  await expect(window.getByTestId('tool-permission-notes-delete_note')).toHaveAttribute('data-state', 'deny', { timeout: 30_000 })
  await expect(window.getByTestId('tool-permission-notes-create_note')).toHaveAttribute('data-state', 'ask')
  await expect(window.getByTestId('permission-preset')).toHaveAttribute('data-state', 'balanced')
  await closeSettings(window)

  // The preset applies in a chat: Execute mode now asks before `git push`.
  await setMode(window, 'Bypass permissions')
  await sendMessage(window, 'please push the branch')
  await expect(visible(window.getByText('Permission required'))).toBeVisible({ timeout: 60_000 })
  await expect(visible(window.getByText(/Needs approval \(rule: ask shell "@external"\)/))).toBeVisible()
  await visible(window.getByRole('button', { name: 'Deny', exact: true })).click()
  await expect(window.getByText(/TOOL RESULT: .*denied/i).first()).toBeVisible({ timeout: 60_000 })

  expect(pageErrors).toEqual([])
})
