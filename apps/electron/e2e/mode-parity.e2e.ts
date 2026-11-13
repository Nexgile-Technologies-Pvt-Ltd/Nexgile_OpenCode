/**
 * Modes as the Nexgile Coding Agent runs them (mode parity), end to end on the Pi backend:
 *
 * - Spec Sync is told to run the shipped spec audit script by its real path, and Code Architect
 *   to copy the shipped Mermaid runtime: no `{{NEXGILE_…}}` placeholder reaches the model.
 * - Modes that switch or delegate get the MODES list (every mode with its when-to-use).
 * - Each turn names the current mode (`# Current Mode`: slug, name, model).
 * - Pi models get the Coding Agent's `update_todo_list`, and its checklist shows as the turn's
 *   to-do list.
 *
 * The first test runs against the fake model and reads what the agent was offered and told from the
 * recorded requests. The second runs DeepSeek (only with DEEPSEEK_API_KEY) through a recording proxy.
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import {
  lastUserText,
  startFakeLlmServer,
  systemPromptText,
  toolCallsOnPrompt,
  type FakeLlmServer,
  type RecordedRequest,
} from './support/fake-llm-server'
import { DEEPSEEK_MODEL, startRealModelProxy } from './support/real-model-proxy'
import { completeOnboardingWithFakeLlm, sendPrompt } from './support/setup'
import type { AppProfile } from './support/app'

let llm: FakeLlmServer | undefined

test.afterEach(async () => {
  await llm?.close()
  llm = undefined
})

const modeChip = (window: Page) => window.getByRole('button', { name: /^Mode: / })

async function pickMode(window: Page, name: string): Promise<void> {
  await modeChip(window).click()
  await window.getByRole('listbox', { name: 'Mode' }).getByRole('option', { name: new RegExp(`^${name}\\b`) }).click()
}

async function setPermission(window: Page, name: 'Ask' | 'Execute'): Promise<void> {
  await window.getByRole('button', { name: /^Permissions:/ }).click()
  await window.getByRole('option', { name: new RegExp(`^${name}`) }).click()
  await expect(window.getByRole('button', { name: new RegExp(`^Permissions: ${name}`) })).toBeVisible()
}

const isAgentRequest = (r: RecordedRequest) => r.body?.stream === true && Array.isArray(r.body?.tools) && r.body.tools.length > 0

async function agentRequest(text: string, from = 0): Promise<RecordedRequest> {
  let found: RecordedRequest | undefined
  await expect.poll(() => {
    found = llm!.requests.slice(from).find(r => isAgentRequest(r) && lastUserText(r.body).includes(text))
    return !!found
  }, { timeout: 90_000 }).toBe(true)
  return found!
}

function offeredTools(request: RecordedRequest): string[] {
  return (request.body.tools as any[]).map(t => t?.function?.name ?? t?.name)
}

/** A trusted project folder as the workspace's working directory, then a new chat in it. */
async function openProjectChat(window: Page, profile: AppProfile, project: string): Promise<void> {
  const workspacesDir = join(profile.configDir, 'workspaces')
  const [workspaceSlug] = readdirSync(workspacesDir)
  const workspaceConfigPath = join(workspacesDir, workspaceSlug!, '.nexgile', 'config.json')
  const workspaceConfig = JSON.parse(readFileSync(workspaceConfigPath, 'utf-8'))
  workspaceConfig.defaults = { ...(workspaceConfig.defaults ?? {}), workingDirectory: project }
  writeFileSync(workspaceConfigPath, JSON.stringify(workspaceConfig, null, 2))
  await window.locator('[data-tutorial="new-chat-button"]').click()
  await window.getByRole('button', { name: 'Trust folder' }).click()
  await expect(window.getByRole('button', { name: 'Trust folder' })).toHaveCount(0)
}

const CHECKLIST = '[x] Read the failing test\n[-] Add a temporary debug log | Adding a temporary debug log\n[ ] Remove the debug log'

