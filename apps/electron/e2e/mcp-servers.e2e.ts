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
 * MCP-05 (#170): a server's row opens Tools (Parameters, Always allow, Toggle inclusion in prompt),
 * Resources and Logs tabs and its Network Timeout. A tool left out of the prompt is not offered, the
 * Resources tab lists the server's resources, the Logs tab shows its stderr, and a 15 s timeout
 * fails a slower call with "This server took too long to respond."
 *
 * Over 60 enabled tools the page warns "Too many tools enabled" (the reference's threshold); a tool
 * left out of the prompt no longer counts, and Call MCP tools as code hides the warning.
 *
 * MCP-06 (#171): a failed server says why in plain words with Show details (the raw error), and a
 * 401 offers Authenticate: the browser sign-in for an OAuth server, an access token for a bearer
 * server; the server then starts.
 *
 * MCP-10 (#175): in a mode limited to `playwright` (Tester), only the playwright server's tools are
 * offered, matched by its mcp.json name even when its slug differs, and a forced call to another
 * server is refused (it never reaches the server); Code offers both again. Pi and Claude.
 *
 * Pi runs against the fake OpenAI-compatible model and Claude against the fake Anthropic API; what
 * the agent was offered is read from the requests they recorded.
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { createServer, type IncomingMessage, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { enterWithoutConnection } from './support/setup'
import { fakeBrowser } from './support/fake-browser'
import { lastUserText, startFakeLlmServer, toolCallsOnPrompt, toolResultTexts, type FakeLlmServer, type RecordedRequest } from './support/fake-llm-server'
import { startFakeAnthropicServer, type FakeAnthropicServer } from './support/fake-anthropic-server'
import { sendPrompt, setUpFakeModel, startNewSession } from './support/chat'
import { pickMode } from './support/modes'
import { closeSettings, openSettingsPage } from './support/settings-dialog'
import { createSessionViaRpc, currentWorkspace, navigateTo } from './support/artifacts'

const SCREENSHOTS = process.env.MCP04_SCREENSHOTS
const TOOL = 'mcp__team-db__query'

let llm: FakeLlmServer
/** Tool calls the fake model makes for a prompt containing the key (read when each request comes in). */
const triggers: Record<string, { name: string; arguments: Record<string, unknown> }[]> = {}

test.beforeEach(async () => {
  for (const key of Object.keys(triggers)) delete triggers[key]
  triggers.FORCED_CALL = [{ name: TOOL, arguments: { sql: 'select 1' } }]
  llm = await startFakeLlmServer({
    reply: 'ok',
    respond: toolCallsOnPrompt(triggers),
  })
})

test.afterEach(async () => {
  await llm.close()
})

const readJson = (path: string) => JSON.parse(readFileSync(path, 'utf-8'))

function workspaceRoot(configDir: string): string {
  const dir = join(configDir, 'workspaces')
  return join(dir, readdirSync(dir)[0]!, '.nexgile')
}

/** A stdio MCP server with one tool and one prompt that logs each start and call to argv[2]. */
function writeServer(dir: string): string {
  const script = join(dir, 'team-db-mcp.mjs')
  writeFileSync(script, `
import { appendFileSync } from 'node:fs'
import { createInterface } from 'node:readline'
appendFileSync(process.argv[2], 'started\\n')
const tools = [{ name: 'query', description: 'Query the team database', inputSchema: { type: 'object', properties: { sql: { type: 'string', description: 'The SQL to run' } }, required: ['sql'] } }]
if (process.argv[3] === 'slow') tools.push({ name: 'slow', description: 'Takes 20 seconds', inputSchema: { type: 'object', properties: {} } })
if (process.argv[3] === 'many') for (let i = 1; i <= 60; i++) tools.push({ name: 'extra_' + i, description: 'Extra tool ' + i, inputSchema: { type: 'object', properties: {} } })
const prompts = [{ name: 'report', description: 'Weekly report' }]
const resources = [{ uri: 'db://tables/users', name: 'users', description: 'The users table', mimeType: 'application/json' }]
process.stderr.write('team-db ready on stdio\\n')
const send = msg => process.stdout.write(JSON.stringify(msg) + '\\n')
createInterface({ input: process.stdin }).on('line', line => {
  let msg
  try { msg = JSON.parse(line) } catch { return }
  if (msg.id === undefined) return
  if (msg.method === 'initialize') send({ jsonrpc: '2.0', id: msg.id, result: { protocolVersion: msg.params?.protocolVersion ?? '2025-06-18', capabilities: { tools: {}, prompts: {}, resources: {} }, serverInfo: { name: 'team-db', version: '1.0.0' } } })
  else if (msg.method === 'resources/list') send({ jsonrpc: '2.0', id: msg.id, result: { resources } })
  else if (msg.method === 'resources/templates/list') send({ jsonrpc: '2.0', id: msg.id, result: { resourceTemplates: [] } })
  else if (msg.method === 'tools/call' && msg.params?.name === 'slow') setTimeout(() => send({ jsonrpc: '2.0', id: msg.id, result: { content: [{ type: 'text', text: 'late' }] } }), 20000)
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
  if (SCREENSHOTS) await window.screenshot({ path: join(SCREENSHOTS, `${/^mcp\d/.test(name) ? name : `mcp04-${name}`}.png`) })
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

test('the page shows the servers of the folder of the chat in view, not only those of the default folder (#1115)', async ({ launch, profile }) => {
  const { window, pageErrors } = await launch()
  await enterWithoutConnection(window)
  await expect(window.getByText('No sessions yet')).toBeVisible()
  const folder = join(profile.home, 'metrics-backend')
  mkdirSync(join(folder, '.nexgile'), { recursive: true })
  writeFileSync(join(folder, '.nexgile', 'mcp.json'), JSON.stringify({ mcpServers: { 'folder-db': { command: process.execPath, args: ['--version'] } } }))
  const ws = await currentWorkspace(window)
  const inFolder = await createSessionViaRpc(window, ws, { name: 'In the folder', workingDirectory: folder })
  const elsewhere = await createSessionViaRpc(window, ws, { name: 'Elsewhere' })
  await window.reload()

  await navigateTo(window, `allSessions/session/${elsewhere}`)
  await openSettingsPage(window, 'MCP Servers')
  await expect(window.getByTestId('mcp-edit-project')).toBeVisible()
  await expect(row(window, 'folder-db')).toHaveCount(0)
  await closeSettings(window)

  await navigateTo(window, `allSessions/session/${inFolder}`)
  await openSettingsPage(window, 'MCP Servers')
  await expect(row(window, 'folder-db')).toBeVisible()
  expect(pageErrors).toEqual([])
})

test('MCP-04: Too many tools enabled over 60 tools, gone when a tool is left out or tools are called as code', async ({ launch, profile }) => {
  test.setTimeout(180_000)
  const { window, pageErrors } = await launch()
  await enterWithoutConnection(window)
  await expect(window.getByText('No sessions yet')).toBeVisible()
  const root = workspaceRoot(profile.configDir)
  const marker = join(profile.home, 'team-db.log')
  writeWorkspaceMcp(root, { 'team-db': { command: process.execPath, args: [writeServer(profile.home), marker, 'many'], env: { ELECTRON_RUN_AS_NODE: '1' } } })

  await openSettingsPage(window, 'MCP Servers')
  const teamDb = row(window, 'team-db')
  const warning = window.getByTestId('mcp-too-many-tools')
  await expect(warning).toHaveCount(0)
  await teamDb.getByRole('button', { name: 'Start' }).click()
  await expect(teamDb.getByTestId('mcp-server-tool-count')).toHaveText('61 tools', { timeout: 30_000 })
  await expect(warning).toContainText('Too many tools enabled')
  await expect(warning).toContainText('You have 61 tools enabled via 1 MCP server. Such a high number can confuse the model and lead to errors. Try to keep it below 60.')
  await screenshot(window, 'mcp04-too-many-tools')

  // Call MCP tools as code sends one script tool instead: no warning while it is on
  await window.getByTestId('mcp-tool-scripting').getByRole('switch').click()
  await expect(warning).toHaveCount(0)
  await window.getByTestId('mcp-tool-scripting').getByRole('switch').click()
  await expect(warning).toBeVisible()

  // A tool left out of the prompt is not counted: 60 is not over the threshold
  await teamDb.getByRole('button', { name: 'Show tools, resources and logs of team-db' }).click()
  await teamDb.locator('[data-testid="mcp-tool-row"][data-tool="extra_1"]').getByTestId('mcp-tool-prompt-toggle').click()
  await expect(warning).toHaveCount(0, { timeout: 15_000 })
  expect(pageErrors).toEqual([])
})

test('MCP-05: Tools, Resources and Logs tabs, Toggle inclusion in prompt, Always allow and Network Timeout', async ({ launch, profile }) => {
  test.setTimeout(300_000)
  const { window, pageErrors } = await launch()
  await setUpFakeModel(window, llm)
  const root = workspaceRoot(profile.configDir)
  const marker = join(profile.home, 'team-db.log')
  writeWorkspaceMcp(root, { 'team-db': { command: process.execPath, args: [writeServer(profile.home), marker, 'slow'], env: { ELECTRON_RUN_AS_NODE: '1' } } })

  await openSettingsPage(window, 'MCP Servers')
  const teamDb = row(window, 'team-db')
  await teamDb.getByRole('button', { name: 'Start' }).click()
  await expect(teamDb.getByTestId('mcp-server-tool-count')).toHaveText('2 tools', { timeout: 30_000 })
  await teamDb.getByRole('button', { name: 'Show tools, resources and logs of team-db' }).click()
  const details = teamDb.getByTestId('mcp-server-details')
  await expect(details.getByRole('tab', { name: 'Tools (2)' })).toHaveAttribute('aria-selected', 'true')
  const query = details.locator('[data-testid="mcp-tool-row"][data-tool="query"]')
  await expect(query).toContainText('Query the team database')
  await expect(query.getByTestId('mcp-tool-parameters')).toContainText('Parameters')
  await expect(query.getByTestId('mcp-tool-parameters')).toContainText('sql*')
  await expect(query.getByTestId('mcp-tool-parameters')).toContainText('The SQL to run')
  await screenshot(window, 'mcp05-tools')

  // Resources and Logs (the server's stderr)
  await details.getByRole('tab', { name: 'Resources (1)' }).click()
  await expect(details.getByTestId('mcp-resource-row')).toContainText('db://tables/users')
  await expect(details.getByTestId('mcp-resource-row')).toContainText('users: The users table')
  await expect(details.getByTestId('mcp-resource-row')).toContainText('Returns application/json')
  await screenshot(window, 'mcp05-resources')
  await details.getByTestId('mcp-tab-logs').click()
  await expect(details.getByTestId('mcp-log-row').filter({ hasText: '[stderr] team-db ready on stdio' })).toBeVisible()
  await screenshot(window, 'mcp05-logs')

  // Always allow for the slow tool (so it runs without a prompt), and a 15 s Network Timeout
  await details.getByTestId('mcp-tab-tools').click()
  const slow = details.locator('[data-testid="mcp-tool-row"][data-tool="slow"]')
  await slow.getByTestId('mcp-tool-always-allow').check()
  await expect.poll(() => readJson(join(root, 'sources', 'team-db', 'permissions.json')).rules).toContainEqual(expect.objectContaining({ capability: 'mcp', match: 'slow', effect: 'allow' }))
  await details.getByRole('button', { name: 'Network Timeout' }).click()
  await window.getByRole('button', { name: '15 seconds', exact: true }).click()
  await expect.poll(() => readJson(join(root, 'mcp.json')).mcpServers['team-db'].timeout).toBe(15)
  await expect(details.getByRole('button', { name: 'Network Timeout' })).toContainText('15 seconds')
  await screenshot(window, 'mcp05-timeout')
  await closeSettings(window)

  // The agent reads the server's guide first (the app asks for that before a source's first call)
  triggers.SLOW_CALL = [
    { name: 'read', arguments: { path: join(root, 'sources', 'team-db', 'guide.md') } },
    { name: 'mcp__team-db__slow', arguments: {} },
  ]
  await startNewSession(window)
  await sendPrompt(window, 'run SLOW_CALL')
  let slowResult = ''
  await expect.poll(() => {
    const done = llm.requests.find(r => r.body?.stream === true && toolResultTexts(r.body).length > 0 && lastUserText(r.body).includes('SLOW_CALL'))
    slowResult = done ? toolResultTexts(done.body).join('\n') : ''
    return slowResult
  }, { timeout: 60_000 }).toContain('This server took too long to respond.')
  expect(slowResult).toContain('within 15 seconds')

  // Toggle inclusion in prompt: off leaves the tool out of the next message's tool list
  expect(offeredTools(await agentRequest('SLOW_CALL')).filter(n => n.startsWith('mcp__team-db__')).sort()).toEqual(['mcp__team-db__query', 'mcp__team-db__slow'])
  await openSettingsPage(window, 'MCP Servers')
  await row(window, 'team-db').getByRole('button', { name: 'Show tools, resources and logs of team-db' }).click()
  const slowRow = row(window, 'team-db').locator('[data-testid="mcp-tool-row"][data-tool="slow"]')
  await slowRow.getByRole('switch', { name: 'Toggle inclusion in prompt: slow' }).click()
  await expect(slowRow).toHaveAttribute('data-enabled', 'false')
  await expect.poll(() => readJson(join(root, 'mcp.json')).mcpServers['team-db'].disabledTools).toEqual(['slow'])
  await screenshot(window, 'mcp05-excluded')
  await closeSettings(window)
  await sendPrompt(window, 'after EXCLUDED_TURN')
  expect(mcpTools(offeredTools(await agentRequest('EXCLUDED_TURN')))).toEqual([TOOL])

  expect(pageErrors).toEqual([])
})

async function readBody(req: IncomingMessage): Promise<string> {
  let body = ''
  for await (const chunk of req) body += chunk
  return body
}

interface FakeRemoteMcp {
  url: string
  /** Authorization headers the MCP endpoints received. */
  authorizations: string[]
  /** Authorization codes the token endpoint was given. */
  exchangedCodes: string[]
  close(): Promise<void>
}

/**
 * Two remote MCP servers on one port that answer 401 without their token: `/docs` (OAuth, with
 * discovery, registration, authorize and token, the way oauth.e2e plays the provider) and
 * `/wiki` (bearer token `wiki-token`). Each offers one tool.
 */
async function startFakeRemoteMcp(): Promise<FakeRemoteMcp> {
  const authorizations: string[] = []
  const exchangedCodes: string[] = []
  let authorized = 0
  let base = ''
  const mcp = async (req: IncomingMessage, res: import('node:http').ServerResponse, token: string, tool: string) => {
    authorizations.push(req.headers.authorization ?? '')
    if (req.headers.authorization !== `Bearer ${token}`) {
      res.statusCode = 401
      res.setHeader('content-type', 'application/json')
      res.end(JSON.stringify({ error: 'invalid_token', error_description: 'Missing Authorization header' }))
      return
    }
    if (req.method !== 'POST') { res.statusCode = 405; res.end(); return }
    const msg = JSON.parse(await readBody(req)) as { id?: number; method: string; params?: { protocolVersion?: string } }
    if (msg.id === undefined) { res.statusCode = 202; res.end(); return }
    const result = msg.method === 'initialize'
      ? { protocolVersion: msg.params?.protocolVersion ?? '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: tool, version: '1.0.0' } }
      : msg.method === 'tools/list'
        ? { tools: [{ name: tool, description: `The ${tool} tool`, inputSchema: { type: 'object', properties: {} } }] }
        : {}
    res.setHeader('content-type', 'application/json')
    res.end(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result }))
  }
  const server: Server = createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', base)
    if (url.pathname === '/docs') return mcp(req, res, 'fake-access-token', 'search')
    if (url.pathname === '/wiki') return mcp(req, res, 'wiki-token', 'pages')
    if (url.pathname === '/.well-known/oauth-authorization-server') {
      res.setHeader('content-type', 'application/json')
      res.end(JSON.stringify({
        issuer: base,
        authorization_endpoint: `${base}/authorize`,
        token_endpoint: `${base}/token`,
        registration_endpoint: `${base}/register`,
        code_challenge_methods_supported: ['S256'],
      }))
      return
    }
    if (url.pathname === '/register' && req.method === 'POST') {
      const body = JSON.parse(await readBody(req)) as { redirect_uris: string[] }
      res.setHeader('content-type', 'application/json')
      res.statusCode = 201
      res.end(JSON.stringify({ client_id: 'fake-client', redirect_uris: body.redirect_uris }))
      return
    }
    if (url.pathname === '/authorize') {
      const target = new URL(url.searchParams.get('redirect_uri')!)
      target.searchParams.set('code', `fake-auth-code-${++authorized}`)
      target.searchParams.set('state', url.searchParams.get('state')!)
      res.statusCode = 302
      res.setHeader('location', target.toString())
      res.end()
      return
    }
    if (url.pathname === '/token' && req.method === 'POST') {
      const code = new URLSearchParams(await readBody(req)).get('code')
      if (code) exchangedCodes.push(code)
      res.setHeader('content-type', 'application/json')
      res.end(JSON.stringify({ access_token: 'fake-access-token', refresh_token: 'fake-refresh-token', token_type: 'Bearer', expires_in: 3600 }))
      return
    }
    res.statusCode = 404
    res.end('not found')
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  return { url: base, authorizations, exchangedCodes, close: () => new Promise(resolve => server.close(() => resolve())) }
}

function writeRemoteSource(root: string, slug: string, name: string, url: string, authType: 'oauth' | 'bearer'): void {
  const dir = join(root, 'sources', slug)
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'config.json'), JSON.stringify({
    id: `${slug}_1`, slug, name, type: 'mcp', provider: 'fake', enabled: true,
    mcp: { transport: 'http', url, authType },
  }, null, 2))
}

test('MCP-06: plain-language errors with Show details, and Authenticate for OAuth and bearer servers', async ({ launch, profile }) => {
  test.setTimeout(180_000)
  const remote = await startFakeRemoteMcp()
  // A fake browser: follow the authorize URL (and its redirect to the app's callback server), or,
  // once `browser-shows-code` exists, stop at the provider the way one that shows the code does.
  const showsCode = join(profile.home, 'browser-shows-code')
  const browser = fakeBrowser(profile.home, { stopFile: showsCode })
  try {
    const { window, pageErrors } = await launch({ env: browser.env })
    await enterWithoutConnection(window)
    await expect(window.getByText('No sessions yet')).toBeVisible()
    const root = workspaceRoot(profile.configDir)
    writeWorkspaceMcp(root, { broken: { command: 'nexgile-no-such-mcp-command' } })
    writeRemoteSource(root, 'team-docs', 'Team Docs', `${remote.url}/docs`, 'oauth')
    writeRemoteSource(root, 'team-wiki', 'Team Wiki', `${remote.url}/wiki`, 'bearer')
    writeRemoteSource(root, 'team-notes', 'Team Notes', `${remote.url}/docs`, 'oauth')

    await openSettingsPage(window, 'MCP Servers')
    const settings = window.getByRole('dialog')
    await settings.getByTestId('mcp-refresh-all').click()

    // ENOENT on the command: the plain sentence, the raw error one click away.
    const broken = row(window, 'broken')
    await expect(broken).toBeVisible({ timeout: 30_000 })
    await broken.getByRole('button', { name: 'Start' }).click()
    await expect(broken.getByTestId('mcp-server-status')).toHaveText('Disconnected', { timeout: 30_000 })
    await expect(broken.getByTestId('mcp-server-error')).toHaveText('The command for this server could not be run. Check that it is installed.')
    await expect(broken.getByTestId('mcp-server-authenticate')).toHaveCount(0)
    await expect(broken.getByTestId('mcp-server-error-detail')).toHaveCount(0)
    const toggle = broken.getByRole('button', { name: 'Show details' })
    await expect(toggle).toHaveAttribute('aria-expanded', 'false')
    await toggle.click()
    await expect(broken.getByRole('button', { name: 'Hide details' })).toHaveAttribute('aria-expanded', 'true')
    await expect(broken.getByTestId('mcp-server-error-detail')).toContainText('nexgile-no-such-mcp-command')
    await expect(broken.getByTestId('mcp-server-error-detail')).toContainText(/ENOENT|not found/)
    await screenshot(window, 'mcp06-command-missing')
    await broken.getByRole('button', { name: 'Hide details' }).click()
    await expect(broken.getByTestId('mcp-server-error-detail')).toHaveCount(0)

    // A 401: the sign-in sentence and Authenticate (OAuth: the browser sign-in, then the server starts).
    const docs = row(window, 'team-docs')
    await expect(docs.getByTestId('mcp-server-status')).toHaveText('Disconnected', { timeout: 30_000 })
    await expect(docs.getByTestId('mcp-server-error')).toHaveText('This server needs you to sign in before it can be used.')
    await expect(docs.getByTestId('mcp-server-authenticate')).toHaveText('Authenticate')
    await docs.getByRole('button', { name: 'Show details' }).click()
    await expect(docs.getByTestId('mcp-server-error-detail')).toContainText('401')
    await screenshot(window, 'mcp06-needs-sign-in')
    await docs.getByRole('button', { name: 'Authenticate: Team Docs' }).click()
    await expect(docs.getByTestId('mcp-server-status')).toHaveText('Connected', { timeout: 60_000 })
    await expect(docs.getByTestId('mcp-server-tool-count')).toHaveText('1 tool')
    await expect(docs.getByTestId('mcp-server-error')).toHaveCount(0)
    await expect(docs.getByTestId('mcp-server-authenticate')).toHaveCount(0)
    expect(browser.opened()).toHaveLength(1)
    expect(remote.authorizations).toContain('Bearer fake-access-token')

    // Bearer: Authenticate asks for the access token, then the server starts with it.
    const wiki = row(window, 'team-wiki')
    await expect(wiki.getByTestId('mcp-server-error')).toHaveText('This server needs you to sign in before it can be used.')
    await wiki.getByRole('button', { name: 'Authenticate: Team Wiki' }).click()
    await wiki.getByLabel('Access token').fill('wiki-token')
    await screenshot(window, 'mcp06-token')
    await wiki.getByRole('button', { name: 'Submit' }).click()
    await expect(wiki.getByTestId('mcp-server-status')).toHaveText('Connected', { timeout: 60_000 })
    await expect(wiki.getByTestId('mcp-server-tool-count')).toHaveText('1 tool')
    expect(remote.authorizations).toContain('Bearer wiki-token')
    await screenshot(window, 'mcp06-signed-in')

    // OAuth, the browser showing the code instead of redirecting: paste it (or the address) in the code box.
    writeFileSync(showsCode, '')
    const notes = row(window, 'team-notes')
    await expect(notes.getByTestId('mcp-server-error')).toHaveText('This server needs you to sign in before it can be used.')
    await expect(notes.getByTestId('mcp-server-auth-code')).toHaveCount(0)
    await notes.getByRole('button', { name: 'Authenticate: Team Notes' }).click()
    await expect(notes.getByTestId('mcp-server-auth-waiting')).toContainText('If the browser shows you a code instead, paste it here.')
    const codeBox = notes.getByLabel('Authorization code')
    await expect(codeBox).toHaveAttribute('placeholder', 'Paste auth code')
    await expect(notes.getByRole('button', { name: 'Submit' })).toBeDisabled()
    await expect.poll(() => browser.opened().length, { timeout: 30_000 }).toBe(2)
    const authorizeUrl = browser.opened()[1]!
    const redirect = (await fetch(authorizeUrl, { redirect: 'manual' })).headers.get('location')!
    const pastedCode = new URL(redirect).searchParams.get('code')!
    // An address with no code is refused, and the sign-in keeps waiting.
    await codeBox.fill('https://example.com/signed-in')
    await notes.getByRole('button', { name: 'Submit' }).click()
    await expect(notes.getByTestId('mcp-server-auth-code-rejected')).toHaveText('That is not an authorization code for this sign-in. Paste the code, or the whole address your browser ended on.')
    await codeBox.fill(redirect)
    await expect(notes.getByTestId('mcp-server-auth-code-rejected')).toHaveCount(0)
    await screenshot(window, 'mcp06-paste-code')
    await codeBox.press('Enter')
    await expect(notes.getByTestId('mcp-server-status')).toHaveText('Connected', { timeout: 60_000 })
    await expect(notes.getByTestId('mcp-server-auth-code')).toHaveCount(0)
    expect(remote.exchangedCodes).toContain(pastedCode)

    expect(pageErrors).toEqual([])
  } finally {
    await remote.close()
  }
})

/**
 * Two stdio servers: `team-db`, and `playwright`, whose slug is not its name because an older,
 * switched-off source already has the slug `playwright`.
 */
function writePlaywrightAndTeamDb(home: string, root: string, markers: { teamDb: string; playwright: string }): void {
  const old = join(root, 'sources', 'playwright')
  mkdirSync(old, { recursive: true })
  writeFileSync(join(old, 'config.json'), JSON.stringify({
    id: 'playwright_old', slug: 'playwright', name: 'Old browser source', type: 'mcp', provider: 'custom', enabled: false,
    mcp: { transport: 'stdio', command: 'nexgile-no-such-mcp-command' },
  }))
  const teamDbDir = join(home, 'team-db-server')
  const playwrightDir = join(home, 'playwright-server')
  mkdirSync(teamDbDir, { recursive: true })
  mkdirSync(playwrightDir, { recursive: true })
  writeWorkspaceMcp(root, {
    'team-db': { command: process.execPath, args: [writeServer(teamDbDir), markers.teamDb], env: { ELECTRON_RUN_AS_NODE: '1' } },
    playwright: { command: process.execPath, args: [writeServer(playwrightDir), markers.playwright], env: { ELECTRON_RUN_AS_NODE: '1' } },
  })
}

/** The slug the sync gave the mcp.json server `name`. */
async function slugOfMcpJsonServer(root: string, name: string): Promise<string> {
  let slug = ''
  await expect.poll(() => {
    for (const dir of readdirSync(join(root, 'sources'))) {
      const path = join(root, 'sources', dir, 'config.json')
      if (existsSync(path) && readJson(path).mcpJson?.name === name) slug = dir
    }
    return slug
  }, { timeout: 30_000 }).not.toBe('')
  return slug
}

function enableSourcesForNewSessions(root: string, slugs: string[]): void {
  const configPath = join(root, 'config.json')
  const config = readJson(configPath)
  config.defaults = { ...(config.defaults ?? {}), enabledSourceSlugs: slugs }
  writeFileSync(configPath, JSON.stringify(config, null, 2))
}

test('MCP-10: a mode limited to playwright is offered only that server\'s tools and a forced call to another is refused (Pi)', async ({ launch, profile }) => {
  test.setTimeout(300_000)
  const { window, pageErrors } = await launch()
  await setUpFakeModel(window, llm)
  const root = workspaceRoot(profile.configDir)
  const markers = { teamDb: join(profile.home, 'team-db.log'), playwright: join(profile.home, 'playwright.log') }
  writePlaywrightAndTeamDb(profile.home, root, markers)
  const playwright = await slugOfMcpJsonServer(root, 'playwright')
  expect(playwright).not.toBe('playwright')
  await slugOfMcpJsonServer(root, 'team-db')
  enableSourcesForNewSessions(root, [playwright, 'team-db'])
  const playwrightTool = `mcp__${playwright}__query`
  const sourceTools = (names: string[]) => names.filter(n => n.startsWith('mcp__team-db__') || n.startsWith(`mcp__${playwright}__`)).sort()

  // Tester (allowedMcpServers: ["playwright"]): only the playwright server's tool
  await startNewSession(window)
  await pickMode(window, 'tester')
  await sendPrompt(window, 'hello TESTER_TURN')
  const testerRequest = await agentRequest('TESTER_TURN')
  expect(sourceTools(offeredTools(testerRequest))).toEqual([playwrightTool])

  // A forced call to team-db is refused and never reaches the server: Pi was never given the
  // tool, so its loop answers that it does not exist (the permission pipeline would refuse it too,
  // with the mode's reason: modes/__tests__/mode-mcp-servers.test.ts)
  triggers.TESTER_FORCED = [{ name: TOOL, arguments: { sql: 'select 1' } }]
  await sendPrompt(window, 'call TESTER_FORCED')
  let forcedResult = ''
  await expect.poll(() => {
    const done = llm.requests.find(r => r.body?.stream === true && lastUserText(r.body).includes('TESTER_FORCED') && toolResultTexts(r.body).length > 0)
    forcedResult = done ? toolResultTexts(done.body).join('\n') : ''
    return forcedResult
  }, { timeout: 90_000 }).toContain(`Tool ${TOOL} not found`)
  expect(existsSync(markers.teamDb) ? (readFileSync(markers.teamDb, 'utf-8').match(/call/g) ?? []).length : 0).toBe(0)
  await screenshot(window, 'mcp10-tester-refused')

  // Code (no list): both servers again
  await startNewSession(window)
  await pickMode(window, 'code')
  await sendPrompt(window, 'hello CODE_TURN')
  expect(sourceTools(offeredTools(await agentRequest('CODE_TURN')))).toEqual([TOOL, playwrightTool].sort())
  expect(pageErrors).toEqual([])
})

test('MCP-10: a mode limited to playwright gets only that server on the Claude backend', async ({ launch, profile }) => {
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
    writePlaywrightAndTeamDb(profile.home, root, { teamDb: join(profile.home, 'team-db.log'), playwright: join(profile.home, 'playwright.log') })
    await first.app.close()

    const { window, pageErrors } = await launch({ env: { NO_PROXY: '127.0.0.1,localhost', no_proxy: '127.0.0.1,localhost' } })
    const playwright = await slugOfMcpJsonServer(root, 'playwright')
    enableSourcesForNewSessions(root, [playwright, 'team-db'])
    const toolsFor = (prompt: string) => anthropic.requests
      .filter(r => Array.isArray(r.tools) && r.tools.length > 0 && JSON.stringify(r.messages ?? []).includes(prompt))
      .map(r => (r.tools as any[]).map(t => t?.name as string).filter(n => n.startsWith('mcp__team-db__') || n.startsWith(`mcp__${playwright}__`)).sort())

    await startNewSession(window)
    await pickMode(window, 'tester')
    await sendPrompt(window, 'Claude CLAUDE_TESTER')
    await expect.poll(() => toolsFor('CLAUDE_TESTER').length, { timeout: 90_000 }).toBeGreaterThan(0)
    for (const tools of toolsFor('CLAUDE_TESTER')) expect(tools).toEqual([`mcp__${playwright}__query`])

    await startNewSession(window)
    await pickMode(window, 'code')
    await sendPrompt(window, 'Claude CLAUDE_CODE')
    await expect.poll(() => toolsFor('CLAUDE_CODE').length, { timeout: 90_000 }).toBeGreaterThan(0)
    expect(toolsFor('CLAUDE_CODE')[0]).toEqual([TOOL, `mcp__${playwright}__query`].sort())
    expect(pageErrors).toEqual([])
  } finally {
    await anthropic.close()
  }
})
