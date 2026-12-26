/**
 * Plugin and connector catalog (#63): a directory to discover and add plugins
 * (CW-25), uploading a plugin file (CW-26), a curated connector catalog with a
 * per-task toggle (CW-34), an MCP server directory with an enterprise registry
 * (KR-120), and installing from the catalog, a Git repository or a folder with
 * update checks and uninstall (KR-122).
 *
 * Hermetic: the Git repository is a local bare repository, registries are
 * local JSON files, and the curated registry ships with the app.
 */
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Locator, Page } from '@playwright/test'
import { strToU8, zipSync } from 'fflate'
import { expect, test } from './support/fixtures'
import { lastUserText, startFakeLlmServer, type FakeLlmServer } from './support/fake-llm-server'

const API_KEY = 'sk-e2e-test-key'
const MODEL = 'fake-model'
const REPLY = 'Done with the catalog task.'

let llm: FakeLlmServer

test.beforeEach(async () => {
  llm = await startFakeLlmServer({ reply: REPLY, model: MODEL })
})

test.afterEach(async () => {
  await llm.close()
})

function write(path: string, content: string): void {
  mkdirSync(join(path, '..'), { recursive: true })
  writeFileSync(path, content)
}

function gitRun(cwd: string, ...args: string[]): void {
  execFileSync('git', args, {
    cwd,
    env: { ...process.env, GIT_AUTHOR_NAME: 'e2e', GIT_AUTHOR_EMAIL: 'e2e@example.com', GIT_COMMITTER_NAME: 'e2e', GIT_COMMITTER_EMAIL: 'e2e@example.com' },
  })
}

/** A bare repository with a plugin in plugins/notes-kit, plus the working copy that pushes updates */
function makePluginRepository(root: string): { bare: string; work: string } {
  const work = join(root, 'notes-work')
  write(join(work, 'plugins', 'notes-kit', '.claude-plugin', 'plugin.json'), JSON.stringify({ name: 'notes-kit', displayName: 'Notes Kit', version: '1.0.0' }))
  write(join(work, 'plugins', 'notes-kit', 'commands', 'add.md'), '---\ndescription: Add a note\n---\nAdd a note: $ARGUMENTS\n')
  write(join(work, 'plugins', 'other', 'plugin.json'), JSON.stringify({ name: 'other' }))
  gitRun(work, 'init', '-q', '-b', 'main')
  gitRun(work, 'add', '.')
  gitRun(work, 'commit', '-q', '-m', 'first')
  const bare = join(root, 'notes.git')
  gitRun(root, 'clone', '-q', '--bare', work, bare)
  gitRun(work, 'remote', 'add', 'origin', bare)
  return { bare, work }
}

