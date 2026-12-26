/**
 * Memory (issue #59): the memory view, memory modes, the per-session switch, the
 * sensitive-topics setting, the per-project "Use account memory" switch, and what each of
 * them changes in what the agent is sent.
 *
 * Gap-analysis rows: KR-104 (memory view with types), KR-105 (modes, delete, refresh),
 * CW-44 (memory per session), CW-45 (sensitive topics), CW-59 (Use account memory),
 * KR-106 (sub-agents read the parent's memory read-only: covered by unit tests, see
 * packages/shared/src/memory/__tests__ and server-core spawn-options.test.ts; a spawned
 * sub-agent needs a model that calls spawn_session, which the fixed-reply fake model can't).
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { lastUserText, startFakeLlmServer, type FakeLlmServer, type RecordedRequest } from './support/fake-llm-server'

const API_KEY = 'sk-e2e-test-key'
const MODEL = 'fake-model'
const REPLY = 'Noted.'

let llm: FakeLlmServer

test.beforeEach(async () => {
  llm = await startFakeLlmServer({ reply: REPLY, model: MODEL })
})

test.afterEach(async () => {
  await llm.close()
})

/** Seed the account memory (preferences.json) before the first launch. */
function seedPreferences(configDir: string, prefs: Record<string, unknown>): void {
  mkdirSync(configDir, { recursive: true })
  writeFileSync(join(configDir, 'preferences.json'), JSON.stringify(prefs, null, 2))
}

function readJson(path: string): any {
  return JSON.parse(readFileSync(path, 'utf-8'))
}

/** Root folder of the active workspace, from config.json. */
function workspaceRoot(configDir: string, home: string): string {
  const config = readJson(join(configDir, 'config.json'))
  const workspace = config.workspaces.find((w: any) => w.id === config.activeWorkspaceId) ?? config.workspaces[0]
  return String(workspace.rootPath).replace(/^~(?=$|[\\/])/, home)
}

/** Onboarding against the fake OpenAI-compatible endpoint (same steps as chat.e2e.ts). */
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

/** Settings → Memory, through the app menu. */
async function openMemorySettings(window: Page): Promise<void> {
  await window.getByRole('button', { name: 'Nexgile Code menu' }).click()
  await window.getByRole('menuitem', { name: 'Settings', exact: true }).hover()
  await window.getByRole('menuitem', { name: 'Memory', exact: true }).click()
  await expect(window.getByRole('heading', { name: 'Memory', exact: true })).toBeVisible()
}

/** One entry of a memory list, by its text. */
const entry = (window: Page, list: string, text: string) =>
  window.getByRole('list', { name: list }).getByRole('listitem').filter({ hasText: text })

/** Names of the tools offered in a chat request (OpenAI format). */
function toolNames(body: any): string[] {
  return (Array.isArray(body?.tools) ? body.tools : []).map((t: any) => String(t?.function?.name ?? t?.name ?? ''))
}

/** System prompt text of a chat request. */
function systemText(body: any): string {
  const messages: any[] = Array.isArray(body?.messages) ? body.messages : []
  return messages
    .filter(m => m?.role === 'system' || m?.role === 'developer')
    .map(m => (typeof m.content === 'string' ? m.content : Array.isArray(m.content) ? m.content.map((p: any) => p?.text ?? '').join('\n') : ''))
    .join('\n')
}

const hasTool = (names: string[], tool: string) => names.some(name => name === tool || name.endsWith(`__${tool}`))

/** Send a prompt in the open session and return the streamed chat request the agent made for it. */
async function send(window: Page, prompt: string): Promise<RecordedRequest> {
  await window.locator('[contenteditable="true"]').first().click()
  await window.keyboard.type(prompt)
  await window.getByRole('button', { name: 'Send message' }).click()
  await expect(window.getByRole('paragraph').filter({ hasText: prompt }).first()).toBeVisible()
  let request: RecordedRequest | undefined
  await expect.poll(() => {
    // The agent turn is the request that offers tools (the title request has none).
    request = llm.requests.find(r => r.body?.stream === true && toolNames(r.body).length > 0 && lastUserText(r.body).includes(prompt))
    return !!request
  }, { timeout: 90_000 }).toBe(true)
  return request!
}

/** Close the Settings dialog when it is open, then start a new session from the sidebar. */
async function newSession(window: Page): Promise<void> {
  const settings = window.getByRole('dialog', { name: 'Settings' })
  if (await settings.isVisible()) {
    await settings.getByRole('button', { name: 'Close' }).click()
    await expect(settings).toBeHidden()
  }
  await window.getByRole('navigation', { name: 'Navigation' }).getByRole('button', { name: /^New\b/ }).click()
  await expect(window.getByRole('button', { name: 'Send message' })).toBeVisible()
}

