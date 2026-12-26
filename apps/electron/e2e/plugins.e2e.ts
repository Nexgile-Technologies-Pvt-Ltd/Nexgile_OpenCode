/**
 * Plugins (#62): a plugin package bundles skills, sources (MCP and API),
 * commands and sub-agents (CW-24), activates by keyword (KR-121), can be
 * created by the agent from a prompt (CW-27) and customized in the app (CW-28).
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { lastUserText, startFakeLlmServer, type FakeLlmServer } from './support/fake-llm-server'

const API_KEY = 'sk-e2e-test-key'
const MODEL = 'fake-model'
const REPLY = 'Done with the plugin task.'

let llm: FakeLlmServer

test.beforeEach(async () => {
  llm = await startFakeLlmServer({ reply: REPLY, model: MODEL })
})

test.afterEach(async () => {
  await llm.close()
})

/** A Claude Code style plugin with a skill, a command, a sub-agent, an MCP server and an API source */
function writePluginFolder(root: string): string {
  const dir = join(root, 'release-helper-src')
  const write = (path: string, content: string) => {
    mkdirSync(join(dir, path, '..'), { recursive: true })
    writeFileSync(join(dir, path), content)
  }
  write('.claude-plugin/plugin.json', JSON.stringify({
    name: 'release-helper',
    displayName: 'Release Helper',
    version: '1.0.0',
    description: 'Drafts release notes',
    keywords: ['release notes'],
  }))
  write('skills/draft-notes/SKILL.md', '---\nname: Draft Notes\ndescription: Draft release notes from merged changes\n---\nCollect merged changes and group them.\n')
  write('commands/notes.md', '---\ndescription: Draft notes for a version\nargument-hint: "[version]"\n---\nDraft release notes for version $1 in a friendly tone.\n')
  write('agents/reviewer.md', '---\nname: reviewer\ndescription: Reviews drafted release notes\n---\nYou review release notes for accuracy.\n')
  write('.mcp.json', JSON.stringify({ mcpServers: { 'relnotes-mcp': { type: 'http', url: 'https://example.com/mcp' } } }))
  write('sources/relnotes-api/config.json', JSON.stringify({
    id: 'relnotes-api', name: 'Release API', slug: 'relnotes-api', enabled: true, provider: 'example', type: 'api',
    api: { baseUrl: 'https://api.example.com', authType: 'none' },
  }))
  return dir
}

/** Finds a file under the app's config folder (the workspace folder name is generated) */
function findUnder(dir: string, relative: string): string | null {
  if (!existsSync(dir)) return null
  const direct = join(dir, relative)
  if (existsSync(direct)) return direct
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.name === 'node_modules') continue
    const found = findUnder(join(dir, entry.name), relative)
    if (found) return found
  }
  return null
}

async function onboard(window: Page): Promise<void> {
  await expect(window.getByRole('heading', { name: 'Choose your provider' })).toBeVisible()
  await window.getByTestId('api-provider').click()
  await window.getByRole('menuitem', { name: 'Custom', exact: true }).click()
  await window.locator('#api-key').fill(API_KEY)
  await window.locator('#base-url').fill(llm.baseUrl)
  await window.getByRole('button', { name: 'OpenAI Compatible' }).click()
  await window.locator('#connection-default-model').fill(MODEL)
  await window.getByTestId('provider-finish').click()
  await expect(window.getByText("You're all set!")).toBeVisible()
  await window.getByRole('button', { name: 'Get Started' }).click()
}

async function openPluginsSettings(window: Page): Promise<void> {
  const settingsNav = window.getByRole('navigation', { name: 'Settings' })
  if (!(await settingsNav.isVisible())) await window.getByRole('button', { name: 'Settings', exact: true }).click()
  await settingsNav.getByRole('button', { name: 'Plugins' }).click()
  await expect(window.getByRole('heading', { name: 'Plugins' }).first()).toBeVisible()
}

async function closeSettings(window: Page): Promise<void> {
  await window.keyboard.press('Escape')
  await expect(window.getByRole('navigation', { name: 'Settings' })).toBeHidden()
}

async function newSessionAndSend(window: Page, text: string): Promise<void> {
  await window.getByRole('navigation', { name: 'Navigation' }).getByRole('button', { name: /^New\b/ }).click()
  await expect(window.getByRole('button', { name: 'Send message' })).toBeVisible()
  await window.locator('[contenteditable="true"]').first().click()
  await window.keyboard.type(text)
  await window.getByRole('button', { name: 'Send message' }).click()
}

/** The agent's streamed chat request whose last user message contains `text` */
async function chatRequestContaining(text: string): Promise<string> {
  let found = ''
  await expect.poll(() => {
    // Agent turns carry tools; the title generator's one-shot prompt quotes the message too
    const request = llm.requests.find(r => r.body?.stream === true && Array.isArray(r.body?.tools) && lastUserText(r.body).includes(text))
    found = request ? lastUserText(request.body) : ''
    return found.length > 0
  }, { timeout: 90_000 }).toBe(true)
  return found
}

