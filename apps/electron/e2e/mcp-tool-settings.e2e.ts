/**
 * MCP-09 (issue #174): the MCP tool settings in Settings → MCP Servers.
 *
 * - Load tools when needed = Always: the first request of a turn declares no MCP tool, only
 *   `tool_search`; the model loads `get_issue` by search and calls it (Pi). On Claude the CLI runs
 *   with tool search on, so the MCP tools go behind its own search.
 * - Call MCP tools as code: the MCP tools are replaced by `run_tool_script`, and one script calls
 *   `list_issues` and `get_issue` in a single turn (Pi and Claude). In Plan a script's write asks
 *   like a direct call, and No refuses it.
 * - Enable MCP Server Creation: its instructions are in a new session's system prompt only while on.
 *
 * The issues server is `packages/shared/src/mcp/__tests__/fixtures/mcp-server-issues.mjs`.
 */
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, type Page } from '@playwright/test'
import { test } from './support/fixtures'
import { REPO_ROOT } from './support/app'
import { sendPrompt, setUpFakeModel, startNewSession } from './support/chat'
import {
  lastUserText,
  messageText,
  startFakeLlmServer,
  systemPromptText,
  toolResultTexts,
  type FakeLlmServer,
  type FakeTurn,
  type RecordedRequest,
} from './support/fake-llm-server'
import { startFakeAnthropicServer, type FakeAnthropicServer } from './support/fake-anthropic-server'
import { closeSettings, openSettingsPage } from './support/settings-dialog'

const SERVER = join(REPO_ROOT, 'packages', 'shared', 'src', 'mcp', '__tests__', 'fixtures', 'mcp-server-issues.mjs')
const SCRIPT_TOOL = 'mcp__tool_script__run_tool_script'
const GET_ISSUE = 'mcp__issues__get_issue'
const TWO_CALLS = [
  'const open = await tools.mcp__issues__list_issues({ state: "open" })',
  'const first = await tools.mcp__issues__get_issue({ id: open[0].id })',
  'return { open: open.length, body: first.body }',
].join('\n')
const WRITE_CALL = 'return await tools.mcp__issues__create_issue({ title: "From a script" })'

let llm: FakeLlmServer
let anthropic: FakeAnthropicServer

/** Name of the tool the last assistant message called (OpenAI shape). */
function lastCalledTool(body: any): string | undefined {
  const messages: any[] = Array.isArray(body?.messages) ? body.messages : []
  const assistant = [...messages].reverse().find(m => m?.role === 'assistant' && Array.isArray(m.tool_calls) && m.tool_calls.length > 0)
  return assistant?.tool_calls[0]?.function?.name
}

/** The Pi model: FIND_TOOL searches, then calls the tool it loaded; SCRIPT_* run a script. */
function respond(body: any): FakeTurn | undefined {
  if (!Array.isArray(body?.tools) || body.tools.length === 0) return undefined
  const messages: any[] = Array.isArray(body?.messages) ? body.messages : []
  const last = messages[messages.length - 1]
  if (last?.role === 'tool') {
    if (lastCalledTool(body) === 'tool_search') return { toolCalls: [{ name: GET_ISSUE, arguments: { id: 7 } }] }
    return { content: `Tool result: ${messageText(last)}` }
  }
  if (last?.role !== 'user') return undefined
  const text = messageText(last)
  if (text.includes('FIND_TOOL')) return { toolCalls: [{ name: 'tool_search', arguments: { query: 'get issue', limit: 1 } }] }
  if (text.includes('SCRIPT_TWO')) return { toolCalls: [{ name: SCRIPT_TOOL, arguments: { code: TWO_CALLS } }] }
  if (text.includes('SCRIPT_WRITE')) return { toolCalls: [{ name: SCRIPT_TOOL, arguments: { code: WRITE_CALL } }] }
  return undefined
}