test('memory view lists global and project memories with types; delete, refresh, modes and switches persist', async ({ launch, profile }) => {
  seedPreferences(profile.configDir, { name: 'Ada Lovelace', notes: '- Prefers short answers\n- Works in TypeScript' })
  const { window, pageErrors } = await launch()
  await onboard(window)
  await openMemorySettings(window)

  // KR-104: global (account) memory, each entry with its type.
  const global = 'Account memory (global)'
  await expect(entry(window, global, 'Ada Lovelace')).toContainText('Profile')
  await expect(entry(window, global, 'Prefers short answers')).toContainText('Preference')
  await expect(entry(window, global, 'Works in TypeScript')).toBeVisible()

  // A project gains memory while the view is open: Refresh shows it (KR-105), with note types (KR-104).
  const root = workspaceRoot(profile.configDir, profile.home)
  const projectDir = join(root, 'projects', 'acme')
  mkdirSync(projectDir, { recursive: true })
  writeFileSync(join(projectDir, 'config.json'), JSON.stringify({ id: 'proj-acme', slug: 'acme', name: 'Acme', createdAt: 1, updatedAt: 1 }, null, 2))
  writeFileSync(join(projectDir, 'MEMORY.md'), [
    '## 2026-11-09T10:00:00.000Z — Explore login [decision]', '', 'Use the staging account for login tests.', '',
    '## 2026-11-09T11:00:00.000Z — Fix CI [gotcha]', '', 'The consent page needs a JS click.', '',
  ].join('\n'))
  const project = 'Workstream: Acme'
  await expect(window.getByRole('list', { name: project })).toBeHidden()
  await window.getByRole('button', { name: 'Refresh memory' }).click()
  await expect(entry(window, project, 'Use the staging account')).toContainText('Decision')
  await expect(entry(window, project, 'Use the staging account')).toContainText('Explore login')
  await expect(entry(window, project, 'The consent page')).toContainText('Gotcha')

  // Delete one project note and one account note (KR-105): gone from the view and from disk.
  await entry(window, project, 'The consent page').getByRole('button', { name: /^Delete memory:/ }).click()
  await expect(window.getByTestId('confirm-dialog')).toContainText('Later chats no longer know it')
  await window.getByTestId('confirm-dialog').getByRole('button', { name: 'Cancel', exact: true }).click()
  await expect(entry(window, project, 'The consent page')).toBeVisible()
  await entry(window, project, 'The consent page').getByRole('button', { name: /^Delete memory:/ }).click()
  await window.getByTestId('confirm-dialog').getByRole('button', { name: 'Delete', exact: true }).click()
  await expect(entry(window, project, 'The consent page')).toHaveCount(0)
  const memoryFile = readFileSync(join(projectDir, 'MEMORY.md'), 'utf-8')
  expect(memoryFile).not.toContain('consent page')
  expect(memoryFile).toContain('Use the staging account for login tests.')

  await entry(window, global, 'Prefers short answers').getByRole('button', { name: /^Delete memory:/ }).click()
  await window.getByTestId('confirm-dialog').getByRole('button', { name: 'Delete', exact: true }).click()
  await expect(entry(window, global, 'Prefers short answers')).toHaveCount(0)
  await expect(entry(window, global, 'Works in TypeScript')).toBeVisible()
  expect(readJson(join(profile.configDir, 'preferences.json')).notes).toBe('- Works in TypeScript')

  // CW-59: the project's "Use account memory" switch is saved on the project.
  const useAccount = window.getByRole('switch', { name: 'Use account memory' })
  await expect(useAccount).toBeChecked()
  await useAccount.click()
  await expect(useAccount).not.toBeChecked()
  await expect.poll(() => readJson(join(projectDir, 'config.json')).useAccountMemory).toBe(false)

  // KR-105: memory mode; CW-45: sensitive topics. Both saved in config.json and kept after Refresh.
  await window.getByRole('radio', { name: /^Use only/ }).click()
  await expect.poll(() => readJson(join(profile.configDir, 'config.json')).memory?.mode).toBe('read')
  const sensitive = window.getByRole('switch', { name: 'Include sensitive topics in memory' })
  await expect(sensitive).not.toBeChecked()
  await sensitive.click()
  await expect.poll(() => readJson(join(profile.configDir, 'config.json')).memory?.includeSensitive).toBe(true)
  await window.getByRole('button', { name: 'Refresh memory' }).click()
  await expect(window.getByRole('radio', { name: /^Use only/ })).toHaveAttribute('aria-checked', 'true')
  await expect(sensitive).toBeChecked()
  await expect(useAccount).not.toBeChecked()

  expect(pageErrors).toEqual([])
})