/** A registry JSON with a plugin (local folder), an MCP server and an API */
function makeRegistry(root: string, name: string): string {
  const pluginDir = join(root, 'standup-src')
  write(join(pluginDir, '.claude-plugin', 'plugin.json'), JSON.stringify({ name: 'standup-helper', displayName: 'Standup Helper', version: '1.0.0' }))
  write(join(pluginDir, 'commands', 'standup.md'), '---\ndescription: Standup notes\n---\nWrite standup notes.\n')
  const path = join(root, `${name.toLowerCase()}-registry.json`)
  write(path, JSON.stringify({
    name,
    entries: [
      { id: 'standup-helper', kind: 'plugin', name: 'Standup Helper', description: 'Daily standup notes', publisher: name, install: { type: 'local', path: pluginDir } },
      { id: 'acme-docs', kind: 'mcp', name: 'Acme Docs', description: 'Internal documentation search', publisher: name, mcp: { type: 'http', url: 'https://mcp.acme.example/mcp', authType: 'oauth' } },
      { id: 'acme-status', kind: 'api', name: 'Acme Status', description: 'Service status API', publisher: name, api: { baseUrl: 'https://status.acme.example', authType: 'none' } },
    ],
  }))
  return path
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

function readJson(path: string | null): any {
  return path ? JSON.parse(readFileSync(path, 'utf-8')) : null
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

async function openSettingsPage(window: Page, page: 'Plugins' | 'Directory'): Promise<void> {
  const settingsNav = window.getByRole('navigation', { name: 'Settings' })
  if (!(await settingsNav.isVisible())) await window.getByRole('button', { name: 'Settings', exact: true }).click()
  await settingsNav.getByRole('button', { name: page }).click()
  await expect(window.getByRole('heading', { name: page }).first()).toBeVisible()
}

async function closeSettings(window: Page): Promise<void> {
  await window.keyboard.press('Escape')
  await expect(window.getByRole('navigation', { name: 'Settings' })).toBeHidden()
}

/** The innermost element holding the plugin's on/off switch: its card */
function pluginCard(window: Page, title: string): Locator {
  return window.locator('div')
    .filter({ has: window.getByRole('switch', { name: title }) })
    .filter({ has: window.getByRole('button', { name: 'Uninstall', exact: true }) })
    .last()
}

async function newSession(window: Page): Promise<void> {
  await window.getByRole('navigation', { name: 'Navigation' }).getByRole('button', { name: /^New\b/ }).click()
  await expect(window.getByRole('button', { name: 'Send message' })).toBeVisible()
}

async function send(window: Page, text: string): Promise<void> {
  await window.locator('[contenteditable="true"]').first().click()
  await window.keyboard.type(text)
  await window.getByRole('button', { name: 'Send message' }).click()
}

/** The streamed agent request whose last user message contains `text`, as JSON */
async function agentRequestContaining(text: string): Promise<string> {
  let found = ''
  await expect.poll(() => {
    const request = llm.requests.find(r => r.body?.stream === true && Array.isArray(r.body?.tools) && lastUserText(r.body).includes(text))
    found = request ? JSON.stringify(request.body) : ''
    return found.length > 0
  }, { timeout: 90_000 }).toBe(true)
  return found
}

test('installs plugins from a Git repository and an uploaded file, updates and uninstalls them', async ({ launch, profile }) => {
  test.setTimeout(240_000)
  const { bare, work } = makePluginRepository(profile.home)
  const running = await launch()
  const { window } = running
  await onboard(window)
  await openSettingsPage(window, 'Plugins')

  // KR-122: a repository with several plugins needs the plugin folder
  await window.getByLabel('Repository URL').fill(bare)
  await window.getByRole('button', { name: 'Install from repository' }).click()
  await expect(window.getByText(/No single plugin or skill found/).first()).toBeVisible()

  // KR-122: install from the Git repository (a local bare repository; GitHub URLs take the same path)
  await window.getByLabel('Folder in repository').fill('plugins/notes-kit')
  await window.getByRole('button', { name: 'Install from repository' }).click()
  await expect(window.getByRole('switch', { name: 'Notes Kit' })).toBeChecked()
  const statePath = findUnder(profile.configDir, join('plugins', '.installed.json'))
  expect(readJson(statePath).plugins['notes-kit'].source).toMatchObject({ type: 'git', url: bare, path: 'plugins/notes-kit' })
  await expect(pluginCard(window, 'Notes Kit').getByText(/From .*notes\.git\/plugins\/notes-kit @ [0-9a-f]{7}/)).toBeVisible()

  // KR-122: check for updates: none yet, then a new commit upstream is found and installed
  await window.getByRole('button', { name: 'Check for updates' }).click()
  await expect(window.getByText('All plugins are up to date').first()).toBeVisible()
  write(join(work, 'plugins', 'notes-kit', 'commands', 'list.md'), '---\ndescription: List notes\n---\nList the notes.\n')
  gitRun(work, 'add', '.')
  gitRun(work, 'commit', '-q', '-m', 'second')
  gitRun(work, 'push', '-q', 'origin', 'main')
  await window.getByRole('button', { name: 'Check for updates' }).click()
  await expect(window.getByText('Updates available: 1').first()).toBeVisible()
  await expect(pluginCard(window, 'Notes Kit').getByText(/Update available/)).toBeVisible()
  await window.getByRole('button', { name: 'Update notes-kit' }).click()
  await expect(window.getByText('Updated Notes Kit').first()).toBeVisible()
  await window.getByRole('button', { name: 'Details of notes-kit' }).click()
  await expect(window.getByRole('switch', { name: '/notes-kit:list' })).toBeChecked()
  await expect(window.getByRole('button', { name: 'Update notes-kit' })).toBeHidden()

  // CW-26: upload a .plugin file (a zip with the plugin folder inside)
  const zip = zipSync({
    'meeting-notes/.claude-plugin/plugin.json': strToU8(JSON.stringify({ name: 'meeting-notes', displayName: 'Meeting Notes', version: '0.1.0' })),
    'meeting-notes/skills/minutes/SKILL.md': strToU8('---\nname: Minutes\ndescription: Write meeting minutes\n---\nWrite the minutes.\n'),
  })
  await window.getByLabel('Plugin file').setInputFiles({ name: 'meeting-notes.plugin', mimeType: 'application/zip', buffer: Buffer.from(zip) })
  await expect(window.getByRole('switch', { name: 'Meeting Notes' })).toBeChecked()
  await expect(pluginCard(window, 'Meeting Notes').getByText(/Uploaded from meeting-notes\.plugin/)).toBeVisible()
  expect(existsSync(join(statePath!, '..', 'meeting-notes', 'skills', 'minutes', 'SKILL.md'))).toBe(true)

  // KR-122: uninstall
  const card = pluginCard(window, 'Meeting Notes')
  await card.getByRole('button', { name: 'Uninstall', exact: true }).click()
  await card.getByRole('button', { name: 'Confirm uninstall' }).click()
  await expect(window.getByRole('switch', { name: 'Meeting Notes' })).toBeHidden()
  expect(existsSync(join(statePath!, '..', 'meeting-notes'))).toBe(false)
  await expect(window.getByRole('switch', { name: 'Notes Kit' })).toBeChecked()

  expect(running.pageErrors).toEqual([])
})

test('discovers plugins and connectors in the directory and turns a connector on for one task', async ({ launch, profile }) => {
  test.setTimeout(300_000)
  const registryPath = makeRegistry(profile.home, 'Acme')
  const running = await launch()
  const { window } = running
  await onboard(window)

  // CW-25: from the Plugins page, the directory opens on plugins; the curated registry works offline
  await openSettingsPage(window, 'Plugins')
  await window.getByRole('button', { name: 'Browse directory' }).click()
  await expect(window.getByRole('heading', { name: 'Directory' }).first()).toBeVisible()
  await expect(window.getByRole('radio', { name: 'Plugins' })).toBeChecked()
  await expect(window.getByRole('group', { name: 'Commit Commands' })).toBeVisible()
  await expect(window.getByRole('group', { name: 'Context7' })).toBeHidden()

  // KR-120: the MCP server directory: search the curated servers
  await window.getByRole('radio', { name: 'All' }).click()
  await window.getByLabel('Search the directory').fill('context7')
  await expect(window.getByRole('group', { name: 'Context7' })).toBeVisible()
  await expect(window.getByRole('group', { name: 'Commit Commands' })).toBeHidden()
  await window.getByLabel('Search the directory').fill('')

  // KR-120: add an organization registry (a JSON file; an https URL works the same way)
  await window.getByLabel('Registry name').fill('Acme')
  await window.getByLabel('Registry URL').fill(registryPath)
  await window.getByRole('button', { name: 'Add registry' }).click()
  await expect(window.getByRole('switch', { name: 'Acme' })).toBeChecked()
  await expect(window.getByText(/^Entries: 3$/)).toBeVisible()

  // CW-25 / KR-122: add a plugin from the catalog
  await window.getByRole('button', { name: 'Add Standup Helper' }).click()
  await expect(window.getByRole('group', { name: 'Standup Helper' }).getByText('Installed', { exact: true })).toBeVisible()
  const statePath = findUnder(profile.configDir, join('plugins', '.installed.json'))
  expect(readJson(statePath).plugins['standup-helper'].catalog).toEqual({ registryId: 'acme', entryId: 'standup-helper' })

  // CW-34 / KR-120: add an MCP server and an API connector; they become workspace sources
  await window.getByRole('button', { name: 'Add Acme Docs' }).click()
  await expect(window.getByRole('group', { name: 'Acme Docs' }).getByText('Added', { exact: true })).toBeVisible()
  await window.getByRole('button', { name: 'Add Acme Status' }).click()
  await expect(window.getByRole('group', { name: 'Acme Status' }).getByText('Added', { exact: true })).toBeVisible()
  expect(readJson(findUnder(profile.configDir, join('sources', 'acme-docs', 'config.json')))).toMatchObject({
    type: 'mcp', catalog: 'acme/acme-docs', mcp: { transport: 'http', url: 'https://mcp.acme.example/mcp', authType: 'oauth' },
  })
  expect(readJson(findUnder(profile.configDir, join('sources', 'acme-status', 'config.json')))).toMatchObject({
    type: 'api', catalog: 'acme/acme-status', api: { baseUrl: 'https://status.acme.example' },
  })
  await closeSettings(window)

  // CW-34: the per-task toggle: turn the connector on for this session only
  await newSession(window)
  await window.getByRole('button', { name: 'Choose Sources' }).click()
  // The picker's items (each session keeps its own selection)
  await window.locator('button[data-highlighted]').filter({ hasText: 'Acme Status' }).click()
  // Close the picker by clicking outside it
  await window.locator('div.z-floating-backdrop').click({ position: { x: 5, y: 5 } })
  await expect(window.getByRole('button', { name: 'Acme Status', exact: true })).toBeVisible()
  await send(window, 'Check the service status please')
  expect(await agentRequestContaining('Check the service status please')).toContain('Active: acme-status')
  await expect(window.getByRole('paragraph').filter({ hasText: REPLY }).first()).toBeVisible({ timeout: 90_000 })

  // Another task does not get it
  await newSession(window)
  await send(window, 'Say hello without sources')
  expect(await agentRequestContaining('Say hello without sources')).not.toContain('Active: acme-status')
  await expect(window.getByRole('paragraph').filter({ hasText: REPLY }).first()).toBeVisible({ timeout: 90_000 })

  // CW-34: the source picker links to the connector catalog
  await newSession(window)
  await window.getByRole('button', { name: 'Choose Sources' }).click()
  await window.getByRole('button', { name: 'Browse connectors…' }).click()
  await expect(window.getByRole('heading', { name: 'Directory' }).first()).toBeVisible()
  await expect(window.getByRole('radio', { name: 'Connectors' })).toBeChecked()
  await expect(window.getByRole('group', { name: 'Standup Helper' })).toBeHidden()

  // Removing a connector deletes its source
  await window.getByRole('button', { name: 'Remove Acme Docs' }).click()
  await window.getByRole('dialog', { name: 'Delete Acme Docs?' }).getByRole('button', { name: 'Delete', exact: true }).click()
  await expect(window.getByRole('button', { name: 'Add Acme Docs' })).toBeVisible()
  expect(findUnder(profile.configDir, join('sources', 'acme-docs', 'config.json'))).toBeNull()

  expect(running.pageErrors).toEqual([])
})

test('uses an enterprise registry managed by the organization', async ({ launch, profile }) => {
  test.setTimeout(180_000)
  const registryPath = makeRegistry(profile.home, 'Corp')
  const managedPath = join(profile.home, 'managed-catalog.json')
  write(managedPath, JSON.stringify({
    registries: [{ id: 'corp', name: 'Corp Registry', url: registryPath }],
    includeBuiltin: false,
    allowCustomRegistries: false,
  }))
  const running = await launch({ env: { NEXGILE_MANAGED_CATALOG: managedPath } })
  const { window } = running
  await onboard(window)

  // KR-120: the organization's registry is listed, locked, and replaces the curated one
  await openSettingsPage(window, 'Directory')
  await expect(window.getByRole('switch', { name: 'Corp Registry' })).toBeChecked()
  await expect(window.getByRole('switch', { name: 'Corp Registry' })).toBeDisabled()
  await expect(window.getByText(/Managed by your organisation/).first()).toBeVisible()
  await expect(window.getByRole('group', { name: 'Acme Status' })).toBeVisible()
  await expect(window.getByRole('group', { name: 'Commit Commands' })).toBeHidden()
  await expect(window.getByLabel('Registry URL')).toBeHidden()

  await window.getByRole('button', { name: 'Add Acme Docs' }).click()
  await expect(window.getByRole('group', { name: 'Acme Docs' }).getByText('Added', { exact: true })).toBeVisible()
  expect(readJson(findUnder(profile.configDir, join('sources', 'acme-docs', 'config.json')))).toMatchObject({ catalog: 'corp/acme-docs' })

  expect(running.pageErrors).toEqual([])
})
