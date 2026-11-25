/**
 * Approved-variable list for `${VAR}` expansion in MCP config (issue #17, KR-113).
 *
 * A stdio MCP source refers to `${HOME}` (on the default approved list) and to `${KR113_SECRET}`
 * (not approved). Only HOME expands. The user is told why: a warning on the source's page with an
 * Approve button, the Output panel's MCP log, and the agent's source context and `source_test`
 * result. Settings > Permissions > MCP config variables shows and edits the list.
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { sendMessage, setUpCustomEndpoint, visible } from './support/custom-endpoint'
import { closeSettings, openSettingsPage } from './support/settings-dialog'
import { openCustomizeEntry } from './support/setup'
import { startToolCallLlmServer, type ToolCallLlmServer } from './support/tool-call-llm-server'
import { writeEnvReportMcpServer } from './support/env-report-mcp-server'

const SECRET = 'kr113-s3cret-value'
const ENV = { KR113_SECRET: SECRET }

let llm: ToolCallLlmServer
let folder: string

test.beforeEach(async () => {
  folder = mkdtempSync(join(tmpdir(), 'nexgile-mcp-env-'))
  llm = await startToolCallLlmServer({
    rules: [{ match: 'test the envcheck source', tool: 'mcp__session__source_test', arguments: { sourceSlug: 'envcheck', autoEnable: false } }],
  })
})

test.afterEach(async () => {
  await llm.close()
  rmSync(folder, { recursive: true, force: true })
})

function readConfig(configDir: string): { workspaces: Array<{ rootPath: string }>; mcpApprovedEnvVars?: string[] } {
  return JSON.parse(readFileSync(join(configDir, 'config.json'), 'utf-8'))
}

function addEnvSource(root: string): string {
  const dir = join(root, 'sources', 'envcheck')
  mkdirSync(dir, { recursive: true })
  const configFile = join(dir, 'config.json')
  writeFileSync(configFile, JSON.stringify({
    id: 'envcheck_1', slug: 'envcheck', name: 'Env check', type: 'mcp', provider: 'fake', enabled: true,
    mcp: {
      transport: 'stdio',
      command: 'node',
      args: [writeEnvReportMcpServer(folder), '--home=${HOME}'],
      env: { KR113_TOKEN: '${KR113_SECRET}', KR113_DATA: '${HOME}/data' },
      authType: 'none',
    },
    connectionStatus: 'connected',
  }, null, 2))
  return configFile
}

async function openSource(window: Page, name: string): Promise<void> {
  await openCustomizeEntry(window, 'Sources')
  await window.getByText(name, { exact: true }).first().click()
  await expect(window.getByRole('heading', { name, level: 2 })).toBeVisible()
}

test('KR-113: only approved variables expand in MCP config, and the user and agent are told why', async ({ launch, profile }) => {
  const first = await launch({ env: ENV })
  await setUpCustomEndpoint(first.window, llm.baseUrl)
  await first.app.close()
  const sourceConfig = addEnvSource(readConfig(profile.configDir).workspaces[0]!.rootPath)

  const { window, pageErrors } = await launch({ env: ENV })

  // Agent: with the source on in a chat, its context names the reference, and source_test says it
  await window.getByRole('button', { name: 'Choose Sources' }).click()
  await window.getByText('Env check', { exact: true }).click()
  // Escape closes the list right after a click on a source, wherever focus is
  await window.keyboard.press('Escape')
  await expect(window.getByRole('textbox', { name: 'Search sources...' })).toBeHidden()
  await sendMessage(window, 'please test the envcheck source')
  // (the chat shows the first 400 characters of the tool result; the model got all of it)
  await expect(visible(window.getByText(/TOOL RESULT: /))).toBeVisible({ timeout: 90_000 })
  expect(llm.toolResults.join('\n')).toContain('⚠ Source "envcheck" refers to ${KR113_SECRET} (env.KR113_TOKEN), which is not on the approved list for MCP config variables')
  expect(llm.toolResults.join('\n')).toContain('approve KR113_SECRET in Settings > Permissions > MCP config variables')
  expect(llm.toolResults.join('\n')).not.toContain(SECRET)
  const prompts = JSON.stringify(llm.requests)
  expect(prompts).toContain('status=\\"unapproved_variable\\"')
  expect(prompts).not.toContain(SECRET)

  // Logs: the Output panel's MCP channel (on disk too) names the variable to approve
  const mcpLog = join(profile.configDir, 'logs', 'output-mcp.log')
  const logLines = () => existsSync(mcpLog)
    ? readFileSync(mcpLog, 'utf-8').trim().split('\n').map((line) => JSON.parse(line) as { level: string; source: string; message: string })
    : []
  await expect.poll(() => logLines().find((l) => l.source === 'envcheck' && l.level === 'warn')?.message, { timeout: 30_000 })
    .toContain('Source "envcheck" refers to ${KR113_SECRET} (env.KR113_TOKEN), which is not on the approved list')
  expect(JSON.stringify(logLines())).not.toContain(SECRET)

  // Source page: a warning names the variable and field; the server got the literal text, HOME expanded
  await openSource(window, 'Env check')
  const warning = window.getByTestId('mcp-env-warning')
  await expect(warning).toContainText("Some variables in this server's config were not expanded")
  await expect(warning).toContainText('${KR113_SECRET} (env.KR113_TOKEN)')
  await expect(warning).not.toContainText('HOME')
  await expect(window.getByText(`token=\${KR113_SECRET} data=${profile.home}/data arg=--home=${profile.home}`)).toBeVisible({ timeout: 30_000 })

  // Approve it: saved to config.json, the warning goes, and the server now gets the value
  await warning.getByRole('button', { name: 'Approve KR113_SECRET' }).click()
  await expect(warning).toBeHidden()
  await expect(window.getByText(`token=${SECRET} data=${profile.home}/data`)).toBeVisible({ timeout: 30_000 })
  const approved = readConfig(profile.configDir).mcpApprovedEnvVars!
  expect(approved).toContain('KR113_SECRET')
  expect(approved).toContain('HOME')
  // The source's config.json still holds the reference, never the value
  expect(readFileSync(sourceConfig, 'utf-8')).toContain('"KR113_TOKEN": "${KR113_SECRET}"')

  // Settings: view and edit the list
  await openSettingsPage(window, 'Permissions')
  await window.getByRole('tab', { name: 'Global permissions', exact: true }).click()
  const list = window.getByRole('list', { name: 'Approved variables' })
  const input = window.getByRole('textbox', { name: 'Variable name', exact: true })
  const remove = (name: string) => list.getByRole('button', { name: `Remove ${name}`, exact: true })
  await remove('KR113_SECRET').click()
  await expect(remove('KR113_SECRET')).toHaveCount(0)
  await input.fill('1BAD\n*')
  await input.press('Enter')
  await expect(window.getByText(/"1BAD": use a variable name/)).toBeVisible()
  await expect(window.getByText(/"\*": a lone "\*" would approve every variable/)).toBeVisible()
  await expect(window.getByRole('button', { name: 'Save approved variables' })).toBeDisabled()
  await input.fill('KR113_BUILD_*\nhome')
  await input.press('Enter')
  await expect(remove('KR113_BUILD_*')).toBeVisible()
  await expect(remove('HOME')).toHaveCount(1)
  await expect(input).toHaveValue('')
  await window.getByRole('button', { name: 'Reset', exact: true }).click()
  await expect(remove('KR113_SECRET')).toBeVisible()
  await expect(remove('KR113_BUILD_*')).toHaveCount(0)
  await remove('KR113_SECRET').click()
  await input.fill('KR113_BUILD_*')
  await window.getByRole('button', { name: 'Add', exact: true }).click()
  await window.getByRole('button', { name: 'Save approved variables' }).click()
  await expect(window.getByRole('status').filter({ hasText: 'Saved. MCP servers use the new list' })).toBeVisible()
  expect(readConfig(profile.configDir).mcpApprovedEnvVars).not.toContain('KR113_SECRET')
  expect(readConfig(profile.configDir).mcpApprovedEnvVars).toContain('KR113_BUILD_*')
  await closeSettings(window)

  // The source page follows the change: the warning is back
  await expect(warning).toContainText('${KR113_SECRET} (env.KR113_TOKEN)')

  // "Use default list" removes the setting
  await openSettingsPage(window, 'Permissions')
  await window.getByRole('tab', { name: 'Global permissions', exact: true }).click()
  await window.getByRole('button', { name: 'Use default list' }).click()
  await expect.poll(() => 'mcpApprovedEnvVars' in readConfig(profile.configDir)).toBe(false)
  await expect(remove('HOME')).toBeVisible()
  await expect(remove('KR113_BUILD_*')).toHaveCount(0)
  await list.locator('..').screenshot({ path: test.info().outputPath('approved-variable-badges.png') })
  await closeSettings(window)

  expect(pageErrors).toEqual([])
})