test('memory modes and the per-session switch change what the agent gets', async ({ launch, profile }) => {
  seedPreferences(profile.configDir, { name: 'Ada Lovelace', notes: '- Prefers short answers' })
  const { window, pageErrors } = await launch()
  await onboard(window)

  // Use and learn (default): memory injected, read and write tools offered, sensitive topics excluded.
  // Onboarding leaves a new empty session open.
  await expect(window.getByRole('button', { name: 'Send message' })).toBeVisible()
  const learn = await send(window, 'First message with memory')
  expect(systemText(learn.body)).toContain('Prefers short answers')
  expect(systemText(learn.body)).toContain('Use and learn')
  expect(systemText(learn.body)).toContain('Never save sensitive personal topics')
  const learnTools = toolNames(learn.body)
  expect(hasTool(learnTools, 'memory_read')).toBe(true)
  expect(hasTool(learnTools, 'update_user_preferences')).toBe(true)
  await expect(window.getByRole('paragraph').filter({ hasText: REPLY }).first()).toBeVisible({ timeout: 90_000 })

  // CW-44: turn memory off for this session from its menu; the next turn has no memory tools
  // and tells the model memory is now off.
  await window.getByRole('button', { name: /^Actions for/ }).first().click()
  const memoryItem = window.getByRole('menuitemcheckbox', { name: 'Memory for this session' })
  await expect(memoryItem).toHaveAttribute('aria-checked', 'true')
  await memoryItem.click()
  await expect(window.getByText('Memory is off for this session')).toBeVisible()
  await expect(window.getByRole('menu')).toBeHidden()
  const off = await send(window, 'Second message without memory')
  const offTools = toolNames(off.body)
  expect(hasTool(offTools, 'memory_read')).toBe(false)
  expect(hasTool(offTools, 'update_user_preferences')).toBe(false)
  expect(hasTool(offTools, 'project_memory_append')).toBe(false)
  expect(lastUserText(off.body)).toContain('<memory_policy_update>')
  expect(lastUserText(off.body)).toContain('Memory is turned off for this session')
  await window.getByRole('button', { name: /^Actions for/ }).first().click()
  await expect(window.getByRole('menuitemcheckbox', { name: 'Memory for this session' })).toHaveAttribute('aria-checked', 'false')
  await window.keyboard.press('Escape')

  // KR-105 Use only: a new session gets the memory and memory_read, but no write tools.
  await openMemorySettings(window)
  await window.getByRole('radio', { name: /^Use only/ }).click()
  await expect.poll(() => readJson(join(profile.configDir, 'config.json')).memory?.mode).toBe('read')
  await newSession(window)
  const readOnly = await send(window, 'Third message in use only')
  expect(systemText(readOnly.body)).toContain('Prefers short answers')
  expect(systemText(readOnly.body)).toContain('"Use only"')
  const readTools = toolNames(readOnly.body)
  expect(hasTool(readTools, 'memory_read')).toBe(true)
  expect(hasTool(readTools, 'update_user_preferences')).toBe(false)
  expect(hasTool(readTools, 'project_memory_append')).toBe(false)

  // KR-105 Off: nothing injected and no memory tools at all; CW-45 setting changes the guidance.
  await openMemorySettings(window)
  await window.getByRole('switch', { name: 'Include sensitive topics in memory' }).click()
  await window.getByRole('radio', { name: /^Off/ }).click()
  await expect.poll(() => readJson(join(profile.configDir, 'config.json')).memory?.mode).toBe('off')
  await newSession(window)
  const offMode = await send(window, 'Fourth message with memory off')
  expect(systemText(offMode.body)).not.toContain('Prefers short answers')
  expect(systemText(offMode.body)).toContain('Memory is turned off in the app settings')
  expect(toolNames(offMode.body).filter(name => /memory_read|update_user_preferences|project_memory_append/.test(name))).toEqual([])

  // Back to Use and learn with sensitive topics allowed: the guidance says so.
  await openMemorySettings(window)
  await window.getByRole('radio', { name: /^Use and learn/ }).click()
  await expect.poll(() => readJson(join(profile.configDir, 'config.json')).memory?.mode).toBe('learn')
  await newSession(window)
  const sensitive = await send(window, 'Fifth message with sensitive topics allowed')
  expect(systemText(sensitive.body)).toContain('The user allows sensitive topics in memory')

  expect(pageErrors).toEqual([])
})
