/**
 * MCP-07 (issue #172): MCP elicitation. A stdio MCP server asks for a string
 * and a boolean in the middle of a tool call; the chat shows a form built from
 * its schema. Accept sends the values, Decline sends `decline`, in a Pi session
 * and in a Claude Agent SDK session.
 */
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, type Page } from '@playwright/test'
import { test } from './support/fixtures'
import { REPO_ROOT } from './support/app'
import { sendPrompt, setUpFakeModel, startNewSession } from './support/chat'
import { startFakeLlmServer, toolCallsOnPrompt, toolResultTexts, type FakeLlmServer } from './support/fake-llm-server'
import { startFakeAnthropicServer, type FakeAnthropicServer } from './support/fake-anthropic-server'
import { visible } from './support/custom-endpoint'

const SERVER = join(REPO_ROOT, 'packages', 'shared', 'src', 'mcp', '__tests__', 'fixtures', 'mcp-server-elicit.mjs')
const TOOL = 'mcp__elicit__ask'
/** Twelve fields: more than the card has room for. */
const LONG_FORM = {
  message: 'Tell us about the order.',
  requestedSchema: {
    type: 'object',
    properties: Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`field${i + 1}`, { type: 'string', title: `Field ${i + 1}`, description: `What the order says in line ${i + 1}` }])),
  },
}

let llm: FakeLlmServer
let anthropic: FakeAnthropicServer

test.beforeEach(async () => {
  llm = await startFakeLlmServer({
    reply: 'OK',
    respond: toolCallsOnPrompt({
      ASK_ONE: [{ name: TOOL, arguments: {} }],
      ASK_TWO: [{ name: TOOL, arguments: {} }],
      ASK_LONG: [{ name: TOOL, arguments: { params: LONG_FORM } }],
    }),
  })
  anthropic = await startFakeAnthropicServer('echo unused', {
    toolUse: body => {
      const offered = Array.isArray(body.tools) && body.tools.some((tool: any) => tool?.name === TOOL)
      return offered && JSON.stringify(body.messages ?? []).includes('ASK_CLAUDE') ? { name: TOOL, input: { _intent: 'Ask who is subscribing' } } : undefined
    },
  })
})

test.afterEach(async () => {
  await llm.close()
  await anthropic.close()
})

function addElicitSource(configDir: string): void {
  const workspacesDir = join(configDir, 'workspaces')
  const [workspaceSlug] = readdirSync(workspacesDir)
  const dir = join(workspacesDir, workspaceSlug!, '.nexgile', 'sources', 'elicit')
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'config.json'), JSON.stringify({
    id: 'elicit_1', slug: 'elicit', name: 'Survey server', type: 'mcp', provider: 'fake', enabled: true,
    mcp: { transport: 'stdio', command: 'node', args: [SERVER], authType: 'none' },
    connectionStatus: 'connected',
  }, null, 2))
}

async function executeMode(window: Page): Promise<void> {
  await window.getByRole('button', { name: /^Permissions:/ }).click()
  await window.getByRole('option', { name: /^Bypass permissions(?![a-z])/ }).click()
  await expect(window.getByRole('button', { name: 'Permissions: Bypass permissions' })).toBeVisible()
}

async function turnOnSource(window: Page): Promise<void> {
  await window.getByRole('button', { name: 'Choose Sources' }).click()
  await window.getByText('Survey server', { exact: true }).click()
  await window.getByRole('textbox', { name: 'Search sources...' }).press('Escape')
}

/** The form in the composer slot (the slot also keeps a hidden copy for measuring) */
const form = (window: Page) => visible(window.locator('[data-elicitation-request="elicit"]'))
const anyForm = (window: Page) => window.locator('[data-elicitation-request="elicit"]')

