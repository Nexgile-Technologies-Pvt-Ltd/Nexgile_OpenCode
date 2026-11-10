/**
 * The MCP Servers page (MCP-04, #169).
 *
 * Settings → MCP Servers lists every MCP server with its status, tool count and prompt count,
 * with Start / Retry, the row switch and Delete (with a confirmation dialog), Enable MCP Servers,
 * Edit Global MCP, Edit Folder MCP (the reference's Edit Project MCP: OpenCode calls the working folder a folder) and Refresh MCP Servers.
 *
 * - Turning Enable MCP Servers off removes every MCP tool from the Pi backend (same session, next
 *   message; a forced call never reaches the server) and from the Claude backend.
 * - A server that ran before and is not running now shows "Tools cached; starts on first use".
 *
 * Pi runs against the fake OpenAI-compatible model and Claude against the fake Anthropic API; what
 * the agent was offered is read from the requests they recorded.
 */
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { lastUserText, startFakeLlmServer, toolCallsOnPrompt, type FakeLlmServer, type RecordedRequest } from './support/fake-llm-server'
import { startFakeAnthropicServer, type FakeAnthropicServer } from './support/fake-anthropic-server'
import { sendPrompt, setUpFakeModel, startNewSession } from './support/chat'
import { closeSettings, openSettingsPage } from './support/settings-dialog'

const SCREENSHOTS = process.env.MCP04_SCREENSHOTS
const TOOL = 'mcp__team-db__query'

let llm: FakeLlmServer

test.beforeEach(async () => {
  llm = await startFakeLlmServer({
    reply: 'ok',
    respond: toolCallsOnPrompt({ FORCED_CALL: [{ name: TOOL, arguments: { sql: 'select 1' } }] }),
  })
})

test.afterEach(async () => {
  await llm.close()
})

const readJson = (path: string) => JSON.parse(readFileSync(path, 'utf-8'))

function workspaceRoot(configDir: string): string {
  const dir = join(configDir, 'workspaces')
  return join(dir, readdirSync(dir)[0]!)
}

/** A stdio MCP server with one tool and one prompt that logs each start and call to argv[2]. */
function writeServer(dir: string): string {
  const script = join(dir, 'team-db-mcp.mjs')
  writeFileSync(script, `
import { appendFileSync } from 'node:fs'
import { createInterface } from 'node:readline'
appendFileSync(process.argv[2], 'started\\n')
const tools = [{ name: 'query', description: 'Query the team database', inputSchema: { type: 'object', properties: { sql: { type: 'string' } } } }]
const prompts = [{ name: 'report', description: 'Weekly report' }]
const send = msg => process.stdout.write(JSON.stringify(msg) + '\\n')
createInterface({ input: process.stdin }).on('line', line => {
  let msg
  try { msg = JSON.parse(line) } catch { return }
  if (msg.id === undefined) return
  if (msg.method === 'initialize') send({ jsonrpc: '2.0', id: msg.id, result: { protocolVersion: msg.params?.protocolVersion ?? '2025-06-18', capabilities: { tools: {}, prompts: {} }, serverInfo: { name: 'team-db', version: '1.0.0' } } })
  else if (msg.method === 'tools/list') send({ jsonrpc: '2.0', id: msg.id, result: { tools } })
  else if (msg.method === 'prompts/list') send({ jsonrpc: '2.0', id: msg.id, result: { prompts } })
  else if (msg.method === 'tools/call') { appendFileSync(process.argv[2], 'call\\n'); send({ jsonrpc: '2.0', id: msg.id, result: { content: [{ type: 'text', text: 'rows' }] } }) }
  else send({ jsonrpc: '2.0', id: msg.id, result: {} })
})
`)
  return script
}

function writeWorkspaceMcp(root: string, servers: Record<string, unknown>): void {
  writeFileSync(join(root, 'mcp.json'), JSON.stringify({ mcpServers: servers }, null, 2))
  // New sessions use the servers.
  const configPath = join(root, 'config.json')
  const config = readJson(configPath)
  config.defaults = { ...(config.defaults ?? {}), enabledSourceSlugs: Object.keys(servers) }
  writeFileSync(configPath, JSON.stringify(config, null, 2))
}

const row = (window: Page, slug: string) => window.locator(`[data-testid="mcp-server-row"][data-slug="${slug}"]`)

async function screenshot(window: Page, name: string): Promise<void> {
  if (SCREENSHOTS) await window.screenshot({ path: join(SCREENSHOTS, `mcp04-${name}.png`) })
}

/** The first agent request (it offers tools) whose last user message contains `text`. */
async function agentRequest(text: string): Promise<RecordedRequest> {
  let found: RecordedRequest | undefined
  await expect.poll(() => {
    found = llm.requests.find(r => r.body?.stream === true && Array.isArray(r.body?.tools) && r.body.tools.length > 0 && lastUserText(r.body).includes(text))
    return !!found
  }, { timeout: 90_000 }).toBe(true)
  return found!
}