test.beforeEach(async () => {
  llm = await startFakeLlmServer({ reply: 'OK', respond })
  anthropic = await startFakeAnthropicServer('echo unused', {
    toolUse: body => {
      const offered = (name: string) => Array.isArray(body.tools) && body.tools.some((tool: any) => tool?.name === name)
      const asked = JSON.stringify(body.messages ?? [])
      if (asked.includes('SCRIPT_CLAUDE') && offered(SCRIPT_TOOL)) return { name: SCRIPT_TOOL, input: { code: TWO_CALLS } }
      if (asked.includes('FIND_CLAUDE') && offered('ToolSearch')) return { name: 'ToolSearch', input: { query: `select:${GET_ISSUE}`, max_results: 5 } }
      return undefined
    },
    // After the CLI's ToolSearch loaded get_issue, call it
    nextToolUse: body => {
      const messages: any[] = Array.isArray(body.messages) ? body.messages : []
      const assistant = [...messages].reverse().find(m => m?.role === 'assistant' && Array.isArray(m.content) && m.content.some((c: any) => c?.type === 'tool_use'))
      const called = assistant?.content.find((c: any) => c?.type === 'tool_use')?.name
      return called === 'ToolSearch' ? { name: GET_ISSUE, input: { id: 7, _intent: 'Read issue 7' } } : undefined
    },
  })
})

test.afterEach(async () => {
  await llm.close()
  await anthropic.close()
})

function addIssuesSource(configDir: string): void {
  const workspacesDir = join(configDir, 'workspaces')
  const [workspaceSlug] = readdirSync(workspacesDir)
  const dir = join(workspacesDir, workspaceSlug!, '.nexgile', 'sources', 'issues')
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'config.json'), JSON.stringify({
    id: 'issues_1', slug: 'issues', name: 'Issue tracker', type: 'mcp', provider: 'fake', enabled: true,
    mcp: { transport: 'stdio', command: 'node', args: [SERVER], authType: 'none' },
    connectionStatus: 'connected',
  }, null, 2))
}

async function chooseMode(window: Page, mode: 'Bypass permissions' | 'Plan'): Promise<void> {
  await window.getByRole('button', { name: /^Permissions:/ }).click()
  await window.getByRole('option', { name: new RegExp(`^${mode}(?![a-z])`) }).click()
  await expect(window.getByRole('button', { name: `Permissions: ${mode}` })).toBeVisible()
}

async function turnOnSource(window: Page): Promise<void> {
  await window.getByRole('button', { name: 'Choose Sources' }).click()
  await window.getByText('Issue tracker', { exact: true }).click()
  await window.getByRole('textbox', { name: 'Search sources...' }).press('Escape')
}

/** A new session in Bypass permissions with the issues server on. */
async function newSession(window: Page): Promise<void> {
  await startNewSession(window)
  await chooseMode(window, 'Bypass permissions')
  await turnOnSource(window)
}

async function setToolSearch(window: Page, label: 'Auto' | 'Always' | 'Never'): Promise<void> {
  const row = window.getByTestId('mcp-tool-search')
  await row.getByRole('button').click()
  await window.getByRole('button', { name: label, exact: true }).click()
  await expect(row).toContainText(label)
}

async function setSwitch(window: Page, testId: string, name: string, on: boolean): Promise<void> {
  const toggle = window.getByTestId(testId).getByRole('switch', { name })
  if ((await toggle.getAttribute('aria-checked')) !== String(on)) await toggle.click()
  await expect(toggle).toHaveAttribute('aria-checked', String(on))
}

const offered = (request: RecordedRequest): string[] => (request.body.tools as any[]).map(t => t?.function?.name ?? t?.name)

/** Agent requests (they offer tools) whose last user message contains `text`, in order. */
function turnRequests(text: string): RecordedRequest[] {
  return llm.requests.filter(r => r.body?.stream === true && Array.isArray(r.body?.tools) && r.body.tools.length > 0 && lastUserText(r.body).includes(text))
}

async function nthTurnRequest(text: string, index: number): Promise<RecordedRequest> {
  await expect.poll(() => turnRequests(text).length, { timeout: 90_000 }).toBeGreaterThan(index)
  return turnRequests(text)[index]!
}

const claudeTurns = (text: string): any[] => anthropic.requests.filter(body => Array.isArray(body.tools) && body.tools.length > 0 && JSON.stringify(body.messages ?? []).includes(text))

const piResults = (text: string) => turnRequests(text).flatMap(r => toolResultTexts(r.body)).join('\n')