/** Fill the fixture's form: a name and Yes to the boolean. */
async function fillForm(window: Page, name: string): Promise<void> {
  const card = form(window)
  await expect(card).toBeVisible({ timeout: 60_000 })
  await expect(card).toContainText('The MCP server "Survey server" asks for input')
  await expect(card).toContainText('Who is subscribing?')
  await expect(card.getByLabel(/Your name/)).toBeVisible()
  await expect(card.getByRole('radiogroup', { name: 'Subscribe to updates' })).toBeVisible()
  // Required fields are checked before anything is sent
  await card.getByRole('button', { name: 'Accept' }).click()
  await expect(card.locator('[data-elicitation-problem="subscribe"]')).toHaveText('This field is required.')
  await card.getByLabel(/Your name/).fill('A')
  await expect(card.locator('[data-elicitation-problem="name"]')).toHaveText('Enter at least 2 characters.')
  await card.getByLabel(/Your name/).fill(name)
  await card.getByRole('radio', { name: 'Yes' }).click()
}

test('MCP-07: a server asks for a string and a boolean; Accept returns the values, Decline returns decline (Pi and Claude)', async ({ launch, profile }) => {
  // Pi backend (OpenAI-compatible fake model)
  const first = await launch()
  await setUpFakeModel(first.window, llm)
  addElicitSource(profile.configDir)
  const window = first.window
  await startNewSession(window)
  await executeMode(window)
  await turnOnSource(window)

  await sendPrompt(window, 'please ASK_ONE')
  await fillForm(window, 'Ada')
  await window.screenshot({ path: test.info().outputPath('mcp-elicitation-form.png') })
  await form(window).getByRole('button', { name: 'Accept' }).click()
  await expect(anyForm(window)).toHaveCount(0)
  const piResults = () => llm.requests.flatMap(request => toolResultTexts(request.body)).join('\n')
  await expect.poll(piResults, { timeout: 60_000 }).toContain('{"result":{"action":"accept","content":{"name":"Ada","subscribe":true}}}')

  await sendPrompt(window, 'please ASK_TWO')
  await expect(form(window)).toBeVisible({ timeout: 60_000 })
  await form(window).getByRole('button', { name: 'Decline' }).click()
  await expect(anyForm(window)).toHaveCount(0)
  await expect.poll(piResults, { timeout: 60_000 }).toContain('{"result":{"action":"decline"}}')

  // A form longer than its card opens at the top: who asks, and the label of the field that has the focus
  await sendPrompt(window, 'please ASK_LONG')
  await expect(form(window).getByLabel(/^Field 1(?!\d)/)).toBeFocused({ timeout: 60_000 })
  const title = form(window).getByText('The MCP server "Survey server" asks for input')
  await expect(title).toBeInViewport({ ratio: 1 })
  await window.screenshot({ path: test.info().outputPath('mcp-elicitation-long-form.png') })
  await form(window).getByRole('button', { name: 'Cancel' }).click()
  await expect(anyForm(window)).toHaveCount(0)
  await first.app.close()

  // Claude Agent SDK backend: the same server through the same session pool
  const configPath = join(profile.configDir, 'config.json')
  const config = JSON.parse(readFileSync(configPath, 'utf-8'))
  for (const connection of config.llmConnections) {
    Object.assign(connection, { providerType: 'anthropic', authType: 'api_key', baseUrl: anthropic.url, defaultModel: 'claude-sonnet-4-5', models: ['claude-sonnet-4-5'] })
    delete connection.customEndpoint
  }
  writeFileSync(configPath, JSON.stringify(config, null, 2))
  const second = await launch({ env: { NO_PROXY: '127.0.0.1,localhost', no_proxy: '127.0.0.1,localhost' } })
  const claude = second.window
  await startNewSession(claude)
  await executeMode(claude)
  await turnOnSource(claude)
  await sendPrompt(claude, 'please ASK_CLAUDE')
  await fillForm(claude, 'Grace')
  await form(claude).getByRole('button', { name: 'Accept' }).click()
  await expect(anyForm(claude)).toHaveCount(0)
  await expect.poll(() => anthropic.results.join('\n'), { timeout: 90_000 }).toContain('{"result":{"action":"accept","content":{"name":"Grace","subscribe":true}}}')
  expect(second.pageErrors).toEqual([])
})