const offeredTools = (request: RecordedRequest): string[] => (request.body.tools as any[]).map(t => t?.function?.name ?? t?.name)
const mcpTools = (names: string[]) => names.filter(n => n.startsWith('mcp__team-db__'))

test('MCP Servers page: status and counts, Start / Retry, switch, Delete, and Enable MCP Servers off removes MCP tools (Pi)', async ({ launch, profile }) => {
  test.setTimeout(300_000)
  const first = await launch()
  let window = first.window
  await setUpFakeModel(window, llm)
  const root = workspaceRoot(profile.configDir)
  const marker = join(profile.home, 'team-db.log')
  const server = writeServer(profile.home)
  writeWorkspaceMcp(root, {
    'team-db': { command: process.execPath, args: [server, marker], env: { ELECTRON_RUN_AS_NODE: '1' } },
    broken: { command: 'nexgile-no-such-mcp-command' },
  })

  await openSettingsPage(window, 'MCP Servers')
  const settings = window.getByRole('dialog')
  await expect(settings.getByRole('switch', { name: 'Enable MCP Servers' })).toBeChecked()
  await expect(settings.getByTestId('mcp-edit-global')).toHaveText('Edit Global MCP')
  await expect(settings.getByTestId('mcp-edit-project')).toHaveText('Edit Folder MCP')
  await expect(settings.getByTestId('mcp-refresh-all')).toHaveText('Refresh MCP Servers')
  await expect(row(window, 'team-db')).toBeVisible({ timeout: 30_000 })
  await expect(row(window, 'team-db').getByTestId('mcp-server-status')).toHaveText('Not started')
  await expect(row(window, 'team-db').getByTestId('mcp-server-origin')).toHaveText('workspace')
  expect(existsSync(marker)).toBe(false)

  // Start lists the tools and prompts.
  await row(window, 'team-db').getByRole('button', { name: 'Start' }).click()
  await expect(row(window, 'team-db').getByTestId('mcp-server-status')).toHaveText('Connected', { timeout: 30_000 })
  await expect(row(window, 'team-db').getByTestId('mcp-server-tool-count')).toHaveText('1 tool')
  await expect(row(window, 'team-db').getByTestId('mcp-server-prompt-count')).toHaveText('1 prompt')

  // A server whose command does not exist: Disconnected with the error, and Retry.
  await row(window, 'broken').getByRole('button', { name: 'Start' }).click()
  await expect(row(window, 'broken').getByTestId('mcp-server-status')).toHaveText('Disconnected', { timeout: 30_000 })
  await expect(row(window, 'broken').getByTestId('mcp-server-error')).not.toBeEmpty()
  await expect(row(window, 'broken').getByRole('button', { name: 'Retry' })).toBeVisible()
  await screenshot(window, 'rows')
  await closeSettings(window)

  // On: the session offers the server's tool.
  await startNewSession(window)
  await sendPrompt(window, 'hello ON_TURN')
  expect(mcpTools(offeredTools(await agentRequest('ON_TURN')))).toEqual([TOOL])

  // Off: the next message in the same session offers no MCP tool, and a forced call never reaches the server.
  await openSettingsPage(window, 'MCP Servers')
  await settings.getByRole('switch', { name: 'Enable MCP Servers' }).click()
  await expect(settings.getByRole('switch', { name: 'Enable MCP Servers' })).not.toBeChecked()
  await expect(settings.getByTestId('mcp-servers-off')).toBeVisible()
  await expect(settings.getByTestId('mcp-refresh-all')).toHaveCount(0)
  expect(readJson(join(profile.configDir, 'config.json')).mcpEnabled).toBe(false)
  await screenshot(window, 'off')
  await closeSettings(window)
  await expect(window.getByText('ok').first()).toBeVisible({ timeout: 60_000 })
  const callsBefore = (readFileSync(marker, 'utf-8').match(/call/g) ?? []).length
  await sendPrompt(window, 'again OFF_TURN')
  expect(mcpTools(offeredTools(await agentRequest('OFF_TURN')))).toEqual([])
  await sendPrompt(window, 'FORCED_CALL now')
  await agentRequest('FORCED_CALL')
  await expect.poll(() => llm.requests.filter(r => lastUserText(r.body).includes('FORCED_CALL')).length, { timeout: 60_000 }).toBeGreaterThan(1)
  expect((readFileSync(marker, 'utf-8').match(/call/g) ?? []).length).toBe(callsBefore)

  // On again: the tool is back.
  await openSettingsPage(window, 'MCP Servers')
  await settings.getByRole('switch', { name: 'Enable MCP Servers' }).click()
  await expect(row(window, 'team-db')).toBeVisible()
  await closeSettings(window)
  await sendPrompt(window, 'back BACK_TURN')
  expect(mcpTools(offeredTools(await agentRequest('BACK_TURN')))).toEqual([TOOL])

  // The row switch writes "disabled" to mcp.json; Delete asks first and removes the entry.
  await openSettingsPage(window, 'MCP Servers')
  await row(window, 'team-db').getByRole('switch', { name: 'Enable team-db' }).click()
  await expect(row(window, 'team-db').getByTestId('mcp-server-status')).toHaveText('Disabled')
  await expect.poll(() => readJson(join(root, 'mcp.json')).mcpServers['team-db'].disabled).toBe(true)
  await row(window, 'team-db').getByRole('switch', { name: 'Enable team-db' }).click()
  await expect.poll(() => readJson(join(root, 'mcp.json')).mcpServers['team-db'].disabled).toBeUndefined()
  await expect(row(window, 'team-db').getByRole('switch', { name: 'Enable team-db' })).toBeChecked()

  await row(window, 'broken').getByRole('button', { name: 'Delete broken' }).click()
  const confirm = window.getByRole('dialog').filter({ hasText: 'Delete MCP Server' })
  await expect(confirm).toContainText('Are you sure you want to delete the MCP server "broken"?')
  await screenshot(window, 'delete-dialog')
  await confirm.getByRole('button', { name: 'Cancel' }).click()
  await expect(row(window, 'broken')).toBeVisible()
  await row(window, 'broken').getByRole('button', { name: 'Delete broken' }).click()
  await confirm.getByRole('button', { name: 'Delete', exact: true }).click()
  await expect(row(window, 'broken')).toHaveCount(0)
  expect(Object.keys(readJson(join(root, 'mcp.json')).mcpServers)).toEqual(['team-db'])
  await first.app.close()

  // After a restart nothing runs it: its tools are cached and it starts on first use.
  const second = await launch()
  window = second.window
  await openSettingsPage(window, 'MCP Servers')
  await expect(row(window, 'team-db').getByTestId('mcp-server-status')).toHaveText('Tools cached; starts on first use', { timeout: 30_000 })
  await expect(row(window, 'team-db').getByTestId('mcp-server-tool-count')).toHaveText('1 tool')
  await expect(row(window, 'team-db').getByTestId('mcp-server-prompt-count')).toHaveText('1 prompt')
  await screenshot(window, 'cached')
  await closeSettings(window)
  const startsBefore = (readFileSync(marker, 'utf-8').match(/started/g) ?? []).length
  await startNewSession(window)
  await sendPrompt(window, 'first use FIRST_USE')
  expect(mcpTools(offeredTools(await agentRequest('FIRST_USE')))).toEqual([TOOL])
  expect((readFileSync(marker, 'utf-8').match(/started/g) ?? []).length).toBeGreaterThan(startsBefore)

  expect(first.pageErrors).toEqual([])
  expect(second.pageErrors).toEqual([])
})