test('MCP-09: Always loads MCP tools by search, a script calls two tools in one turn, server creation adds its instructions only while on (Pi and Claude)', async ({ launch, profile }) => {
  test.setTimeout(360_000)
  const first = await launch()
  const window = first.window
  await setUpFakeModel(window, llm)
  addIssuesSource(profile.configDir)
  const configPath = join(profile.configDir, 'config.json')

  // The three settings sit under Enable MCP Servers; defaults are Auto, off, off
  await openSettingsPage(window, 'MCP Servers')
  await expect(window.getByTestId('mcp-tool-search')).toContainText('Auto')
  await expect(window.getByTestId('mcp-tool-scripting').getByRole('switch', { name: 'Call MCP tools as code' })).toHaveAttribute('aria-checked', 'false')
  await expect(window.getByTestId('mcp-server-creation').getByRole('switch', { name: 'Enable MCP Server Creation' })).toHaveAttribute('aria-checked', 'false')
  await expect(window.getByTestId('mcp-server-creation')).toContainText('To reduce API token costs')
  await setToolSearch(window, 'Always')
  await expect.poll(() => JSON.parse(readFileSync(configPath, 'utf-8')).mcpToolSearch).toBe('on')
  await window.screenshot({ path: test.info().outputPath('mcp-tool-settings.png') })
  await closeSettings(window)

  // Always: no MCP tool in the first request, the model loads get_issue by search and calls it
  await newSession(window)
  await sendPrompt(window, 'please FIND_TOOL')
  const firstRequest = await nthTurnRequest('FIND_TOOL', 0)
  expect(offered(firstRequest).filter(name => name.startsWith('mcp__issues__'))).toEqual([])
  expect(offered(firstRequest)).toContain('tool_search')
  const afterSearch = await nthTurnRequest('FIND_TOOL', 1)
  expect(offered(afterSearch)).toContain(GET_ISSUE)
  expect(offered(afterSearch)).not.toContain('mcp__issues__create_issue')
  await expect.poll(() => piResults('FIND_TOOL'), { timeout: 60_000 }).toContain('Details of issue 7: Login fails on Safari')
  await expect(window.getByText(/Tool result: .*Details of issue 7/).first()).toBeVisible({ timeout: 60_000 })

  // Call MCP tools as code: the same session's next turn offers run_tool_script instead of the MCP tools
  await openSettingsPage(window, 'MCP Servers')
  await setSwitch(window, 'mcp-tool-scripting', 'Call MCP tools as code', true)
  await closeSettings(window)
  await sendPrompt(window, 'now SCRIPT_TWO')
  const scriptRequest = await nthTurnRequest('SCRIPT_TWO', 0)
  expect(offered(scriptRequest)).toContain(SCRIPT_TOOL)
  expect(offered(scriptRequest).filter(name => name.startsWith('mcp__issues__'))).toEqual([])
  await expect.poll(() => piResults('SCRIPT_TWO'), { timeout: 60_000 }).toContain('Script completed')
  const scripted = piResults('SCRIPT_TWO')
  expect(scripted).toContain('2 tool calls')
  expect(scripted).toContain('mcp__issues__list_issues')
  expect(scripted).toContain('Details of issue 7: Login fails on Safari')
  expect(turnRequests('SCRIPT_TWO')).toHaveLength(2)
  await window.screenshot({ path: test.info().outputPath('mcp-tool-script-turn.png') })

  // A script's write is checked like a direct call: Plan asks before a connector change (as Claude
  // Code's plan mode does), and No refuses it
  await chooseMode(window, 'Plan')
  await sendPrompt(window, 'then SCRIPT_WRITE')
  const prompt = window.getByText('Permission required').filter({ visible: true }).first()
  await expect(prompt).toBeVisible({ timeout: 60_000 })
  await expect(window.getByText('Tool: mcp__issues__create_issue', { exact: false }).filter({ visible: true }).first()).toBeVisible()
  await window.getByRole('button', { name: 'No', exact: true }).filter({ visible: true }).first().click()
  await expect.poll(() => piResults('SCRIPT_WRITE'), { timeout: 60_000 }).toContain('mcp__issues__create_issue refused')
  expect(piResults('SCRIPT_WRITE')).not.toContain('"id":99')

  // Enable MCP Server Creation: the instructions are in a new session's system prompt only while on
  await openSettingsPage(window, 'MCP Servers')
  await setSwitch(window, 'mcp-server-creation', 'Enable MCP Server Creation', true)
  await closeSettings(window)
  await newSession(window)
  await sendPrompt(window, 'hello CREATION_ON')
  const on = systemPromptText((await nthTurnRequest('CREATION_ON', 0)).body)
  expect(on).toContain('<mcp_server_creation>')
  expect(on).toContain('## Creating MCP servers')
  expect(on).toContain(join(profile.configDir, 'mcp.json'))

  await openSettingsPage(window, 'MCP Servers')
  await setSwitch(window, 'mcp-server-creation', 'Enable MCP Server Creation', false)
  await closeSettings(window)
  await newSession(window)
  await sendPrompt(window, 'hello CREATION_OFF')
  const off = systemPromptText((await nthTurnRequest('CREATION_OFF', 0)).body)
  expect(off).not.toContain('<mcp_server_creation>')
  expect(off).not.toContain('Creating MCP servers')
  expect(first.pageErrors).toEqual([])
  await first.app.close()

  // Claude Agent SDK backend: the script tool through the same pool, and the CLI's tool search on
  const config = JSON.parse(readFileSync(configPath, 'utf-8'))
  for (const connection of config.llmConnections) {
    Object.assign(connection, { providerType: 'anthropic', authType: 'api_key', baseUrl: anthropic.url, defaultModel: 'claude-sonnet-4-5', models: ['claude-sonnet-4-5'] })
    delete connection.customEndpoint
  }
  writeFileSync(configPath, JSON.stringify(config, null, 2))
  const second = await launch({ env: { NO_PROXY: '127.0.0.1,localhost', no_proxy: '127.0.0.1,localhost' } })
  const claude = second.window
  await openSettingsPage(claude, 'MCP Servers')
  await setSwitch(claude, 'mcp-tool-scripting', 'Call MCP tools as code', false)
  await closeSettings(claude)
  await newSession(claude)
  await sendPrompt(claude, 'please FIND_CLAUDE')
  await expect.poll(() => claudeTurns('FIND_CLAUDE').length, { timeout: 90_000 }).toBeGreaterThan(0)
  await expect.poll(() => anthropic.results.join('\n'), { timeout: 90_000 }).toContain('Details of issue 7: Login fails on Safari')
  // The first request names no MCP tool schema; the CLI's ToolSearch loads get_issue (a tool_reference) for the next one
  const [claudeFirst, claudeLoaded] = claudeTurns('FIND_CLAUDE')
  const issueTools = (body: any) => (body.tools as any[]).filter(tool => String(tool.name).startsWith('mcp__issues__')).map(tool => tool.name)
  expect(issueTools(claudeFirst)).toEqual([])
  expect((claudeFirst.tools as any[]).map(tool => tool.name)).toContain('ToolSearch')
  expect(JSON.stringify(claudeFirst.messages)).toContain(GET_ISSUE)
  expect(issueTools(claudeLoaded)).toEqual([GET_ISSUE])
  expect(JSON.stringify(claudeLoaded.messages)).toContain(`"tool_name":"${GET_ISSUE}"`)

  // Call MCP tools as code on Claude: run_tool_script replaces the MCP tools, one script makes both calls
  await openSettingsPage(claude, 'MCP Servers')
  await setSwitch(claude, 'mcp-tool-scripting', 'Call MCP tools as code', true)
  await closeSettings(claude)
  await newSession(claude)
  await sendPrompt(claude, 'please SCRIPT_CLAUDE')
  await expect.poll(() => anthropic.results.join('\n'), { timeout: 90_000 }).toContain('Script completed')
  const claudeScript = anthropic.results.join('\n')
  expect(claudeScript).toContain('2 tool calls')
  expect(claudeScript).toContain('Details of issue 7: Login fails on Safari')
  const scriptTurn = claudeTurns('SCRIPT_CLAUDE')[0]
  expect((scriptTurn.tools as any[]).map(tool => tool.name)).toContain(SCRIPT_TOOL)
  // The MCP tools are neither declared nor listed for ToolSearch: the script is the only way to them
  expect(issueTools(scriptTurn)).toEqual([])
  expect(JSON.stringify(scriptTurn.messages)).not.toContain('mcp__issues__')
  expect(second.pageErrors).toEqual([])
})