test('installs a plugin bundle, customizes it, activates it by keyword and runs its command', async ({ launch, profile }) => {
  test.setTimeout(300_000)
  const pluginSrc = writePluginFolder(profile.home)
  const running = await launch()
  const { window } = running
  await onboard(window)

  // CW-24: install a plugin folder; the app lists its skill, command, sub-agent and sources.
  await openPluginsSettings(window)
  await expect(window.getByText('No plugins installed')).toBeVisible()
  await window.getByLabel('Plugin folder').fill(pluginSrc)
  await window.getByRole('button', { name: 'Install', exact: true }).click()
  const pluginSwitch = window.getByRole('switch', { name: 'Release Helper' })
  await expect(pluginSwitch).toBeChecked()
  await window.getByRole('button', { name: 'Details of release-helper' }).click()
  await expect(window.getByRole('switch', { name: '/draft-notes' })).toBeChecked()
  await expect(window.getByRole('switch', { name: '/release-helper:notes' })).toBeChecked()
  await expect(window.getByRole('switch', { name: 'release-helper:reviewer' })).toBeChecked()
  await expect(window.getByText('workspace source "relnotes-mcp"')).toBeVisible()
  await expect(window.getByText('workspace source "relnotes-api"')).toBeVisible()

  // The bundled MCP server and API became workspace sources owned by the plugin.
  const mcpConfig = findUnder(profile.configDir, join('sources', 'relnotes-mcp', 'config.json'))
  const apiConfig = findUnder(profile.configDir, join('sources', 'relnotes-api', 'config.json'))
  expect(mcpConfig && JSON.parse(readFileSync(mcpConfig, 'utf-8'))).toMatchObject({ type: 'mcp', plugin: 'release-helper' })
  expect(apiConfig && JSON.parse(readFileSync(apiConfig, 'utf-8'))).toMatchObject({ type: 'api', plugin: 'release-helper' })

  // CW-28: customize the installed plugin: new activation keyword, sub-agent turned off.
  await window.getByLabel('Activation keywords for release-helper').fill('changelog, shipit')
  await window.getByRole('button', { name: 'Save', exact: true }).click()
  await window.getByRole('switch', { name: 'release-helper:reviewer' }).click()
  await expect(window.getByRole('switch', { name: 'release-helper:reviewer' })).not.toBeChecked()
  await expect(window.getByText(/Customized/).first()).toBeVisible()
  const statePath = findUnder(profile.configDir, join('plugins', '.installed.json'))
  expect(statePath).not.toBeNull()
  await expect.poll(() => JSON.parse(readFileSync(statePath!, 'utf-8')).plugins['release-helper'].customization)
    .toEqual({ keywords: ['changelog', 'shipit'], disabledAgents: ['reviewer'] })
  await closeSettings(window)

  // KR-121: a message with the (customized) keyword activates the plugin for the turn.
  await newSessionAndSend(window, 'Please prepare the changelog for this week')
  const activated = await chatRequestContaining('prepare the changelog')
  expect(activated).toContain('<plugin_activation plugin="release-helper">')
  expect(activated).toContain('mentions "changelog"')
  expect(activated).toContain('/draft-notes')
  expect(activated).toContain('/release-helper:notes [version]')
  expect(activated).not.toContain('release-helper:reviewer')
  await expect(window.getByRole('paragraph').filter({ hasText: REPLY }).first()).toBeVisible({ timeout: 90_000 })

  // A message without a keyword does not activate it.
  await newSessionAndSend(window, 'Say hello please')
  expect(await chatRequestContaining('Say hello please')).not.toContain('<plugin_activation')
  await expect(window.getByRole('paragraph').filter({ hasText: REPLY }).first()).toBeVisible({ timeout: 90_000 })

  // CW-24: the plugin's command runs as /plugin:command with its arguments filled in.
  await newSessionAndSend(window, '/release-helper:notes v2.4')
  const command = await chatRequestContaining('Draft release notes for version v2.4')
  expect(command).toContain('The user ran the /release-helper:notes command')
  await expect(window.getByRole('paragraph').filter({ hasText: '/release-helper:notes v2.4' }).first()).toBeVisible()

  // CW-28: a plugin turned off no longer activates.
  await openPluginsSettings(window)
  await window.getByRole('switch', { name: 'Release Helper' }).click()
  await expect(window.getByRole('switch', { name: 'Release Helper' })).not.toBeChecked()
  await closeSettings(window)
  await newSessionAndSend(window, 'We can shipit today')
  expect(await chatRequestContaining('We can shipit today')).not.toContain('<plugin_activation')

  expect(running.pageErrors).toEqual([])
})

test('creates a plugin with the agent from Settings and uninstalls a plugin', async ({ launch, profile }) => {
  test.setTimeout(240_000)
  const pluginSrc = writePluginFolder(profile.home)
  const running = await launch()
  const { window } = running
  await onboard(window)

  // CW-27: "Create plugin" sends the request to the agent with the plugin-building instructions.
  await openPluginsSettings(window)
  await window.getByRole('button', { name: 'Create plugin' }).click()
  await window.locator('[contenteditable="true"]').last().click()
  await window.keyboard.type('Summarize Jira tickets every morning')
  await window.keyboard.press('Enter')
  const request = await chatRequestContaining('Summarize Jira tickets every morning')
  expect(request).toContain('<label>Create Plugin</label>')
  expect(request).toContain('plugins.md')
  expect(request).toContain('plugin_validate')
  // The chat that builds it is what the person sees next, not the Settings window over it
  await expect(window.getByRole('navigation', { name: 'Settings' })).toBeHidden()
  await expect(window.getByText('Summarize Jira tickets every morning').filter({ visible: true }).first()).toBeVisible()

  // Uninstalling removes the plugin and the sources it created.
  await openPluginsSettings(window)
  await window.getByLabel('Plugin folder').fill(pluginSrc)
  await window.getByRole('button', { name: 'Install', exact: true }).click()
  await expect(window.getByRole('switch', { name: 'Release Helper' })).toBeChecked()
  const sourcePath = findUnder(profile.configDir, join('sources', 'relnotes-api', 'config.json'))
  expect(sourcePath).not.toBeNull()
  await window.getByRole('button', { name: 'Uninstall', exact: true }).click()
  await window.getByRole('button', { name: 'Confirm uninstall' }).click()
  await expect(window.getByText('No plugins installed')).toBeVisible()
  expect(existsSync(sourcePath!)).toBe(false)

  expect(running.pageErrors).toEqual([])
})