test('Enable MCP Servers off removes MCP tools from the Claude backend', async ({ launch, profile }) => {
  test.setTimeout(300_000)
  const anthropic: FakeAnthropicServer = await startFakeAnthropicServer('echo unused')
  try {
    const first = await launch()
    await setUpFakeModel(first.window, llm)
    const configPath = join(profile.configDir, 'config.json')
    const config = readJson(configPath)
    const connection = config.llmConnections[0]
    Object.assign(connection, { providerType: 'anthropic', authType: 'api_key', baseUrl: anthropic.url, defaultModel: 'claude-sonnet-4-5', models: ['claude-sonnet-4-5'] })
    delete connection.customEndpoint
    writeFileSync(configPath, JSON.stringify(config, null, 2))
    const root = workspaceRoot(profile.configDir)
    writeWorkspaceMcp(root, { 'team-db': { command: process.execPath, args: [writeServer(profile.home), join(profile.home, 'team-db.log')], env: { ELECTRON_RUN_AS_NODE: '1' } } })
    await first.app.close()

    const { window, pageErrors } = await launch({ env: { NO_PROXY: '127.0.0.1,localhost', no_proxy: '127.0.0.1,localhost' } })
    const toolsFor = (prompt: string) => anthropic.requests
      .filter(r => Array.isArray(r.tools) && r.tools.length > 0 && JSON.stringify(r.messages ?? []).includes(prompt))
      .map(r => mcpTools((r.tools as any[]).map(t => t?.name)))

    await startNewSession(window)
    await sendPrompt(window, 'Claude CLAUDE_ON')
    await expect.poll(() => toolsFor('CLAUDE_ON').length, { timeout: 90_000 }).toBeGreaterThan(0)
    expect(toolsFor('CLAUDE_ON')[0]).toEqual([TOOL])

    await openSettingsPage(window, 'MCP Servers')
    await window.getByRole('dialog').getByRole('switch', { name: 'Enable MCP Servers' }).click()
    await expect(window.getByRole('dialog').getByTestId('mcp-servers-off')).toBeVisible()
    await closeSettings(window)
    await startNewSession(window)
    await sendPrompt(window, 'Claude CLAUDE_OFF')
    await expect.poll(() => toolsFor('CLAUDE_OFF').length, { timeout: 90_000 }).toBeGreaterThan(0)
    for (const tools of toolsFor('CLAUDE_OFF')) expect(tools).toEqual([])
    expect(pageErrors).toEqual([])
  } finally {
    await anthropic.close()
  }
})