test('mode prompts: shipped script paths, MODES list, current mode, Pi to-do list', async ({ launch, profile }) => {
  test.setTimeout(300_000)
  const project = join(profile.home, 'project')
  mkdirSync(project, { recursive: true })

  llm = await startFakeLlmServer({
    reply: 'Mode reply.',
    respond: toolCallsOnPrompt({
      TODO_STEPS: [{ name: 'update_todo_list', arguments: { todos: CHECKLIST } }],
    }),
  })
  const { window, pageErrors } = await launch()
  await completeOnboardingWithFakeLlm(window, llm)
  await openProjectChat(window, profile, project)
  await setPermission(window, 'Execute')

  // Spec Sync: the audit command names the shipped script, which exists; the MODES list; the current mode
  await pickMode(window, 'Spec Sync')
  let from = llm.requests.length
  await sendPrompt(window, 'sync the wiki SPEC_SYNC')
  const specSync = await agentRequest('SPEC_SYNC', from)
  const specPrompt = systemPromptText(specSync.body)
  expect(specPrompt).toContain('<mode slug="spec-sync" name="Spec Sync">')
  expect(specPrompt).not.toContain('{{NEXGILE_')
  const audit = specPrompt.match(/node "([^"]+spec-audit\.mjs)" --root \./)
  expect(audit).not.toBeNull()
  expect(existsSync(audit![1]!)).toBe(true)
  expect(specPrompt).toContain('====\n\nMODES\n\n- These are the currently available modes:\n')
  expect(specPrompt).toContain('  * "Tester" mode (tester) - ')
  expect(lastUserText(specSync.body)).toContain('# Current Mode\n<slug>spec-sync</slug>\n<name>Spec Sync</name>\n<model>fake-model</model>')
  expect(offeredTools(specSync)).toContain('update_todo_list')

  // Code Architect: the Mermaid runtime it copies is the shipped one
  await window.locator('[data-tutorial="new-chat-button"]').click()
  await pickMode(window, 'Code Architect')
  from = llm.requests.length
  await sendPrompt(window, 'map the code ARCHITECT')
  const architect = await agentRequest('ARCHITECT', from)
  const architectPrompt = systemPromptText(architect.body)
  expect(architectPrompt).not.toContain('{{NEXGILE_')
  const mermaid = architectPrompt.match(/cp "([^"]+\/mermaid\.min\.js)" "agent_generated\/architecture\/diagrams\/mermaid\.min\.js"/)
  expect(mermaid).not.toBeNull()
  expect(existsSync(mermaid![1]!)).toBe(true)
  expect(lastUserText(architect.body)).toContain('<slug>code-architect</slug>')

  // Debug: update_todo_list's checklist shows as the turn's to-do list
  await window.locator('[data-tutorial="new-chat-button"]').click()
  await setPermission(window, 'Execute')
  await pickMode(window, 'Debug')
  from = llm.requests.length
  await sendPrompt(window, 'plan the fix TODO_STEPS')
  const debugTurn = await agentRequest('TODO_STEPS', from)
  const todoTool = (debugTurn.body.tools as any[]).find(t => (t?.function?.name ?? t?.name) === 'update_todo_list')
  expect(todoTool.function.description).toContain('Replace the entire TODO list with an updated checklist reflecting the current state.')
  await expect(window.getByText('Tool result: Todo list updated successfully.').first()).toBeVisible({ timeout: 60_000 })
  await window.getByRole('button', { name: /^\d+ steps?/ }).last().click()
  await expect(window.getByText('Todo list', { exact: true }).first()).toBeVisible()
  await expect(window.getByText('Read the failing test').first()).toBeVisible()
  // The in-progress item shows what is being done (its active form)
  await expect(window.getByText('Adding a temporary debug log').first()).toBeVisible()
  await expect(window.getByText('Remove the debug log').first()).toBeVisible()
  await window.screenshot({ path: test.info().outputPath('mode-parity-todo-list.png') })
  expect(pageErrors).toEqual([])
})

test('DeepSeek in Debug mode keeps a to-do list and knows its mode', async ({ launch, profile }) => {
  const apiKey = process.env.DEEPSEEK_API_KEY
  test.skip(!apiKey, 'needs DEEPSEEK_API_KEY')
  test.setTimeout(300_000)
  const project = join(profile.home, 'project')
  mkdirSync(project, { recursive: true })
  writeFileSync(join(project, 'README.md'), '# Demo\n')

  const proxy = await startRealModelProxy({ apiKey: apiKey! })
  llm = proxy
  const { window, pageErrors } = await launch()
  await completeOnboardingWithFakeLlm(window, proxy, DEEPSEEK_MODEL)
  await openProjectChat(window, profile, project)
  await setPermission(window, 'Execute')
  await pickMode(window, 'Debug')

  await sendPrompt(window, 'Use your to-do list tool now to record exactly these three steps: "Read README.md" (in progress), "Add a temporary debug log", "Remove the debug log". Do not do the steps. Then reply with one line, MODE=<slug>, where <slug> is the slug of the mode you are in right now as your current mode details name it.')
  await expect.poll(() => proxy.toolCalls().some(call => call.name === 'update_todo_list'), { timeout: 180_000 }).toBe(true)
  const call = proxy.toolCalls().find(c => c.name === 'update_todo_list')!
  expect(typeof call.arguments.todos).toBe('string')
  expect(call.arguments.todos).toMatch(/\[[ x-]\]/)
  // The reply names the mode the turn said it is in
  await expect(window.getByText(/MODE=debug/).first()).toBeVisible({ timeout: 120_000 })
  await window.getByRole('button', { name: /^\d+ steps?/ }).last().click()
  await expect(window.getByText('Todo list', { exact: true }).first()).toBeVisible()
  await expect(window.getByText(/Remove the debug log/i).first()).toBeVisible()
  await window.screenshot({ path: test.info().outputPath('mode-parity-deepseek.png') })
  const agentTurns = proxy.requests.filter(isAgentRequest)
  expect(lastUserText(agentTurns[0]!.body)).toContain('<slug>debug</slug>')
  expect(pageErrors).toEqual([])
})
