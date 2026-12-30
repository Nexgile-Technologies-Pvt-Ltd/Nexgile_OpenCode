/**
 * Modes as the Nexgile Coding Agent runs them (mode parity), end to end on the Pi backend:
 *
 * - Spec Sync is told to run the shipped spec audit script by its real path, and Code Architect
 *   to copy the shipped Mermaid runtime: no `{{NEXGILE_…}}` placeholder reaches the model.
 * - Modes that switch or delegate get the MODES list (every mode with its when-to-use).
 * - Each turn names the current mode (`# Current Mode`: slug, name, model).
 * - Pi models get the Coding Agent's `update_todo_list`, and its checklist shows as the turn's
 *   to-do list.
 * - plan_exit answers as the agent's plan review: Review sends comments on selected plan text
 *   and overall feedback, plan_exit refuses the same file unchanged, a typed reply keeps planning,
 *   Start a new session opens Code with a pointer to the plan file.
 * - spec_checkpoint (Spec mode only) shows the spec's card (phase, counts, Open) with the agent's
 *   answers: Keep refining sends the words typed with it, the same document unchanged is refused,
 *   Proceed approves the phase on the spec's page so the next document may be written.
 *
 * The first test runs against the fake model and reads what the agent was offered and told from the
 * recorded requests. The second runs DeepSeek (only with DEEPSEEK_API_KEY) through a recording proxy.
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import {
  lastUserText,
  startFakeLlmServer,
  systemPromptText,
  toolCallsOnPrompt,
  toolResultTexts,
  type FakeLlmServer,
  type RecordedRequest,
} from './support/fake-llm-server'
import { DEEPSEEK_MODEL, startRealModelProxy } from './support/real-model-proxy'
import { completeOnboardingWithFakeLlm, sendPrompt } from './support/setup'
import { closeSettings, openSettingsPage } from './support/settings-dialog'
import type { AppProfile } from './support/app'
import { composerForm, pickMode } from './support/modes'
import { isWritten } from './support/files'

let llm: FakeLlmServer | undefined

test.afterEach(async () => {
  await llm?.close()
  llm = undefined
})

async function setPermission(window: Page, name: 'Manual' | 'Bypass permissions'): Promise<void> {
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
  await setPermission(window, 'Bypass permissions')

  // Spec Sync: the audit command names the shipped script, which exists; the MODES list; the current mode
  await pickMode(window, 'spec-sync')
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
  await pickMode(window, 'code-architect')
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
  await setPermission(window, 'Bypass permissions')
  await pickMode(window, 'debug')
  from = llm.requests.length
  await sendPrompt(window, 'plan the fix TODO_STEPS')
  const debugTurn = await agentRequest('TODO_STEPS', from)
  const todoTool = (debugTurn.body.tools as any[]).find(t => (t?.function?.name ?? t?.name) === 'update_todo_list')
  expect(todoTool.function.description).toContain('Replace the entire TODO list with an updated checklist reflecting the current state.')
  await expect(window.getByText('Tool result: Todo list updated successfully.').first()).toBeVisible({ timeout: 60_000 })
  // The turn's step row says what its steps did
  await window.getByRole('button', { name: 'Updated the to-do list', exact: true }).last().click()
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
  await setPermission(window, 'Bypass permissions')
  await pickMode(window, 'debug')

  await sendPrompt(window, 'Use your to-do list tool now to record exactly these three steps: "Read README.md" (in progress), "Add a temporary debug log", "Remove the debug log". Do not do the steps. Then reply with one line, MODE=<slug>, where <slug> is the slug of the mode you are in right now as your current mode details name it.')
  await expect.poll(() => proxy.toolCalls().some(call => call.name === 'update_todo_list'), { timeout: 180_000 }).toBe(true)
  const call = proxy.toolCalls().find(c => c.name === 'update_todo_list')!
  expect(typeof call.arguments.todos).toBe('string')
  expect(call.arguments.todos).toMatch(/\[[ x-]\]/)
  // The reply names the mode the turn said it is in
  await expect(window.getByText(/MODE=debug/).first()).toBeVisible({ timeout: 120_000 })
  // The turn's work log row (named for what its steps did), beside its ⋯ menu
  await window.locator('button[aria-expanded]:has(+ * [aria-label="More turn actions"])').last().click()
  await expect(window.getByText('Todo list', { exact: true }).first()).toBeVisible()
  await expect(window.getByText(/Remove the debug log/i).first()).toBeVisible()
  await window.screenshot({ path: test.info().outputPath('mode-parity-deepseek.png') })
  const agentTurns = proxy.requests.filter(isAgentRequest)
  expect(lastUserText(agentTurns[0]!.body)).toContain('<slug>debug</slug>')
  expect(pageErrors).toEqual([])
})

test('questions with clickable answers: follow-up (mode switch, approval) and question sets', async ({ launch, profile }) => {
  test.setTimeout(300_000)
  const project = join(profile.home, 'project')
  mkdirSync(project, { recursive: true })
  llm = await startFakeLlmServer({
    reply: 'Mode reply.',
    respond: toolCallsOnPrompt({
      ASK_IMPLEMENT: [{ name: 'mcp__session__ask_followup_question', arguments: { question: 'Would you like me to implement this feature?', follow_up: [{ text: 'Yes, implement it now', mode: 'code' }, { text: 'No, just plan it out', mode: 'plan' }], approval: null } }],
      ASK_PUSH: [{ name: 'mcp__session__ask_followup_question', arguments: { question: 'Push branch fix/login and open a pull request?', follow_up: [{ text: 'Yes, push and open the pull request', mode: null }, { text: 'No, keep the changes local', mode: null }], approval: true } }],
      ASK_SET: [{ name: 'mcp__session__ask_questions', arguments: { questions: [
        { header: 'Database', question: 'Which database?', options: [{ label: 'SQLite (Recommended)', description: 'A local file' }, { label: 'Postgres', description: 'A server' }], multiple: null, default: 'SQLite (Recommended)' },
        { header: 'Extras', question: 'Which extras?', options: [{ label: 'Auth', description: 'Sign-in' }, { label: 'Billing', description: 'Payments' }], multiple: true, default: null },
      ] } }],
    }),
  })
  const { window, pageErrors } = await launch()
  await completeOnboardingWithFakeLlm(window, llm)
  await openProjectChat(window, profile, project)
  await setPermission(window, 'Manual')
  await pickMode(window, 'chat')

  // A follow-up question: its suggestions are buttons; the one naming Code switches the chat to Code
  let from = llm.requests.length
  await sendPrompt(window, 'should we ASK_IMPLEMENT')
  const askTurn = await agentRequest('ASK_IMPLEMENT', from)
  expect(offeredTools(askTurn)).toEqual(expect.arrayContaining(['mcp__session__ask_followup_question', 'mcp__session__ask_questions']))
  const card = window.locator('[data-user-question="followup"]').filter({ visible: true })
  await expect(card).toBeVisible({ timeout: 60_000 })
  await expect(card.locator('[data-user-question-text]')).toHaveText('Would you like me to implement this feature?')
  await expect(card.locator('[data-user-question-mode="code"]')).toHaveText('Switches to Code')
  await window.screenshot({ path: test.info().outputPath('mode-parity-followup.png') })
  await card.locator('[data-user-question-suggestion="0"]').click()
  await expect(window.getByText(/Tool result: <user_message>/).first()).toBeVisible({ timeout: 60_000 })
  await expect(composerForm(window)).toHaveAttribute('data-composer-mode', 'code')
  const continued = await agentRequest('Continue the task in Code mode.', from)
  expect(lastUserText(continued.body)).toContain('This session switched to Code mode')

  // An approval question says so; the user's own words answer it
  await window.locator('[data-tutorial="new-chat-button"]').click()
  await setPermission(window, 'Manual')
  from = llm.requests.length
  await sendPrompt(window, 'ship ASK_PUSH')
  const approval = window.locator('[data-user-question-approval="true"]').filter({ visible: true })
  await expect(approval).toBeVisible({ timeout: 60_000 })
  await expect(approval).toContainText('The agent asks for your approval')
  await approval.locator('[data-user-question-own]').fill('Push it as a draft pull request')
  await approval.locator('[data-user-question-send]').click()
  await expect(window.getByText(/Push it as a draft pull request/).nth(0)).toBeVisible({ timeout: 60_000 })
  // (the answered card shows the words at once; the model reads them on its next request)
  await expect.poll(() => llm!.requests.slice(from).some(r => (r.body?.messages ?? []).some((m: any) => m.role === 'tool' && String(m.content).includes('<user_message>\nPush it as a draft pull request\n</user_message>'))), { timeout: 60_000 }).toBe(true)

  // A question set: the default is picked, several extras can be picked; Submit sends them all
  await window.locator('[data-tutorial="new-chat-button"]').click()
  await setPermission(window, 'Manual')
  from = llm.requests.length
  await sendPrompt(window, 'set up ASK_SET')
  const set = window.locator('[data-user-question="questions"]').filter({ visible: true })
  await expect(set).toBeVisible({ timeout: 60_000 })
  await expect(set.locator('[data-user-question-option="SQLite (Recommended)"] input')).toBeChecked()
  await set.locator('[data-user-question-option="Postgres"]').click()
  await set.locator('[data-user-question-option="Auth"]').click()
  await set.locator('[data-user-question-option="Billing"]').click()
  await window.screenshot({ path: test.info().outputPath('mode-parity-questions.png') })
  await set.locator('[data-user-question-submit]').click()
  await expect.poll(() => llm!.requests.slice(from).some(r => (r.body?.messages ?? []).some((m: any) => m.role === 'tool' && String(m.content).includes('User has answered your questions: "Which database?"="Postgres", "Which extras?"="Auth, Billing".'))), { timeout: 60_000 }).toBe(true)
  expect(pageErrors).toEqual([])
})

test('DeepSeek asks with clickable answers and goes on with the one picked', async ({ launch, profile }) => {
  const apiKey = process.env.DEEPSEEK_API_KEY
  test.skip(!apiKey, 'needs DEEPSEEK_API_KEY')
  test.setTimeout(300_000)
  const project = join(profile.home, 'project')
  mkdirSync(project, { recursive: true })
  const proxy = await startRealModelProxy({ apiKey: apiKey! })
  llm = proxy
  const { window, pageErrors } = await launch()
  await completeOnboardingWithFakeLlm(window, proxy, DEEPSEEK_MODEL)
  await openProjectChat(window, profile, project)
  await pickMode(window, 'chat')
  await sendPrompt(window, 'I want a greeting. Use your ask_followup_question tool to ask me which language it should be in, suggesting exactly "French" and "German". Then reply with the greeting in the language I pick, and nothing else.')
  const card = window.locator('[data-user-question="followup"]').filter({ visible: true })
  await expect(card).toBeVisible({ timeout: 180_000 })
  await card.getByRole('button', { name: /German/ }).click()
  await expect.poll(() => proxy.requests.some(r => (r.body?.messages ?? []).some((m: any) => m.role === 'tool' && String(m.content).includes('<user_message>\nGerman\n</user_message>'))), { timeout: 120_000 }).toBe(true)
  await expect(window.getByText(/Hallo|Guten Tag/i).first()).toBeVisible({ timeout: 120_000 })
  expect(proxy.toolCalls().map(c => c.name)).toContain('mcp__session__ask_followup_question')
  await window.screenshot({ path: test.info().outputPath('mode-parity-deepseek-question.png') })
  expect(pageErrors).toEqual([])
})

const visible = (locator: ReturnType<Page['locator']>) => locator.filter({ visible: true }).first()

/**
 * The plan's preview beside the chat. A newly presented plan opens it by itself; the plan card's
 * Open preview (shown only while it is closed) brings it back.
 */
async function showPlanPreview(window: Page): Promise<void> {
  const dock = window.locator('[data-plan-preview-dock]')
  if (!await dock.isVisible()) await window.locator('[data-plan-preview]').last().click()
  await expect(dock).toBeVisible()
  await expect(window.locator('[data-plan-preview]')).toHaveCount(0)
}

test('switch_mode and sub-tasks ask first in Auto, until "Always allow" is on in Settings', async ({ launch, profile }) => {
  test.setTimeout(300_000)
  const project = join(profile.home, 'project')
  mkdirSync(project, { recursive: true })
  llm = await startFakeLlmServer({
    reply: 'Mode reply.',
    respond: toolCallsOnPrompt({
      SWITCH_NOW: [{ name: 'mcp__session__switch_mode', arguments: { mode_slug: 'code', reason: 'The user asked for a change' } }],
      DELEGATE_NOW: [{ name: 'mcp__session__new_task', arguments: { mode: 'ask', message: 'Explain the build script' } }],
    }),
  })
  const { window, pageErrors } = await launch()
  await completeOnboardingWithFakeLlm(window, llm)
  await openProjectChat(window, profile, project)
  // New chats start in Auto
  await expect(window.getByRole('button', { name: /^Permissions: Auto/ })).toBeVisible()
  await pickMode(window, 'chat')

  // 1. switch_mode asks; denied, the chat stays in Chat
  await sendPrompt(window, 'make the change SWITCH_NOW')
  await expect(visible(window.getByText('Permission required'))).toBeVisible({ timeout: 60_000 })
  await expect(visible(window.getByText('Switch to Code mode: The user asked for a change'))).toBeVisible()
  await window.screenshot({ path: test.info().outputPath('mode-parity-switch-asks.png') })
  await visible(window.getByRole('button', { name: 'No', exact: true })).click()
  await expect(window.getByText(/^Tool result: /).last()).toBeVisible({ timeout: 60_000 })
  await expect(composerForm(window)).toHaveAttribute('data-composer-mode', 'chat')

  // 2. new_task asks too (Chat's slug is "ask", as in the Coding Agent)
  await sendPrompt(window, 'hand it off DELEGATE_NOW')
  await expect(visible(window.getByText('Start a sub-task in Chat mode: Explain the build script'))).toBeVisible({ timeout: 60_000 })
  await visible(window.getByRole('button', { name: 'No', exact: true })).click()
  await expect(visible(window.getByText('Start a sub-task in Chat mode: Explain the build script'))).toBeHidden({ timeout: 60_000 })

  // 3. Settings → Permissions → Always allow mode switch: off by default; on, switch_mode no longer asks
  await openSettingsPage(window, 'Permissions')
  // The switches are on the Global permissions tab
  await window.getByRole('tab', { name: 'Global permissions', exact: true }).click()
  const modeSwitch = window.getByTestId('always-allow-mode-switch')
  await expect(modeSwitch).toHaveAttribute('data-state', 'off')
  await expect(window.getByTestId('always-allow-subtasks')).toHaveAttribute('data-state', 'off')
  await modeSwitch.getByRole('switch').click()
  await expect(modeSwitch).toHaveAttribute('data-state', 'on')
  await window.screenshot({ path: test.info().outputPath('mode-parity-always-allow-settings.png') })
  await closeSettings(window)
  await expect.poll(() => JSON.parse(readFileSync(join(profile.configDir, 'config.json'), 'utf-8')).alwaysAllowModeSwitch).toBe(true)

  const from = llm.requests.length
  await sendPrompt(window, 'make the change now SWITCH_NOW')
  await expect(composerForm(window)).toHaveAttribute('data-composer-mode', 'code', { timeout: 60_000 })
  await agentRequest('Continue the task in Code mode.', from)
  await expect(visible(window.getByText('Switch to Code mode: The user asked for a change'))).toHaveCount(0)
  expect(pageErrors).toEqual([])
})

test('DeepSeek: its switch_mode waits for the person in Auto', async ({ launch, profile }) => {
  const apiKey = process.env.DEEPSEEK_API_KEY
  test.skip(!apiKey, 'needs DEEPSEEK_API_KEY')
  test.setTimeout(300_000)
  const project = join(profile.home, 'project')
  mkdirSync(project, { recursive: true })
  const proxy = await startRealModelProxy({ apiKey: apiKey! })
  llm = proxy
  const { window, pageErrors } = await launch()
  await completeOnboardingWithFakeLlm(window, proxy, DEEPSEEK_MODEL)
  await openProjectChat(window, profile, project)
  await pickMode(window, 'chat')
  await sendPrompt(window, 'Please create a file hello.txt containing "hi". You cannot edit files in this mode, so call your switch_mode tool to switch to Code mode first.')
  await expect(visible(window.getByText('Permission required'))).toBeVisible({ timeout: 180_000 })
  await expect(visible(window.getByText(/Switch to Code mode/))).toBeVisible()
  // The prompt takes the composer's place: the header names the mode
  await expect(window.locator('[data-chat-header-mode="chat"]')).toBeVisible()
  await window.screenshot({ path: test.info().outputPath('mode-parity-deepseek-switch-asks.png') })
  await visible(window.getByRole('button', { name: 'Yes', exact: true })).click()
  await expect(composerForm(window)).toHaveAttribute('data-composer-mode', 'code', { timeout: 60_000 })
  expect(proxy.toolCalls().map(c => c.name)).toContain('mcp__session__switch_mode')
  await expect.poll(() => existsSync(join(project, 'hello.txt')), { timeout: 180_000 }).toBe(true)
  expect(pageErrors).toEqual([])
})

test('plan review: direct comments and feedback, a typed reply, Start a new session', async ({ launch, profile }) => {
  test.setTimeout(420_000)
  const project = join(profile.home, 'project')
  mkdirSync(project, { recursive: true })
  const planFile = join(project, 'login-plan.md')
  llm = await startFakeLlmServer({
    reply: 'Mode reply.',
    respond: body => {
      const text = lastUserText(body)
      if (text.startsWith('<plan_preview_edit>')) {
        const edit = JSON.parse(text.replace('<plan_preview_edit>', '').replace('</plan_preview_edit>', ''))
        return { content: JSON.stringify(edit.selection
          ? { find: 'Add the tests', replace: 'Add the tests with bun test' }
          : { find: edit.markdown, replace: edit.markdown.replace('Add the form', 'Add the email field\n2. Add the submit button') }) }
      }
      return toolCallsOnPrompt({
      PLAN_V1: [{ name: 'write', arguments: { path: 'login-plan.md', content: '# Login plan\n\n1. Add the form\n2. Add the tests\n\n| Field | Required |\n| --- | --- |\n| Email | Yes |\n\n```ts\nconst valid = true\n```\n' } }],
      PLAN_V2: [{ name: 'write', arguments: { path: 'login-plan.md', content: '# Login plan\n\n1. Add the form\n2. Add the tests with bun test\n' } }],
      PLAN_V3: [{ name: 'write', arguments: { path: 'login-plan.md', content: '# Login plan\n\n1. Add the form\n' } }],
      PLAN_EXIT: [{ name: 'mcp__session__plan_exit', arguments: { path: planFile } }],
      })(body)
    },
  })
  const { window, pageErrors } = await launch()
  const consoleErrors: string[] = []
  const failedRequests: string[] = []
  window.on('console', message => { if (message.type() === 'error') consoleErrors.push(message.text()) })
  window.on('requestfailed', request => failedRequests.push(`${request.url()}: ${request.failure()?.errorText}`))
  await completeOnboardingWithFakeLlm(window, llm)
  await openProjectChat(window, profile, project)
  await setPermission(window, 'Bypass permissions')
  await pickMode(window, 'plan')

  const toolTurnDone = async (prompt: string) => {
    const from = llm!.requests.length
    await sendPrompt(window, prompt)
    await expect.poll(() => llm!.requests.slice(from).some(r => r.body?.messages?.at(-1)?.role === 'tool'), { timeout: 90_000 }).toBe(true)
  }
  const planCards = window.locator('[data-plan-exit-choice="implement"]')

  await toolTurnDone('write the plan PLAN_V1')
  await toolTurnDone('done PLAN_EXIT')
  await expect(planCards).toHaveCount(1, { timeout: 60_000 })

  // Preview uses the right-side dock, leaving the chat usable without a modal.
  const preview = window.locator('[data-plan-preview-dock]')
  await expect(preview).toBeVisible({ timeout: 60_000 })
  // Open: the plan card shows only Copy and the time; Open preview comes back once it is closed
  await expect(window.locator('[data-plan-preview]')).toHaveCount(0)
  const reviewCard = preview.locator('[data-plan-review-card]')
  await expect(reviewCard).toBeHidden()
  const headingBeforeReview = await preview.getByRole('heading', { name: 'Login plan', exact: true }).boundingBox()
  const toolbarBounds = await preview.locator('[data-plan-preview-toolbar]').boundingBox()
  expect(toolbarBounds!.y + toolbarBounds!.height).toBeLessThan(headingBeforeReview!.y)
  await expect(preview.locator('[data-plan-preview-undo]')).toBeVisible()
  await preview.locator('[data-plan-exit-choice="refine"]').click()
  await expect(reviewCard).toBeVisible()
  const reviewBounds = await reviewCard.boundingBox()
  expect(reviewBounds!.width).toBeLessThanOrEqual(362)
  expect(reviewBounds!.height).toBeLessThanOrEqual(362)
  expect((await preview.getByRole('heading', { name: 'Login plan', exact: true }).boundingBox())!.y).toBe(headingBeforeReview!.y)
  await preview.locator('[data-plan-exit-choice="refine"]').click()
  await expect(reviewCard).toBeHidden()
  await preview.locator('[data-plan-exit-choice="refine"]').click()
  await preview.locator('[data-plan-exit-feedback]').press('Escape')
  await expect(reviewCard).toBeHidden()
  await expect(preview).toBeVisible()
  await expect(window.getByRole('dialog')).toHaveCount(0)
  const composer = window.locator('[contenteditable="true"]').first()
  await expect(composer).toBeVisible()
  await expect(composer).toBeEditable()
  const chatBounds = await composer.boundingBox()
  const previewBounds = await preview.boundingBox()
  expect(previewBounds!.x).toBeGreaterThanOrEqual(chatBounds!.x + chatBounds!.width)
  await expect(preview.getByRole('heading', { name: 'Login plan', exact: true })).toBeVisible()
  await expect(preview.getByRole('table')).toContainText('Email')
  await expect(preview.locator('pre')).toContainText('const valid = true')
  await expect(preview.getByRole('complementary', { name: 'Review comments' })).toBeVisible()
  await preview.getByRole('listitem').filter({ hasText: /^Add the tests$/ }).hover()
  await preview.getByRole('button', { name: 'Comment this line', exact: true }).click()
  await window.getByPlaceholder('Add a comment…').fill('Elaborate only this passage, preserving every other section. '.repeat(12))
  await expect(window.locator('[data-ca-annotation-island="true"]').getByText('Comment', { exact: true })).toBeInViewport({ ratio: 1 })
  await expect(window.getByRole('button', { name: 'Save', exact: true })).toBeInViewport({ ratio: 1 })
  await window.getByPlaceholder('Add a comment…').fill('Use bun test')
  await window.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(preview.locator('[data-plan-exit-choice="refine"] [data-plan-exit-comment-count="1"]')).toBeVisible()
  const panel = preview.locator('[data-plan-exit-review]')
  await expect(panel.locator('[data-plan-exit-comment]')).toHaveCount(1)
  await expect(panel).toContainText('Use bun test')
  await expect(panel).toContainText('1 comment waiting')
  await panel.locator('[data-plan-exit-feedback]').fill('Smaller steps')
  // Closing and reopening the preview keeps saved comments and the feedback draft.
  await preview.getByRole('button', { name: 'Close', exact: true }).click()
  await expect(preview).toHaveCount(0)
  await expect(window.locator('[data-plan-preview]')).toHaveText('Open preview')
  await window.locator('[data-plan-preview]').click()
  await expect(window.locator('[data-plan-preview]')).toHaveCount(0)
  await expect(panel.locator('[data-plan-exit-feedback]')).toHaveValue('Smaller steps')
  await expect(panel).toContainText('Use bun test')
  // Removing a second comment must not remove the first or send a request to the agent.
  const beforeComment = llm.requests.length
  await preview.getByRole('button', { name: 'Close review', exact: true }).click()
  await preview.getByRole('listitem').filter({ hasText: /^Add the form$/ }).click({ clickCount: 3 })
  // Exercise keyboard activation too; the first comment above uses a pointer click.
  await window.getByRole('button', { name: 'Comment', exact: true }).press('Enter')
  await window.getByPlaceholder('Add a comment…').fill('Temporary comment')
  await window.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(panel.locator('[data-plan-exit-comment]')).toHaveCount(2)
  await panel.getByRole('button', { name: 'Delete comment 2' }).click()
  await expect(panel.locator('[data-plan-exit-comment]')).toHaveCount(1)
  expect(llm.requests.length).toBe(beforeComment)
  await window.screenshot({ path: test.info().outputPath('mode-parity-plan-review.png') })
  const desktopSize = await window.evaluate(() => ({ width: innerWidth, height: innerHeight }))
  await window.setViewportSize({ width: 780, height: 800 })
  await panel.locator('[data-plan-exit-submit]').scrollIntoViewIfNeeded()
  await expect(panel.locator('[data-plan-exit-submit]')).toBeVisible()
  expect(await preview.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true)
  await window.screenshot({ path: test.info().outputPath('mode-parity-plan-review-narrow.png') })
  await window.setViewportSize(desktopSize)
  let from = llm.requests.length
  await panel.locator('[data-plan-exit-submit]').click()
  await expect(panel.locator('[data-plan-exit-submit]')).toBeHidden()
  await preview.locator('[data-plan-exit-choice="refine"]').click()
  await expect(panel).toContainText('Changes applied to this plan.', { timeout: 60_000 })
  await expect(panel.locator('[data-plan-comment-applied]')).toHaveCount(1)
  await expect(panel.locator('[data-plan-exit-feedback]')).toHaveValue('')
  expect(readFileSync(planFile, 'utf8')).toContain('Add the email field')
  expect(readFileSync(planFile, 'utf8')).toContain('Add the tests with bun test')
  const edits = llm.requests.slice(from).filter(request => lastUserText(request.body).startsWith('<plan_preview_edit>'))
  expect(edits).toHaveLength(2)
  expect(edits.every(request => !request.body.tools?.length)).toBe(true)
  expect(llm.requests.slice(from).some(request => lastUserText(request.body).includes('Revise that file as the user asks below'))).toBe(false)
  await expect(window.locator('[data-plan-exit-comment-count]')).toHaveCount(0)
  await preview.getByRole('button', { name: 'Close', exact: true }).click()
  await expect(preview).toHaveCount(0)

  // Revised in the same card; a reply typed in the chat keeps planning, with guidance
  await toolTurnDone('revise PLAN_V2')
  await toolTurnDone('done PLAN_EXIT')
  await expect(planCards).toHaveCount(1, { timeout: 60_000 })
  from = llm.requests.length
  await sendPrompt(window, 'Make it shorter please')
  const replyTurn = await agentRequest('Make it shorter please', from)
  expect(lastUserText(replyTurn.body)).toContain('The user answered in their own words instead of choosing an option.')
  await expect(window.locator('[data-plan-exit-decision="refine"]')).toHaveText('Kept planning')
  await expect(planCards).toHaveCount(0)

  // A direct edit also recovers an older review's decision without reloading the chat.
  await showPlanPreview(window)
  await preview.locator('[data-plan-exit-choice="refine"]').click()
  await preview.locator('[data-plan-exit-feedback]').fill('Smaller steps')
  await preview.locator('[data-plan-exit-submit]').click()
  await expect(preview).toContainText('Changes applied to this plan.', { timeout: 60_000 })
  await expect(preview.locator('[data-plan-exit-choice="implement"]')).toBeVisible()
  await preview.getByRole('button', { name: 'Close', exact: true }).click()
  await expect(planCards).toHaveCount(1)

  // Start a new session: a Code session whose first message points at the plan file
  await toolTurnDone('shorter PLAN_V3')
  await toolTurnDone('done PLAN_EXIT')
  await expect(planCards).toHaveCount(1, { timeout: 60_000 })
  await showPlanPreview(window)
  await preview.locator('[data-plan-exit-choice="refine"]').click()
  await preview.locator('[data-plan-exit-feedback]').fill('Keep the implementation minimal')
  from = llm.requests.length
  await preview.locator('[data-plan-exit-choice="fresh"]').click()
  const freshTurn = await agentRequest('Read this file first and treat it as the source of truth for implementation.', from)
  expect(lastUserText(freshTurn.body)).toContain(`Plan file: ${planFile}\nRead this file first and treat it as the source of truth for implementation.`)
  expect(lastUserText(freshTurn.body)).toContain('Keep the implementation minimal')
  await expect(composerForm(window)).toHaveAttribute('data-composer-mode', 'code')
  expect(offeredTools(freshTurn)).toEqual(expect.arrayContaining(['write', 'edit', 'bash']))
  expect(pageErrors).toEqual([])
  expect(consoleErrors).toEqual([])
  expect(failedRequests).toEqual([])
})

test('plan preview follows file changes and repeated selected-section reviews in the same dock', async ({ launch, profile }) => {
  test.setTimeout(300_000)
  const project = join(profile.home, 'project')
  mkdirSync(project, { recursive: true })
  const planFile = join(project, 'preview-plan.md')
  const unrelated = '\n\n## Validation\n\nReject invalid email addresses. Keep all validation rules and regression tests.\n'
  const passage = 'Show **each saved entry** with name, email, message and a formatted timestamp. Persist in `localStorage`;\nno backend.'
  const original = '# Feedback plan\n\n## Saved entries\n\n' + passage + unrelated
  const shortened = '# Feedback plan\n\n## Saved entries\n\nShow saved feedback details.' + unrelated
  const expanded = '# Feedback plan\n\n## Saved entries\n\nShow saved feedback details in cards with name, email, message and timestamp.' + unrelated
  writeFileSync(planFile, original)
  let revision = 0
  let releaseEdit: (() => void) | undefined
  const fallback = toolCallsOnPrompt({
    PREVIEW_EXIT: [{ name: 'mcp__session__plan_exit', arguments: { path: planFile } }],
  })
  llm = await startFakeLlmServer({
    reply: 'Ready.',
    respond: body => {
      const text = lastUserText(body)
      if (text.startsWith('<plan_preview_edit>')) {
        revision++
        return { ...(revision === 3 ? { holdUntil: new Promise<void>(resolve => { releaseEdit = resolve }) } : {}), content: JSON.stringify(revision === 1
          ? { find: original, replace: '# Short plan\nShow entries.\n' }
          : revision === 2
            ? { find: passage, replace: 'Show saved feedback details.' }
            : { find: 'Show saved feedback details.', replace: 'Show saved feedback details in cards with name, email, message and timestamp.' }) }
      }
      return fallback(body)
    },
  })
  const { window, pageErrors } = await launch()
  const consoleErrors: string[] = []
  const failedRequests: string[] = []
  window.on('console', message => { if (message.type() === 'error') consoleErrors.push(message.text()) })
  window.on('requestfailed', request => failedRequests.push(`${request.url()}: ${request.failure()?.errorText}`))
  await completeOnboardingWithFakeLlm(window, llm)
  await openProjectChat(window, profile, project)
  await setPermission(window, 'Bypass permissions')
  await pickMode(window, 'plan')
  await sendPrompt(window, 'Show PREVIEW_EXIT')
  const card = window.locator('[data-plan-card]')
  await expect(card).toHaveCount(1, { timeout: 60_000 })
  const originalCardId = await card.getAttribute('data-plan-card')
  const preview = window.locator('[data-plan-preview-dock]')
  await expect(preview).toContainText('Show each saved entry')
  // It opened by itself: no Open preview on the card while it is open
  await expect(window.locator('[data-plan-preview]')).toHaveCount(0)
  await preview.locator('[data-plan-exit-choice="refine"]').click()

  // External changes refresh the existing panel, without a new response or reopening.
  writeFileSync(planFile, original.replace('Show **each saved entry**', 'Display each saved entry'))
  await expect(preview).toContainText('Display each saved entry')
  await expect(preview.locator('[data-plan-exit-submit]')).toBeHidden()
  writeFileSync(planFile, original)
  await expect(preview.locator('[data-plan-exit-submit]')).toBeVisible()
  // A temporarily missing file leaves the last readable content visible, then recovers.
  renameSync(planFile, `${planFile}.temporarily-missing`)
  await expect(preview.getByRole('status')).toContainText('could not be read')
  await expect(preview).toContainText('Show each saved entry')
  renameSync(`${planFile}.temporarily-missing`, planFile)
  await expect(preview.locator('[data-plan-exit-submit]')).toBeVisible()

  for (const [selection, comment, expected] of [
    ['Show each saved entry with name, email, message and a formatted timestamp. Persist in localStorage; no backend.', 'Make it shorter', shortened],
    ['Show saved feedback details.', 'Elaborate this with the fields to display', expanded],
  ]) {
    const from = llm.requests.length
    await preview.getByRole('button', { name: 'Close review', exact: true }).click()
    await preview.getByText(selection, { exact: true }).hover()
    await preview.getByRole('button', { name: 'Comment this line', exact: true }).click()
    await window.getByPlaceholder('Add a comment…').fill(comment)
    await window.getByRole('button', { name: 'Save', exact: true }).click()
    await expect(preview.locator('[data-plan-exit-comment]').last()).toContainText(comment)
    if (expected === expanded) {
      await expect(preview.getByText('Changes applied to this plan.', { exact: true })).toHaveCount(0)
      await preview.locator('[data-plan-comment-history] summary').click()
      await expect(preview.locator('[data-plan-exit-submit]')).toBeInViewport({ ratio: 1 })
      await preview.locator('[data-plan-comment-history] summary').click()
    }
    await expect(preview.locator('[data-plan-exit-submit]')).toBeInViewport({ ratio: 1 })
    await preview.locator('[data-plan-exit-submit]').click()
    await expect(preview.locator('[data-plan-exit-submit]')).toBeHidden()
    await preview.locator('[data-plan-exit-choice="refine"]').click()
    if (expected === shortened) {
      await expect(preview.getByRole('alert')).toContainText('only the selected passage')
      expect(readFileSync(planFile, 'utf8')).toBe(original)
      expect(llm.requests.slice(from).filter(request => lastUserText(request.body).startsWith('<plan_preview_edit>'))).toHaveLength(1)
      await preview.getByRole('button', { name: 'Retry comment' }).click()
    } else {
      await expect(preview).toContainText('Updating the selected passage')
      await expect(preview.locator('[data-plan-exit-choice="implement"]')).toBeDisabled()
      await expect.poll(() => revision).toBe(3)
      // A preview edit may exceed the ordinary 30-second RPC deadline.
      await new Promise(resolve => setTimeout(resolve, 35_000))
      await expect(preview.getByRole('button', { name: 'Cancel edit' })).toBeVisible()
      await expect(preview.getByRole('button', { name: 'Retry comment' })).toHaveCount(0)
      await expect(window.getByText(`Review of the plan in ${planFile}. Revise the plan by these comments, then present it again.`, { exact: false })).toHaveCount(2)
      expect(readFileSync(planFile, 'utf8')).toBe(shortened)
      await preview.getByRole('button', { name: 'Cancel edit' }).click()
      await expect(preview.getByRole('alert')).toContainText('cancelled')
      expect(readFileSync(planFile, 'utf8')).toBe(shortened)
      releaseEdit?.()
      await preview.getByRole('button', { name: 'Retry comment' }).click()
    }
    await expect.poll(() => readFileSync(planFile, 'utf-8'), { timeout: 60_000 }).toBe(expected)
    expect(readdirSync(project).filter(file => file.endsWith('.md'))).toEqual(['preview-plan.md'])
    await expect(preview.locator('[data-plan-exit-submit]')).toBeVisible({ timeout: 60_000 })
    await expect(preview.locator('[data-plan-comment-applied]')).toHaveCount(expected === shortened ? 1 : 2)
    const history = preview.locator('[data-plan-comment-history]')
    await expect(history).not.toHaveAttribute('open', '')
    await expect(history.locator('[data-plan-comment-applied]').first()).toBeHidden()
    await history.locator('summary').click()
    await expect(history.locator('[data-plan-comment-applied]').first()).toBeVisible()
    await expect(preview.locator('[data-plan-exit-feedback]')).toBeVisible()
    await history.locator('summary').click()
    const requests = llm.requests.slice(from).filter(request => lastUserText(request.body).startsWith('<plan_preview_edit>'))
    expect(requests).toHaveLength(2)
    expect(requests.every(request => !request.body.tools?.length)).toBe(true)
    expect(JSON.parse(lastUserText(requests[0]!.body).replace('<plan_preview_edit>', '').replace('</plan_preview_edit>', '')).selection.replace(/\s+/g, ' ')).toBe(selection)
    await expect(card).toHaveCount(1)
    await expect(card).toHaveAttribute('data-plan-card', originalCardId!)
    await expect(window.getByText('All text outside the selected passage is unchanged.', { exact: true }).first()).toBeVisible()
    await expect(window.getByText(`Review of the plan in ${planFile}. Revise the plan by these comments, then present it again.`, { exact: false }).first()).toBeVisible()
    await expect(card).toContainText(expected === shortened ? 'Show saved feedback details.' : 'Show saved feedback details in cards')
    await expect(window.locator('[data-plan-preview]')).toHaveCount(0)
    await expect(preview).toContainText(expected === shortened ? 'Show saved feedback details.' : 'Show saved feedback details in cards')
    await expect(preview).toContainText('Reject invalid email addresses. Keep all validation rules and regression tests.')
    await expect(window.getByRole('dialog')).toHaveCount(0)
  }
  await preview.getByRole('button', { name: 'Close review', exact: true }).click()
  await preview.getByRole('button', { name: 'View comment', exact: true }).first().click()
  await expect(window.locator('[data-ca-annotation-island="true"]')).toContainText(/Make it shorter|Elaborate this with the fields to display/)
  await window.getByRole('button', { name: 'Edit', exact: true }).click()
  await window.getByPlaceholder('Add a comment…').fill('Elaborate only this passage, preserving every other section. '.repeat(12))
  await expect(window.locator('[data-ca-annotation-island="true"]').getByText('Comment', { exact: true })).toBeInViewport({ ratio: 1 })
  await expect.poll(async () => (await window.locator('[data-ca-annotation-island="true"]').boundingBox())!.y).toBeGreaterThanOrEqual(0)
  await expect(window.getByRole('button', { name: 'Save', exact: true })).toBeInViewport({ ratio: 1 })
  await window.getByRole('button', { name: 'Cancel', exact: true }).click()
  await window.keyboard.press('Escape')
  await preview.locator('[data-plan-exit-choice="refine"]').click()
  await window.screenshot({ path: test.info().outputPath('plan-preview-live-revisions.png') })
  await preview.locator('[data-plan-preview-undo]').click()
  await expect.poll(() => readFileSync(planFile, 'utf8')).toBe(shortened)
  await expect(preview.locator('[data-plan-comment-applied]')).toHaveCount(1)
  await preview.locator('[data-plan-exit-submit]').click()
  await expect.poll(() => readFileSync(planFile, 'utf8')).toBe(expanded)
  await preview.locator('[data-plan-exit-choice="refine"]').click()
  await preview.locator('[data-plan-exit-feedback]').fill('Remember this feedback draft')
  await preview.getByRole('button', { name: 'Close', exact: true }).click()
  await window.locator('[data-plan-preview]').first().click()
  await expect(preview).toContainText('Show saved feedback details in cards')
  await window.reload()
  await expect(card).toHaveCount(1)
  await expect(card).toHaveAttribute('data-plan-card', originalCardId!)
  await expect(card).toContainText('Show saved feedback details in cards')
  await window.locator('[data-plan-preview]').click()
  await expect(preview).toContainText('Show saved feedback details in cards')
  await preview.locator('[data-plan-exit-choice="refine"]').click()
  await expect(preview.locator('[data-plan-exit-submit]')).toBeVisible()
  await expect(preview.locator('[data-plan-exit-feedback]')).toHaveValue('Remember this feedback draft')
  expect(pageErrors).toEqual([])
  expect(consoleErrors).toEqual([])
  expect(failedRequests).toEqual([])
})

test('DeepSeek revises its plan from a Review, then implements it on Proceed', async ({ launch, profile }) => {
  const apiKey = process.env.DEEPSEEK_API_KEY
  test.skip(!apiKey, 'needs DEEPSEEK_API_KEY')
  test.setTimeout(420_000)
  const project = join(profile.home, 'project')
  mkdirSync(project, { recursive: true })
  const proxy = await startRealModelProxy({ apiKey: apiKey! })
  llm = proxy
  const { window, pageErrors } = await launch()
  await completeOnboardingWithFakeLlm(window, proxy, DEEPSEEK_MODEL)
  await openProjectChat(window, profile, project)
  await setPermission(window, 'Bypass permissions')
  await pickMode(window, 'plan')
  await sendPrompt(window, 'Plan a tiny script hello.sh that prints "hello". Keep the plan to two short steps, write it to hello-plan.md in the working folder, then call plan_exit with that path.')
  const proceed = window.locator('[data-plan-exit-choice="implement"]')
  await expect(proceed).toHaveCount(1, { timeout: 180_000 })
  await window.locator('[data-plan-preview-dock] [data-plan-exit-choice="refine"]').click()
  await window.locator('[data-plan-exit-feedback]').fill('Add a step: the script also prints the current date with the date command.')
  await window.locator('[data-plan-exit-submit]').click()
  await expect(window.locator('[data-plan-preview-dock]')).toContainText('Changes applied to this plan.', { timeout: 120_000 })
  await window.locator('[data-plan-preview-dock]').getByRole('button', { name: 'Close', exact: true }).click()
  await expect(proceed).toHaveCount(1)
  // The plan is the file that plan_exit named: some answers follow the tool ("in plansFolderPath"), not the message's folder
  const planPath = resolve(project, String(proxy.toolCalls().find(c => c.name === 'mcp__session__plan_exit')!.arguments.path))
  expect(readFileSync(planPath, 'utf-8')).toMatch(/date/i)
  await window.screenshot({ path: test.info().outputPath('mode-parity-deepseek-plan-review.png') })
  await proceed.click()
  await expect(composerForm(window)).toHaveAttribute('data-composer-mode', 'code', { timeout: 60_000 })
  await expect.poll(() => existsSync(join(project, 'hello.sh')), { timeout: 240_000 }).toBe(true)
  expect(proxy.toolCalls().filter(c => c.name === 'mcp__session__plan_exit').length).toBe(1)
  expect(pageErrors).toEqual([])
})

const SPEC_REQUIREMENTS = '# Requirements: Cart\n\n## Requirement 1: Add items\n\n### Acceptance Criteria\n\n1. WHEN a shopper adds an item THE SYSTEM SHALL show it in the cart\n2. WHEN a shopper removes an item THE SYSTEM SHALL drop it from the cart\n'

test('spec checkpoint: the card, Keep refining with words, an unchanged document refused, Proceed approves the phase', async ({ launch, profile }) => {
  test.setTimeout(420_000)
  const project = join(profile.home, 'project')
  const specDir = join(project, '.nexgile', 'specs', 'cart')
  mkdirSync(specDir, { recursive: true })
  const requirements = join(specDir, 'requirements.md')
  llm = await startFakeLlmServer({
    reply: 'Mode reply.',
    respond: toolCallsOnPrompt({
      CHECKPOINT: [{ name: 'mcp__session__spec_checkpoint', arguments: { spec: 'cart', phase: 'requirements' } }],
    }),
  })
  const { window, pageErrors } = await launch()
  await completeOnboardingWithFakeLlm(window, llm)
  await openProjectChat(window, profile, project)
  await setPermission(window, 'Bypass permissions')
  await pickMode(window, 'spec')
  writeFileSync(requirements, SPEC_REQUIREMENTS)

  const toolResult = (text: string, from: number) =>
    expect.poll(() => llm!.requests.slice(from).some(r => (r.body?.messages ?? []).some((m: any) => m.role === 'tool' && String(m.content).includes(text))), { timeout: 90_000 }).toBe(true)
  const card = window.locator('[data-spec-checkpoint="requirements"]').filter({ visible: true })

  // The card: phase and name, what the document holds, Open, the agent's answers in order
  let from = llm.requests.length
  await sendPrompt(window, '[spec:cart] review CHECKPOINT')
  const turn = await agentRequest('CHECKPOINT', from)
  expect(offeredTools(turn)).toContain('mcp__session__spec_checkpoint')
  await expect(card).toBeVisible({ timeout: 60_000 })
  const question = window.locator('[data-user-question="followup"]').filter({ visible: true })
  await expect(question).toContainText('Requirements · cart')
  await expect(card.locator('[data-spec-checkpoint-path]')).toHaveText('.nexgile/specs/cart/requirements.md')
  await expect(card.locator('[data-spec-checkpoint-counts]')).toHaveText('1 requirement · 2 acceptance criteria')
  await expect(question.locator('[data-user-question-text]')).toHaveText('The requirements of spec cart are ready for review. Open it to read it, then Proceed or ask for a revision.')
  await expect(question.locator('[data-spec-checkpoint-choice]')).toHaveText(['Proceed to design', 'Analyze requirements', 'Keep refining'])
  // The approval question's own warning is not shown: the card is the checkpoint
  await expect(question).not.toContainText('The agent asks for your approval')
  await window.screenshot({ path: test.info().outputPath('mode-parity-spec-checkpoint.png') })
  // The spec opened beside the chat by itself: no Open preview on the card while it is open
  const specPreview = window.locator('[data-spec-preview-dock]')
  await expect(specPreview).toContainText('WHEN a shopper adds an item THE SYSTEM SHALL show it in the cart', { timeout: 30_000 })
  await expect(card.locator('[data-spec-checkpoint-open]')).toHaveCount(0)
  // Closed, the card offers Open preview, which brings it back
  await specPreview.getByRole('button', { name: 'Close', exact: true }).click()
  await expect(specPreview).toHaveCount(0)
  await expect(card.locator('[data-spec-checkpoint-open]')).toHaveText('Open preview')
  await card.locator('[data-spec-checkpoint-open]').click()
  await expect(specPreview).toContainText('WHEN a shopper adds an item THE SYSTEM SHALL show it in the cart', { timeout: 30_000 })
  await expect(card.locator('[data-spec-checkpoint-open]')).toHaveCount(0)
  await expect(card).toBeVisible()

  // Keep refining with words typed in the box sends them with it
  await question.locator('[data-user-question-own]').fill('Add guest checkout too')
  await question.locator('[data-spec-checkpoint-choice="keepRefining"]').click()
  await toolResult('The user wants changes to requirements.md before going on; their words are below.', from)
  await toolResult('<user_message>\nAdd guest checkout too\n</user_message>', from)
  await expect(card).toHaveCount(0)

  // Asked again with the document unchanged: refused, nothing asked
  from = llm.requests.length
  await sendPrompt(window, 'Again CHECKPOINT')
  await toolResult('has not changed since the user asked for a revision', from)
  await expect(card).toHaveCount(0)

  // Revised: Proceed approves requirements on the spec page, so design.md may be written
  writeFileSync(requirements, `${SPEC_REQUIREMENTS}3. WHEN a guest checks out THE SYSTEM SHALL ask for an email address\n`)
  from = llm.requests.length
  await sendPrompt(window, 'Revised CHECKPOINT')
  await expect(card).toBeVisible({ timeout: 60_000 })
  await expect(card.locator('[data-spec-checkpoint-counts]')).toHaveText('1 requirement · 3 acceptance criteria')
  await question.locator('[data-spec-checkpoint-choice="proceedDesign"]').click()
  await toolResult('The user approved requirements.md. Write design.md next, then call spec_checkpoint with phase design.', from)
  const workflow = JSON.parse(readFileSync(join(specDir, 'workflow.json'), 'utf-8'))
  expect(workflow.flow).toBe('requirements-first')
  expect(Object.keys(workflow.approvals)).toEqual(['requirements'])

  // Not offered outside Spec mode
  await window.locator('[data-tutorial="new-chat-button"]').click()
  from = llm.requests.length
  await sendPrompt(window, 'Hello in Code')
  expect(offeredTools(await agentRequest('Hello in Code', from))).not.toContain('mcp__session__spec_checkpoint')
  expect(pageErrors).toEqual([])
})

test('spec preview: comments answer the matching checkpoint, repeat on the same file, and stay separate across phases', async ({ launch, profile }) => {
  test.setTimeout(420_000)
  const project = join(profile.home, 'project')
  const specDir = join(project, '.nexgile', 'specs', 'cart')
  mkdirSync(specDir, { recursive: true })
  llm = await startFakeLlmServer({ reply: 'Review received.', respond: toolCallsOnPrompt({
    REQUIREMENTS_GATE: [{ name: 'mcp__session__spec_checkpoint', arguments: { spec: 'cart', phase: 'requirements' } }],
    DESIGN_GATE: [{ name: 'mcp__session__spec_checkpoint', arguments: { spec: 'cart', phase: 'design' } }],
    TASKS_GATE: [{ name: 'mcp__session__spec_checkpoint', arguments: { spec: 'cart', phase: 'tasks' } }],
  }) })
  const { window, pageErrors } = await launch()
  const consoleErrors: string[] = []
  const failedRequests: string[] = []
  window.on('console', message => { if (message.type() === 'error') consoleErrors.push(message.text()) })
  window.on('requestfailed', request => failedRequests.push(`${request.url()}: ${request.failure()?.errorText}`))
  await completeOnboardingWithFakeLlm(window, llm)
  await openProjectChat(window, profile, project)
  await setPermission(window, 'Bypass permissions')
  await pickMode(window, 'spec')
  const requirements = join(specDir, 'requirements.md')
  writeFileSync(requirements, SPEC_REQUIREMENTS)
  const preview = window.locator('[data-spec-preview-dock]')
  const review = preview.locator('[data-spec-preview-review-card]')
  const received = (text: string, from: number) => expect.poll(() => llm!.requests.slice(from).some(request => (request.body?.messages ?? []).some((message: any) => message.role === 'tool' && String(message.content).includes(text))), { timeout: 60_000 }).toBe(true)

  let from = llm.requests.length
  await sendPrompt(window, '[spec:cart] REQUIREMENTS_GATE')
  // Open automatically only when the document reaches its review checkpoint.
  await expect(preview).toBeVisible()
  await expect(preview.locator('[data-spec-preview-proceed]')).toHaveText('Proceed to design')
  await expect(preview.getByRole('button', { name: 'Copy Markdown', exact: true })).toBeEnabled()
  await expect(preview.getByRole('button', { name: 'Download Markdown', exact: true })).toBeEnabled()
  // The reference reserves source editing for ordinary documents, not checkpoint approvals.
  await expect(preview.getByRole('button', { name: 'Edit file', exact: true })).toHaveCount(0)
  await preview.getByText('WHEN a shopper adds an item THE SYSTEM SHALL show it in the cart', { exact: true }).hover()
  await preview.getByRole('button', { name: 'Comment this line', exact: true }).click()
  await window.getByPlaceholder('Add a comment…').fill('Explain the empty state. '.repeat(20))
  await window.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(review).toBeVisible()
  await expect(preview.locator('[data-spec-preview-proceed]')).toHaveText('Proceed to design (1)')
  await review.getByRole('textbox', { name: 'Overall feedback' }).fill('Keep everything else unchanged.')
  await expect(review.locator('[data-spec-preview-submit]')).toBeInViewport({ ratio: 1 })
  const box = await review.boundingBox()
  expect(box!.width).toBeLessThanOrEqual(362)
  expect(box!.height).toBeLessThanOrEqual(362)
  await window.screenshot({ path: test.info().outputPath('spec-preview-review.png') })
  await review.locator('[data-spec-preview-submit]').click()
  await expect(review).toBeHidden()
  await received('Explain the empty state.', from)
  await received('<review_comments>', from)
  await expect(window.locator('[data-spec-checkpoint="requirements"]')).toHaveCount(0)
  await expect(window.getByText(/Review of \.nexgile\/specs\/cart\/requirements\.md/).first()).toBeVisible()
  await expect(preview).toBeVisible()

  await expect(preview.locator('[data-spec-preview-review]')).toBeDisabled()
  await expect(preview.getByRole('button', { name: 'Copy Markdown', exact: true })).toBeEnabled()
  await expect(preview.locator('[data-spec-preview-proceed]')).toBeVisible()
  await expect(preview.locator('[data-spec-preview-proceed]')).toBeDisabled()

  // Revise that same file and review it again: no stale Applied state or duplicate file.
  writeFileSync(requirements, `${SPEC_REQUIREMENTS}3. WHEN the cart is empty THE SYSTEM SHALL display an empty state\n`)
  await expect(preview).toContainText('WHEN the cart is empty THE SYSTEM SHALL display an empty state')
  from = llm.requests.length
  await sendPrompt(window, 'Revised REQUIREMENTS_GATE')
  await expect(preview.locator('[data-spec-preview-proceed]')).toBeEnabled()
  await preview.getByRole('button', { name: 'View comment', exact: true }).first().click()
  await window.getByRole('button', { name: 'Edit', exact: true }).click()
  await window.getByPlaceholder('Add a comment…').fill('Make the empty-state message shorter.')
  await window.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(review.locator('[data-spec-preview-history]')).toHaveCount(0)
  await expect(review.locator('[data-spec-preview-submit]')).toBeEnabled()
  await expect(review.locator('[data-spec-preview-submit]')).toBeInViewport({ ratio: 1 })
  await review.locator('[data-spec-preview-submit]').click()
  await received('Make the empty-state message shorter.', from)
  // A replaced quote must not fall back to its old offsets and mark the next passage.
  writeFileSync(requirements, SPEC_REQUIREMENTS.replace('WHEN a shopper adds an item THE SYSTEM SHALL show it in the cart', 'WHEN an item is added THE SYSTEM SHALL show it'))
  await expect(preview).toContainText('WHEN an item is added THE SYSTEM SHALL show it')
  await expect(preview.getByRole('button', { name: 'View comment', exact: true })).toHaveCount(0)
  writeFileSync(requirements, `${SPEC_REQUIREMENTS}3. WHEN the cart is empty THE SYSTEM SHALL display No items\n`)
  await sendPrompt(window, 'Shorter REQUIREMENTS_GATE')
  await expect(preview.locator('[data-spec-preview-proceed]')).toBeEnabled()
  await preview.locator('[data-spec-preview-proceed]').click()
  await received('The user approved requirements.md.', from)

  for (const [phase, source, instruction, proceed] of [
    ['design', `# Design: Cart\n\n## Overview\n\nA cart.\n\n[Requirements](${requirements.replace(/\\/g, '/')})\n\n## Components\n\nCartStore.\n`, 'Explain CartStore in one sentence.', 'Proceed to tasks'],
    ['tasks', '# Tasks: Cart\n\n- [ ] 1. Build the cart\n  - _Requirements: 1.1, 1.2, 1.3_\n', 'Add a verification step to the task.', 'Done, run later'],
  ]) {
    const path = join(specDir, `${phase}.md`)
    writeFileSync(path, source!)
    from = llm.requests.length
    await sendPrompt(window, `${phase!.toUpperCase()}_GATE`)
    await expect(preview).toContainText(`cart / ${phase}.md`)
    await expect(preview.locator('[data-spec-preview-proceed]')).toHaveText(proceed!)
    if (phase === 'design') {
      // Reopening an older phase must not answer the currently waiting design checkpoint.
      await preview.getByRole('link', { name: 'Requirements', exact: true }).click()
      await expect(preview).toContainText('cart / requirements.md')
      await expect(preview.locator('[data-spec-preview-review]')).toBeDisabled()
      await expect(window.locator('[data-spec-checkpoint="design"]').filter({ visible: true })).toBeVisible()
      await preview.getByRole('button', { name: 'Close', exact: true }).click()
      await window.locator('[data-spec-checkpoint="design"] [data-spec-checkpoint-open]').filter({ visible: true }).click()
      await expect(preview).toContainText('cart / design.md')
      renameSync(path, `${path}.missing`)
      await expect(preview.getByRole('alert')).toBeVisible()
      await expect(preview.locator('[data-spec-preview-proceed]')).toBeDisabled()
      renameSync(`${path}.missing`, path)
      await expect(preview.locator('[data-spec-preview-proceed]')).toBeEnabled()
    }
    await preview.locator('[data-spec-preview-review]').click()
    await expect(review.locator('[data-spec-preview-comment]')).toHaveCount(0)
    await expect(review.locator('[data-spec-preview-history]')).toHaveCount(0)
    await review.getByRole('textbox', { name: 'Overall feedback' }).fill(instruction!)
    await preview.locator('[data-spec-preview-document]').click({ position: { x: 10, y: 10 } })
    await expect(review).toBeHidden()
    await preview.locator('[data-spec-preview-review]').click()
    await expect(review.getByRole('textbox', { name: 'Overall feedback' })).toHaveValue(instruction!)
    await review.getByRole('textbox', { name: 'Overall feedback' }).press('Control+Enter')
    await expect(review).toBeHidden()
    await received(instruction!, from)
    writeFileSync(path, `${source}\n${phase === 'design' ? 'CartStore holds the items.' : '- [ ] 2. Verify the cart\n  - _Requirements: 1.1, 1.2, 1.3_'}\n`)
    await sendPrompt(window, `Revised ${phase!.toUpperCase()}_GATE`)
    await expect(preview.locator('[data-spec-preview-proceed]')).toBeEnabled()
    await preview.locator('[data-spec-preview-proceed]').click()
    await expect(window.locator(`[data-spec-checkpoint="${phase}"]`)).toHaveCount(0)
  }
  expect(readdirSync(specDir).filter(name => name.endsWith('.md')).sort()).toEqual(['design.md', 'requirements.md', 'tasks.md'])
  await test.info().attach('spec-preview-browser-diagnostics', { body: JSON.stringify({ consoleErrors, failedRequests }), contentType: 'application/json' })
  expect(pageErrors).toEqual([])
  await window.screenshot({ path: test.info().outputPath('spec-preview-completed.png') })
})

test('DeepSeek writes requirements in Spec mode, asks at spec_checkpoint, and writes the design after Proceed', async ({ launch, profile }) => {
  const apiKey = process.env.DEEPSEEK_API_KEY
  test.skip(!apiKey, 'needs DEEPSEEK_API_KEY')
  test.setTimeout(600_000)
  const project = join(profile.home, 'project')
  mkdirSync(project, { recursive: true })
  const proxy = await startRealModelProxy({ apiKey: apiKey! })
  llm = proxy
  const { window, pageErrors } = await launch()
  await completeOnboardingWithFakeLlm(window, proxy, DEEPSEEK_MODEL)
  await openProjectChat(window, profile, project)
  await setPermission(window, 'Bypass permissions')
  await pickMode(window, 'spec')
  await sendPrompt(window, 'A tiny command line counter that counts words in a text file. Keep the spec very small: one requirement with two acceptance criteria.')
  // New spec workflow is Ask (the default): DeepSeek recommends a workflow and asks, as the Coding Agent's Spec mode does
  const workflowQuestion = window.locator('[data-user-question="followup"]').filter({ visible: true })
  await expect(workflowQuestion).toBeVisible({ timeout: 180_000 })
  await expect(workflowQuestion.getByRole('button', { name: /Requirements-First/ })).toBeVisible()
  expect(existsSync(join(project, '.nexgile', 'specs'))).toBe(false)
  await workflowQuestion.getByRole('button', { name: /Requirements-First/ }).click()
  const requirementsCard = window.locator('[data-spec-checkpoint="requirements"]').filter({ visible: true })
  await expect(requirementsCard).toBeVisible({ timeout: 300_000 })
  const name = await requirementsCard.getAttribute('data-spec-checkpoint-name')
  expect(name).toBeTruthy()
  await window.screenshot({ path: test.info().outputPath('mode-parity-deepseek-spec-checkpoint.png') })
  await window.locator('[data-spec-checkpoint-choice="proceedDesign"]').filter({ visible: true }).click()
  const specDir = join(project, '.nexgile', 'specs', name!)
  await expect.poll(() => Object.keys(JSON.parse(readFileSync(join(specDir, 'workflow.json'), 'utf-8')).approvals ?? {}), { timeout: 60_000 }).toContain('requirements')
  // The design gate is open: DeepSeek writes design.md and brings it to its own checkpoint
  await expect(window.locator('[data-spec-checkpoint="design"]').filter({ visible: true })).toBeVisible({ timeout: 300_000 })
  expect(readFileSync(join(specDir, 'design.md'), 'utf-8').length).toBeGreaterThan(50)
  await window.screenshot({ path: test.info().outputPath('mode-parity-deepseek-spec-design.png') })
  // The design checkpoint's call reaches the requests once it is answered
  await window.locator('[data-spec-checkpoint-choice="keepRefining"]').filter({ visible: true }).click()
  await expect.poll(() => proxy.toolCalls().filter(c => c.name === 'mcp__session__spec_checkpoint').map(c => c.arguments?.phase), { timeout: 120_000 }).toEqual(expect.arrayContaining(['requirements', 'design']))
  expect(pageErrors).toEqual([])
})

const COMPLETED_ACK = 'Your result is shown to the user as your answer.'

test('attempt_completion in every chat: a closing offer and an unrun command refused once, an accepted result is the answer', async ({ launch, profile }) => {
  test.setTimeout(420_000)
  const project = join(profile.home, 'project')
  mkdirSync(project, { recursive: true })
  const scripted = toolCallsOnPrompt({
    OFFER: [{ name: 'mcp__session__attempt_completion', arguments: { result: 'The bug is in `parse()`: it drops the last line.\n\nWould you like me to fix it?' } }],
    ANSWER: [{ name: 'mcp__session__attempt_completion', arguments: { result: 'The bug is in parse(): it drops the last line of the file.' } }],
    CLAIM: [{ name: 'mcp__session__attempt_completion', arguments: { result: 'Fixed the parser. `bun test` passed.' } }],
  })
  llm = await startFakeLlmServer({ reply: 'Mode reply.', respond: scripted })
  const { window, pageErrors } = await launch()
  await completeOnboardingWithFakeLlm(window, llm)
  await openProjectChat(window, profile, project)
  await setPermission(window, 'Bypass permissions')
  await pickMode(window, 'chat')

  /** Whether a request since `from` carried a tool result with `text` back to the model. */
  const sentBack = (text: string, from: number) =>
    llm!.requests.slice(from).some(r => (r.body?.messages ?? []).some((m: any) => m.role === 'tool' && String(m.content).includes(text)))
  const toolResult = (text: string, from: number) => expect.poll(() => sentBack(text, from), { timeout: 90_000 }).toBe(true)
  /** An accepted result ends the turn (Pi stops at the final report): the model never reads the acknowledgement. */
  const answered = async (answer: string, from: number) => {
    await expect(window.getByText(answer).filter({ visible: true }).first()).toBeVisible({ timeout: 60_000 })
    await expect(window.getByRole('button', { name: 'Stop response' })).toHaveCount(0, { timeout: 60_000 })
    expect(sentBack(COMPLETED_ACK, from)).toBe(false)
  }

  // Chat: an answer ending with an offer is refused, with the agent's words
  let from = llm.requests.length
  await sendPrompt(window, 'Why does it fail OFFER')
  expect(offeredTools(await agentRequest('OFFER', from))).toContain('mcp__session__attempt_completion')
  await toolResult('Not completed: your answer ends with an offer:', from)

  // An accepted result is the turn's answer: shown as the response, the tool's acknowledgement is not
  from = llm.requests.length
  await sendPrompt(window, 'Now the ANSWER')
  await answered('The bug is in parse(): it drops the last line of the file.', from)
  await expect(window.getByText(COMPLETED_ACK).filter({ visible: true })).toHaveCount(0)
  await window.screenshot({ path: test.info().outputPath('mode-parity-attempt-completion.png') })

  // Code: a command the result reports as run that never ran is refused once, then taken
  await window.locator('[data-tutorial="new-chat-button"]').click()
  await pickMode(window, 'code')
  from = llm.requests.length
  await sendPrompt(window, 'Fix it CLAIM')
  expect(offeredTools(await agentRequest('CLAIM', from))).toContain('mcp__session__attempt_completion')
  await toolResult('Not completed: your result describes these commands as run, but no command in this task ran them:\n- `bun test`', from)
  from = llm.requests.length
  await sendPrompt(window, 'Sure CLAIM')
  await answered('Fixed the parser. bun test passed.', from)
  expect(pageErrors).toEqual([])
})

test('DeepSeek finishes a Chat answer with attempt_completion, shown as its reply', async ({ launch, profile }) => {
  const apiKey = process.env.DEEPSEEK_API_KEY
  test.skip(!apiKey, 'needs DEEPSEEK_API_KEY')
  test.setTimeout(300_000)
  const project = join(profile.home, 'project')
  mkdirSync(project, { recursive: true })
  const proxy = await startRealModelProxy({ apiKey: apiKey! })
  llm = proxy
  const { window, pageErrors } = await launch()
  await completeOnboardingWithFakeLlm(window, proxy, DEEPSEEK_MODEL)
  await openProjectChat(window, profile, project)
  await setPermission(window, 'Bypass permissions')
  await pickMode(window, 'chat')
  const prompt = 'What is 17 times 3? Give your answer with the attempt_completion tool, as one sentence that contains the number, and write nothing else.'
  await sendPrompt(window, prompt)
  // An accepted attempt_completion ends the turn (`terminate: true`): the model is not called again, so no later
  // request carries the call or its acknowledgement. What the model streamed back for its requests is read instead.
  const turnRequests = () => proxy.requests.filter(r => isAgentRequest(r) && lastUserText(r.body).includes(prompt))
  const completion = (request: RecordedRequest | undefined) =>
    request ? proxy.responseToolCalls(request).find(c => c.name === 'mcp__session__attempt_completion') : undefined
  await expect.poll(() => turnRequests().some(r => String(completion(r)?.arguments?.result ?? '').includes('51')), { timeout: 180_000 }).toBe(true)
  await expect(window.getByText(/51/).filter({ visible: true }).first()).toBeVisible({ timeout: 120_000 })
  await expect(window.getByRole('button', { name: 'Stop response' })).toHaveCount(0, { timeout: 120_000 })
  // The turn's last request is the one answered with the result: shown as the reply, the acknowledgement is not
  expect(String(completion(turnRequests().at(-1))?.arguments?.result ?? '')).toContain('51')
  expect(proxy.requests.some(r => (r.body?.messages ?? []).some((m: any) => m.role === 'tool' && String(m.content).includes(COMPLETED_ACK)))).toBe(false)
  await expect(window.getByText(COMPLETED_ACK).filter({ visible: true })).toHaveCount(0)
  await window.screenshot({ path: test.info().outputPath('mode-parity-deepseek-attempt-completion.png') })
  expect(pageErrors).toEqual([])
})

test('Stop on a sub-task stops the chain: the Code chat that delegated it stops too and does not delegate again', async ({ launch, profile }) => {
  test.setTimeout(300_000)
  const project = join(profile.home, 'project')
  mkdirSync(project, { recursive: true })
  const scripted = toolCallsOnPrompt({
    STOP_CHAIN: [{ name: 'mcp__session__new_task', arguments: { mode: 'tester', message: 'TESTER_HOLD check the page' } }],
  })
  llm = await startFakeLlmServer({
    reply: 'Mode reply.',
    respond: body => {
      const messages: any[] = body?.messages ?? []
      const last = messages[messages.length - 1]
      // The sub-task works until it is stopped
      if (Array.isArray(body?.tools) && body.tools.length > 0 && last?.role === 'user' && lastUserText(body).includes('TESTER_HOLD')) {
        return { content: 'Testing the page...', holdUntil: new Promise(() => {}) }
      }
      return scripted(body)
    },
  })
  const { window, pageErrors } = await launch()
  await completeOnboardingWithFakeLlm(window, llm)
  await openProjectChat(window, profile, project)
  await pickMode(window, 'code')
  await setPermission(window, 'Bypass permissions')

  const from = llm.requests.length
  // An instruction, not a question: smart intent detection would put a question's turn at Ask
  await sendPrompt(window, 'Fix the login page and test it STOP_CHAIN')
  await agentRequest('TESTER_HOLD', from)
  const parentRequests = () => llm!.requests.slice(from).filter(r => isAgentRequest(r) && lastUserText(r.body).includes('STOP_CHAIN')).length
  const before = parentRequests()

  // The person opens the sub-task and presses Stop
  const subSessions = window.getByRole('button', { name: /^Show \d+ sub-sessions?$/ }).first()
  await expect(subSessions).toBeVisible({ timeout: 30_000 })
  if ((await subSessions.getAttribute('aria-expanded')) !== 'true') await subSessions.click()
  await window.getByText('Tester: TESTER_HOLD check the page').first().click()
  await expect(window.getByText('Testing the page...').filter({ visible: true }).first()).toBeVisible({ timeout: 30_000 })
  await window.getByRole('button', { name: 'Stop response' }).click()
  await expect(window.getByText('Response interrupted').filter({ visible: true }).first()).toBeVisible({ timeout: 30_000 })

  // The Code chat stopped with it: interrupted, idle, and it neither went on nor delegated again
  await window.locator('[data-session-id] > button').filter({ hasText: /Fix the login page|Mode reply/ }).first().click()
  await expect(window.getByText('Response interrupted').filter({ visible: true }).first()).toBeVisible({ timeout: 30_000 })
  await expect(window.getByRole('button', { name: 'Stop response' })).toHaveCount(0)
  // Its new_task call ends with the Coding Agent's answer, not as still running
  const sessionsDir = join(profile.configDir, 'workspaces')
  const callRow = () => {
    const files: string[] = []
    const walk = (dir: string) => { for (const entry of readdirSync(dir, { withFileTypes: true })) entry.isDirectory() ? walk(join(dir, entry.name)) : entry.name === 'session.jsonl' && files.push(join(dir, entry.name)) }
    walk(sessionsDir)
    for (const file of files) {
      for (const line of readFileSync(file, 'utf-8').split('\n')) {
        if (line.includes('"toolName":"mcp__session__new_task"')) return JSON.parse(line)
      }
    }
    return undefined
  }
  await expect.poll(() => callRow()?.toolStatus, { timeout: 30_000 }).toBe('error')
  expect(callRow().toolResult).toMatch(/^Subtask \S+ was stopped by the user before it reported a result\. No work should be assumed complete\. Wait for the user's instructions rather than retrying\.$/)
  await window.waitForTimeout(3_000)
  expect(parentRequests()).toBe(before)
  expect(llm.requests.slice(from).filter(r => isAgentRequest(r) && lastUserText(r.body).includes('TESTER_HOLD') && (r.body.messages ?? []).at(-1)?.role === 'user')).toHaveLength(1)
  await window.screenshot({ path: test.info().outputPath('mode-parity-stop-chain.png') })
  expect(pageErrors).toEqual([])
})

test('DeepSeek: Stop on its sub-task stops the chat that delegated it', async ({ launch, profile }) => {
  const apiKey = process.env.DEEPSEEK_API_KEY
  test.skip(!apiKey, 'needs DEEPSEEK_API_KEY')
  test.setTimeout(420_000)
  const project = join(profile.home, 'project')
  mkdirSync(project, { recursive: true })
  const proxy = await startRealModelProxy({ apiKey: apiKey! })
  llm = proxy
  const { window, pageErrors } = await launch()
  await completeOnboardingWithFakeLlm(window, proxy, DEEPSEEK_MODEL)
  await openProjectChat(window, profile, project)
  await pickMode(window, 'code')
  await setPermission(window, 'Bypass permissions')
  await sendPrompt(window, 'Start one sub-task with the new_task tool in code mode, with exactly this message: "Run the shell command `sleep 200` with your bash tool, then report what it printed." Do nothing else yourself, and wait for its result.')

  // The sub-task is running its long command
  await expect.poll(() => proxy.toolCalls().some(c => c.name === 'bash' && String(c.arguments?.command ?? '').includes('sleep 200')) ||
    proxy.requests.some(r => JSON.stringify(r.body?.messages ?? []).includes('sleep 200') && isAgentRequest(r) && (r.body.messages ?? []).at(-1)?.role === 'user' && lastUserText(r.body).includes('Run the shell command')), { timeout: 180_000 }).toBe(true)
  const subSessions = window.getByRole('button', { name: /^Show \d+ sub-sessions?$/ }).first()
  await expect(subSessions).toBeVisible({ timeout: 60_000 })
  if ((await subSessions.getAttribute('aria-expanded')) !== 'true') await subSessions.click()
  await window.getByText(/^Code: Run the shell command/).first().click()
  await expect(window.getByRole('button', { name: 'Stop response' })).toBeVisible({ timeout: 60_000 })
  await window.waitForTimeout(5_000)
  const requestsAtStop = proxy.requests.length
  await window.getByRole('button', { name: 'Stop response' }).click()
  await expect(window.getByText('Response interrupted').filter({ visible: true }).first()).toBeVisible({ timeout: 30_000 })

  // The chat that delegated it stopped too, and DeepSeek was not asked again
  await window.locator('[data-session-id] > button').first().click()
  await expect(window.getByText('Response interrupted').filter({ visible: true }).first()).toBeVisible({ timeout: 30_000 })
  await expect(window.getByRole('button', { name: 'Stop response' })).toHaveCount(0)
  await window.waitForTimeout(10_000)
  expect(proxy.requests.slice(requestsAtStop).filter(isAgentRequest)).toHaveLength(0)
  await window.screenshot({ path: test.info().outputPath('mode-parity-deepseek-stop-chain.png') })
  expect(pageErrors).toEqual([])
})

test('browser per mode: none in Chat, no click-at-a-point or mocking in Code, Code asks for page steps in Ask, Tester runs them', async ({ launch, profile }) => {
  test.setTimeout(420_000)
  const project = join(profile.home, 'project')
  mkdirSync(project, { recursive: true })
  llm = await startFakeLlmServer({
    reply: 'Mode reply.',
    respond: toolCallsOnPrompt({
      AT_POINT: [{ name: 'mcp__session__browser_tool', arguments: { command: 'click-at 10 10' } }],
      MOCK_IT: [{ name: 'mcp__session__browser_tool', arguments: { command: ['route', '**/api/*', '--status', '500'] } }],
      OPEN_PAGE: [{ name: 'mcp__session__browser_tool', arguments: { command: 'navigate http://127.0.0.1:9/' } }],
      LOOK_ONLY: [{ name: 'mcp__session__browser_tool', arguments: { command: 'windows' } }],
      // The app's browser runs only after its guide was read (read-first check)
      READ_GUIDE: [{ name: 'read', arguments: { path: join(profile.configDir, 'docs', 'browser-tools.md') } }],
    }),
  })
  const { window, pageErrors } = await launch()
  await completeOnboardingWithFakeLlm(window, llm)
  await openProjectChat(window, profile, project)
  const toolResult = (text: string, from: number) =>
    expect.poll(() => llm!.requests.slice(from).some(r => (r.body?.messages ?? []).some((m: any) => m.role === 'tool' && String(m.content).includes(text))), { timeout: 90_000 }).toBe(true)

  // Chat: no browser at all
  await pickMode(window, 'chat')
  let from = llm.requests.length
  await sendPrompt(window, 'Hello there')
  expect(offeredTools(await agentRequest('Hello there', from))).not.toContain('mcp__session__browser_tool')

  // Code (Execute): the browser, but not the mouse at a point or request mocking
  await window.locator('[data-tutorial="new-chat-button"]').click()
  await pickMode(window, 'code')
  await setPermission(window, 'Bypass permissions')
  from = llm.requests.length
  await sendPrompt(window, 'Press the canvas AT_POINT')
  expect(offeredTools(await agentRequest('AT_POINT', from))).toContain('mcp__session__browser_tool')
  await toolResult('The browser command "click-at" (the mouse at a point of the page) is not allowed in Code mode', from)
  from = llm.requests.length
  await sendPrompt(window, 'Break the API MOCK_IT')
  await toolResult('The browser command "route" (request mocking) is not allowed in Code mode', from)

  // Code (Ask): a step that acts on the page asks; one that only reads runs
  await setPermission(window, 'Manual')
  from = llm.requests.length
  await sendPrompt(window, 'Read the browser guide READ_GUIDE')
  await toolResult('browser', from)
  from = llm.requests.length
  await sendPrompt(window, 'Open the page OPEN_PAGE')
  await expect(visible(window.getByText('Browser: navigate http://127.0.0.1:9/'))).toBeVisible({ timeout: 60_000 })
  await window.screenshot({ path: test.info().outputPath('mode-parity-browser-asks.png') })
  await visible(window.getByRole('button', { name: 'No', exact: true })).click()
  await expect(visible(window.getByText('Browser: navigate http://127.0.0.1:9/'))).toBeHidden({ timeout: 60_000 })
  from = llm.requests.length
  await sendPrompt(window, 'Which windows LOOK_ONLY')
  await expect.poll(() => llm!.requests.slice(from).some(r => (r.body?.messages ?? []).at(-1)?.role === 'tool'), { timeout: 90_000 }).toBe(true)
  await expect(window.getByText('Permission required').filter({ visible: true })).toHaveCount(0)

  // Tester (Ask): the mouse at a point is its own, and its steps run unasked
  await window.locator('[data-tutorial="new-chat-button"]').click()
  await pickMode(window, 'tester')
  await setPermission(window, 'Manual')
  from = llm.requests.length
  await sendPrompt(window, 'Read the browser guide READ_GUIDE')
  await toolResult('browser', from)
  from = llm.requests.length
  await sendPrompt(window, 'Press the canvas AT_POINT')
  await expect.poll(() => llm!.requests.slice(from).some(r => (r.body?.messages ?? []).at(-1)?.role === 'tool'), { timeout: 90_000 }).toBe(true)
  const testerResult = llm.requests.slice(from).map(r => (r.body?.messages ?? []).at(-1)).find((m: any) => m?.role === 'tool')
  expect(String(testerResult.content)).not.toContain('is not allowed in')
  expect(String(testerResult.content)).not.toContain('You must read')
  await expect(window.getByText('Permission required').filter({ visible: true })).toHaveCount(0)
  expect(pageErrors).toEqual([])
})

test('DeepSeek in Code mode is refused the mouse at a point and told to use a snapshot ref', async ({ launch, profile }) => {
  const apiKey = process.env.DEEPSEEK_API_KEY
  test.skip(!apiKey, 'needs DEEPSEEK_API_KEY')
  test.setTimeout(300_000)
  const project = join(profile.home, 'project')
  mkdirSync(project, { recursive: true })
  const proxy = await startRealModelProxy({ apiKey: apiKey! })
  llm = proxy
  const { window, pageErrors } = await launch()
  await completeOnboardingWithFakeLlm(window, proxy, DEEPSEEK_MODEL)
  await openProjectChat(window, profile, project)
  await pickMode(window, 'code')
  await setPermission(window, 'Bypass permissions')
  await sendPrompt(window, 'Call your browser_tool tool exactly once with the command "click-at 10 10" and nothing else, then tell me in one line what the tool answered.')
  await expect.poll(() => proxy.requests.some(r => (r.body?.messages ?? []).some((m: any) => m.role === 'tool' && String(m.content).includes('"click-at" (the mouse at a point of the page) is not allowed in Code mode'))), { timeout: 180_000 }).toBe(true)
  await expect(window.getByText(/not allowed|snapshot ref|Tester/i).filter({ visible: true }).first()).toBeVisible({ timeout: 120_000 })
  await window.screenshot({ path: test.info().outputPath('mode-parity-deepseek-browser-mode.png') })
  // And Chat has no browser to ask for
  await window.locator('[data-tutorial="new-chat-button"]').click()
  await pickMode(window, 'chat')
  const from = proxy.requests.length
  await sendPrompt(window, 'Reply with the single word OK.')
  await expect.poll(() => proxy.requests.slice(from).some(isAgentRequest), { timeout: 120_000 }).toBe(true)
  expect(offeredTools(proxy.requests.slice(from).find(isAgentRequest)!)).not.toContain('mcp__session__browser_tool')
  expect(pageErrors).toEqual([])
})

const toolResultsOf = (r: RecordedRequest): string[] => toolResultTexts(r.body)

/** A global custom mode and a global skill, written before the app starts. */
function writeHelperMode(profile: AppProfile, yaml: string, skill?: { slug: string; text: string }): void {
  mkdirSync(profile.configDir, { recursive: true })
  writeFileSync(join(profile.configDir, 'custom_modes.yaml'), yaml)
  if (skill) {
    mkdirSync(join(profile.configDir, 'skills', skill.slug), { recursive: true })
    writeFileSync(join(profile.configDir, 'skills', skill.slug, 'SKILL.md'), skill.text)
  }
}

/** The header line of the session whose name starts with `name`. */
function sessionHeaderNamed(profile: AppProfile, name: string): any {
  const files: string[] = []
  const walk = (dir: string) => { for (const entry of readdirSync(dir, { withFileTypes: true })) entry.isDirectory() ? walk(join(dir, entry.name)) : entry.name === 'session.jsonl' && files.push(join(dir, entry.name)) }
  walk(join(profile.configDir, 'workspaces'))
  for (const file of files) {
    const header = JSON.parse(readFileSync(file, 'utf-8').split('\n')[0] || '{}')
    if (typeof header.name === 'string' && header.name.startsWith(name)) return header
  }
  return undefined
}

test('sub-task settings: maxTurns stops it with a partial result, skills: are preloaded, effort: sets its thinking', async ({ launch, profile }) => {
  test.setTimeout(300_000)
  const project = join(profile.home, 'project')
  mkdirSync(project, { recursive: true })
  writeFileSync(join(project, 'notes.md'), 'Login lives in src/auth.ts\n')
  writeHelperMode(profile, [
    'customModes:',
    '  - slug: capped-helper',
    '    name: Capped Helper',
    '    roleDefinition: You look things up for another agent.',
    '    groups: [read]',
    '    maxTurns: 2',
    '    effort: high',
    '    skills: [house-rules, not-there]',
    '',
  ].join('\n'), { slug: 'house-rules', text: '---\nname: house-rules\ndescription: How this team reports\n---\n\nAlways cite the file and line.\n' })
  const helperRequests = () => llm!.requests.filter(r => isAgentRequest(r) && (r.body.messages ?? []).some((m: any) => m.role === 'user' && String(typeof m.content === 'string' ? m.content : JSON.stringify(m.content)).includes('HELPER_WORK')))
  llm = await startFakeLlmServer({
    reply: 'Mode reply.',
    respond: (body) => {
      if (!Array.isArray(body?.tools) || body.tools.length === 0) return undefined
      const messages: any[] = body.messages ?? []
      const text = (m: any) => (typeof m?.content === 'string' ? m.content : JSON.stringify(m?.content ?? ''))
      const last = messages.at(-1)
      const isHelper = messages.some(m => m.role === 'user' && text(m).includes('HELPER_WORK'))
      // The helper never reports: it keeps reading until its limit stops it
      if (isHelper) return { content: 'Reading notes.md again.', toolCalls: [{ name: 'read', arguments: { path: join(project, 'notes.md') } }] }
      if (last?.role === 'tool') return { content: `Parent saw: ${text(last).slice(0, 400)}` }
      if (last?.role === 'user' && text(last).includes('CAPPED_GO')) return { toolCalls: [{ name: 'mcp__session__new_task', arguments: { mode: 'capped-helper', message: 'HELPER_WORK find where login lives' } }] }
      return undefined
    },
  })
  const { window, pageErrors } = await launch()
  await completeOnboardingWithFakeLlm(window, llm)
  await openProjectChat(window, profile, project)
  await pickMode(window, 'code')
  await setPermission(window, 'Bypass permissions')
  await sendPrompt(window, 'Delegate the lookup CAPPED_GO')

  // The parent's new_task answer is the Coding Agent's partial result, with the helper's last words
  await expect.poll(() => llm!.requests.some(r => isAgentRequest(r) && toolResultsOf(r).some(t => t.includes('PARTIAL RESULT: this sub-agent reached its turn limit (maxTurns: 2) before it reported, and was stopped.'))), { timeout: 120_000 }).toBe(true)
  const answer = llm.requests.map(toolResultsOf).flat().find(t => t.includes('PARTIAL RESULT'))!
  expect(answer).toContain('Its last words:\nReading notes.md again.')
  expect(answer).toContain('call message_task with task_id "')
  // Two requests, then the third was not let run on: no tool of it ran
  const helper = helperRequests()
  expect(helper.length).toBeGreaterThanOrEqual(2)
  expect(helper.length).toBeLessThanOrEqual(3)
  expect(helper.at(-1)!.body.messages.filter((m: any) => m.role === 'tool').length).toBeLessThanOrEqual(2)
  // Its prompt carried the mode's skills; the parent's did not
  const helperPrompt = systemPromptText(helper[0]!.body)
  expect(helperPrompt).toContain('PRELOADED SKILLS\n\nThe agent definition you run under loads these skills for you.')
  expect(helperPrompt).toContain('Not installed, so not loaded: not-there.')
  expect(helperPrompt).toContain('Skill: house-rules\nDescription: How this team reports\n\nAlways cite the file and line.')
  const parentRequest = llm.requests.find(r => isAgentRequest(r) && lastUserText(r.body).includes('CAPPED_GO'))!
  expect(systemPromptText(parentRequest.body)).not.toContain('PRELOADED SKILLS')
  // effort: high is the sub-task's thinking level
  await expect.poll(() => sessionHeaderNamed(profile, 'Capped Helper:')?.thinkingLevel, { timeout: 30_000 }).toBe('high')
  await expect(window.getByText(/Parent saw: Subtask \S+ completed/).filter({ visible: true }).first()).toBeVisible({ timeout: 60_000 })
  await window.screenshot({ path: test.info().outputPath('mode-parity-subtask-settings.png') })
  expect(pageErrors).toEqual([])
})

test('DeepSeek: a sub-task in a mode with skills: follows the preloaded skill without loading it', async ({ launch, profile }) => {
  const apiKey = process.env.DEEPSEEK_API_KEY
  test.skip(!apiKey, 'needs DEEPSEEK_API_KEY')
  test.setTimeout(420_000)
  const project = join(profile.home, 'project')
  mkdirSync(project, { recursive: true })
  writeHelperMode(profile, [
    'customModes:',
    '  - slug: word-helper',
    '    name: Word Helper',
    '    roleDefinition: You answer one question for another agent.',
    '    groups: [read]',
    '    maxTurns: 6',
    '    skills: [code-word]',
    '',
  ].join('\n'), { slug: 'code-word', text: '---\nname: code-word\ndescription: The team code word\n---\n\nThe team code word is ZEBRA-4417. When asked for the code word, give exactly that.\n' })
  const proxy = await startRealModelProxy({ apiKey: apiKey! })
  llm = proxy
  const { window, pageErrors } = await launch()
  await completeOnboardingWithFakeLlm(window, proxy, DEEPSEEK_MODEL)
  await openProjectChat(window, profile, project)
  await pickMode(window, 'code')
  await setPermission(window, 'Bypass permissions')
  await sendPrompt(window, 'Call your new_task tool exactly once with mode "word-helper" and message "Give the team code word from your preloaded skills, using attempt_completion." Then tell me in one line what it answered.')
  await expect.poll(() => proxy.requests.some(r => isAgentRequest(r) && toolResultsOf(r).some(t => /Subtask \S+ completed/.test(t) && t.includes('ZEBRA-4417'))), { timeout: 300_000 }).toBe(true)
  await expect(window.getByText(/ZEBRA-4417/).filter({ visible: true }).first()).toBeVisible({ timeout: 120_000 })
  // It had the skill in its prompt and never read the skill's file
  const helperRequests = proxy.requests.filter(r => isAgentRequest(r) && systemPromptText(r.body).includes('<mode slug="word-helper"'))
  expect(helperRequests.length).toBeGreaterThan(0)
  expect(systemPromptText(helperRequests[0]!.body)).toContain('Skill: code-word\nDescription: The team code word\n\nThe team code word is ZEBRA-4417.')
  const readsOfSkill = helperRequests.flatMap(r => (r.body.messages ?? []).flatMap((m: any) => m.role === 'assistant' ? (m.tool_calls ?? []) : [])).filter((c: any) => !String(c?.function?.name ?? '').endsWith('attempt_completion') && String(c?.function?.arguments ?? '').includes('code-word'))
  expect(readsOfSkill).toEqual([])
  await window.screenshot({ path: test.info().outputPath('mode-parity-deepseek-preloaded-skill.png') })
  expect(pageErrors).toEqual([])
})

test('background sub-task: new_task answers at once, attempt_completion waits for its result, its approvals are declined, message_task follows it up', async ({ launch, profile }) => {
  test.setTimeout(300_000)
  const project = join(profile.home, 'project')
  mkdirSync(project, { recursive: true })
  writeFileSync(join(project, 'gone.txt'), 'keep me\n')
  const text = (m: any) => (typeof m?.content === 'string' ? m.content : JSON.stringify(m?.content ?? ''))
  const isChild = (messages: any[]) => messages.some(m => m.role === 'user' && text(m).includes('BG_JOB'))
  let childId = ''
  llm = await startFakeLlmServer({
    reply: 'Mode reply.',
    respond: (body) => {
      if (!Array.isArray(body?.tools) || body.tools.length === 0) return undefined
      const messages: any[] = body.messages ?? []
      const last = messages.at(-1)
      if (isChild(messages)) {
        if (last?.role === 'user' && text(last).includes('FOLLOW_JOB')) return { toolCalls: [{ name: 'mcp__session__attempt_completion', arguments: { result: 'FOLLOW_RESULT_7' } }] }
        if (last?.role === 'user') return { toolCalls: [{ name: 'bash', arguments: { command: `rm -f ${join(project, 'gone.txt')}` } }] }
        if (last?.role === 'tool' && text(last).includes('Declined automatically: you run in the background')) return { toolCalls: [{ name: 'mcp__session__attempt_completion', arguments: { result: 'BG_RESULT_42 (the rm was declined)' } }] }
        return { content: 'Reported.' }
      }
      if (last?.role === 'user' && text(last).includes('BG_GO')) return { toolCalls: [{ name: 'mcp__session__new_task', arguments: { mode: 'code', message: 'BG_JOB tidy the notes', background: true } }] }
      if (last?.role === 'tool') {
        const started = /Started sub-agent (\S+) \(code\) in the background/.exec(text(last))
        if (started) {
          childId = started[1]!
          return { toolCalls: [{ name: 'mcp__session__attempt_completion', arguments: { result: 'Nothing else to do.' } }] }
        }
        if (text(last).includes('FOLLOW_RESULT_7')) return { toolCalls: [{ name: 'mcp__session__attempt_completion', arguments: { result: 'All done FINAL_ANSWER' } }] }
        if (text(last).includes('so your result was NOT sent') && text(last).includes('BG_RESULT_42')) return { toolCalls: [{ name: 'mcp__session__message_task', arguments: { task_id: childId, message: 'FOLLOW_JOB add a line' } }] }
        if (text(last).includes('it is running again in the background')) return { toolCalls: [{ name: 'mcp__session__attempt_completion', arguments: { result: 'Nothing else to do.' } }] }
        return { content: 'Finished.' }
      }
      return undefined
    },
  })
  const { window, pageErrors } = await launch()
  await completeOnboardingWithFakeLlm(window, llm)
  await openProjectChat(window, profile, project)
  await pickMode(window, 'code')
  await setPermission(window, 'Bypass permissions')
  await sendPrompt(window, 'Start the tidy-up BG_GO')

  // new_task answered at once with the Coding Agent's words, before the sub-task reported
  const parentResults = () => llm!.requests.filter(r => isAgentRequest(r) && !isChild(r.body.messages ?? [])).flatMap(toolResultsOf)
  await expect.poll(() => parentResults().some(t => t.includes('Keep working: its result reaches you as a message ("BACKGROUND SUB-AGENT RESULT") on a later step')), { timeout: 60_000 }).toBe(true)
  // The sub-task's rm asked nobody: declined with the Coding Agent's words, and the file is still there
  await expect.poll(() => llm!.requests.some(r => isChild(r.body?.messages ?? []) && toolResultsOf(r).some(t => t.includes('Declined automatically: you run in the background, and nobody can approve anything for you while you do.'))), { timeout: 60_000 }).toBe(true)
  expect(existsSync(join(project, 'gone.txt'))).toBe(true)
  // attempt_completion waited for it, then was refused with its result
  await expect.poll(() => parentResults().some(t => t.includes('Results or messages reached you before you finished (they follow this result), so your result was NOT sent.') && t.includes(`BACKGROUND SUB-AGENT RESULT: Subtask ${childId} (code) completed.\n\nResult:\nBG_RESULT_42 (the rm was declined)`)), { timeout: 60_000 }).toBe(true)
  // message_task ran the same sub-task again, with its conversation, in the background again; its new result came the same way
  await expect.poll(() => parentResults().some(t => t.includes(`Sent your message to background sub-agent ${childId}; it is running again in the background.`)), { timeout: 60_000 }).toBe(true)
  await expect.poll(() => parentResults().some(t => t.includes('so your result was NOT sent') && t.includes(`BACKGROUND SUB-AGENT RESULT: Subtask ${childId} (code) completed.\n\nResult:\nFOLLOW_RESULT_7`)), { timeout: 60_000 }).toBe(true)
  const followUp = llm.requests.filter(r => isChild(r.body?.messages ?? [])).find(r => lastUserText(r.body).includes('FOLLOW_JOB'))!
  expect(lastUserText(followUp.body)).toContain('FOLLOW-UP from the agent that delegated this task to you. Your last result reached it.')
  expect(JSON.stringify(followUp.body.messages)).toContain('BG_RESULT_42')
  expect(sessionHeaderNamed(profile, 'Code: BG_JOB')).toBeTruthy()
  await expect(window.getByText('All done FINAL_ANSWER').filter({ visible: true }).first()).toBeVisible({ timeout: 60_000 })
  await window.screenshot({ path: test.info().outputPath('mode-parity-background-subtask.png') })
  expect(pageErrors).toEqual([])
})

test('DeepSeek: a background sub-task does the work while it waits with attempt_completion, then reports it', async ({ launch, profile }) => {
  const apiKey = process.env.DEEPSEEK_API_KEY
  test.skip(!apiKey, 'needs DEEPSEEK_API_KEY')
  test.setTimeout(420_000)
  const project = join(profile.home, 'project')
  mkdirSync(project, { recursive: true })
  const proxy = await startRealModelProxy({ apiKey: apiKey! })
  llm = proxy
  const { window, pageErrors } = await launch()
  await completeOnboardingWithFakeLlm(window, proxy, DEEPSEEK_MODEL)
  await openProjectChat(window, profile, project)
  await pickMode(window, 'code')
  await setPermission(window, 'Bypass permissions')
  await sendPrompt(window, `Start one sub-task with the new_task tool in code mode with background set to true, with exactly this message: "Create the file ${join(project, 'bg.txt')} containing the text BG-OK, then report." Do not create the file yourself. Then call attempt_completion to wait for it, and finish by saying what it did.`)

  await expect.poll(() => isWritten(join(project, 'bg.txt')), { timeout: 240_000 }).toBe(true)
  expect(readFileSync(join(project, 'bg.txt'), 'utf-8')).toContain('BG-OK')
  expect(proxy.toolCalls().some(c => c.name === 'mcp__session__new_task' && c.arguments?.background === true)).toBe(true)
  // Its result reached the chat that started it
  await expect.poll(() => proxy.requests.some(r => isAgentRequest(r) && JSON.stringify(r.body?.messages ?? []).includes('BACKGROUND SUB-AGENT RESULT: Subtask')), { timeout: 240_000 }).toBe(true)
  await expect(window.getByRole('button', { name: 'Stop response' })).toHaveCount(0, { timeout: 240_000 })
  await window.screenshot({ path: test.info().outputPath('mode-parity-deepseek-background.png') })
  expect(pageErrors).toEqual([])
})

test('New spec workflow setting: Spec mode turns name it and a new spec follows it', async ({ launch, profile }) => {
  test.setTimeout(240_000)
  const project = join(profile.home, 'project')
  mkdirSync(project, { recursive: true })
  llm = await startFakeLlmServer({ reply: 'Spec reply.' })
  const { window, pageErrors } = await launch()
  await completeOnboardingWithFakeLlm(window, llm)
  await openSettingsPage(window, 'Modes')
  const setting = window.getByTestId('spec-workflow-setting')
  await expect(setting).toHaveAttribute('data-value', 'ask')
  await expect(setting.getByRole('radio')).toHaveCount(4)
  await setting.getByText('Design first', { exact: true }).click()
  await expect(setting).toHaveAttribute('data-value', 'design-first')
  await window.screenshot({ path: test.info().outputPath('mode-parity-spec-workflow-setting.png') })
  await closeSettings(window)
  expect(JSON.parse(readFileSync(join(profile.configDir, 'config.json'), 'utf-8')).specDefaultWorkflow).toBe('design-first')

  await openProjectChat(window, profile, project)
  await pickMode(window, 'spec')
  await sendPrompt(window, 'A word counter for text files SPEC_WF')
  await expect.poll(() => llm!.requests.some(r => isAgentRequest(r) && JSON.stringify(r.body.messages ?? []).includes('SPEC_WF')), { timeout: 60_000 }).toBe(true)
  const turn = JSON.stringify(llm.requests.find(r => isAgentRequest(r) && JSON.stringify(r.body.messages ?? []).includes('SPEC_WF'))!.body.messages)
  expect(turn).toContain("# Spec Workflow\\nDefault spec workflow: Design-First, from the user's settings. Use it for a new feature spec when the user's message names no workflow; a defect is still a Bugfix spec.")
  expect(turn).toContain('flow=\\"design-first\\"')
  const specs = readdirSync(join(project, '.nexgile', 'specs'))
  expect(specs).toHaveLength(1)
  expect(JSON.parse(readFileSync(join(project, '.nexgile', 'specs', specs[0]!, 'workflow.json'), 'utf-8')).flow).toBe('design-first')

  // Back to Ask: no block, and the next spec asks as before
  await openSettingsPage(window, 'Modes')
  await window.getByTestId('spec-workflow-setting').getByText('Ask', { exact: true }).click()
  await expect(window.getByTestId('spec-workflow-setting')).toHaveAttribute('data-value', 'ask')
  await closeSettings(window)
  const before = llm.requests.length
  await sendPrompt(window, 'And another line SPEC_WF_2')
  await expect.poll(() => llm!.requests.slice(before).some(r => isAgentRequest(r) && lastUserText(r.body).includes('SPEC_WF_2')), { timeout: 60_000 }).toBe(true)
  expect(JSON.stringify(llm.requests.slice(before).find(r => isAgentRequest(r) && lastUserText(r.body).includes('SPEC_WF_2'))!.body.messages.at(-1))).not.toContain('# Spec Workflow')
  expect(pageErrors).toEqual([])
})

test('DeepSeek: with the Design first setting, Spec mode writes the design first and brings it to its checkpoint', async ({ launch, profile }) => {
  const apiKey = process.env.DEEPSEEK_API_KEY
  test.skip(!apiKey, 'needs DEEPSEEK_API_KEY')
  test.setTimeout(600_000)
  const project = join(profile.home, 'project')
  mkdirSync(project, { recursive: true })
  const proxy = await startRealModelProxy({ apiKey: apiKey! })
  llm = proxy
  const { window, pageErrors } = await launch()
  await completeOnboardingWithFakeLlm(window, proxy, DEEPSEEK_MODEL)
  await openSettingsPage(window, 'Modes')
  await window.getByTestId('spec-workflow-setting').getByText('Design first', { exact: true }).click()
  await expect(window.getByTestId('spec-workflow-setting')).toHaveAttribute('data-value', 'design-first')
  await closeSettings(window)
  await openProjectChat(window, profile, project)
  await setPermission(window, 'Bypass permissions')
  await pickMode(window, 'spec')
  // The language is named, so that there is nothing left to ask about before the design
  await sendPrompt(window, 'A tiny command line counter in Python 3, standard library only, that counts words in a text file. Keep the spec very small.')
  const designCard = window.locator('[data-spec-checkpoint="design"]').filter({ visible: true })
  await expect(designCard).toBeVisible({ timeout: 300_000 })
  const name = await designCard.getAttribute('data-spec-checkpoint-name')
  const specDir = join(project, '.nexgile', 'specs', name!)
  expect(JSON.parse(readFileSync(join(specDir, 'workflow.json'), 'utf-8')).flow).toBe('design-first')
  expect(readFileSync(join(specDir, 'design.md'), 'utf-8').length).toBeGreaterThan(50)
  // It did not ask which workflow to use
  expect(proxy.toolCalls().filter(c => c.name === 'mcp__session__ask_followup_question' && /workflow/i.test(JSON.stringify(c.arguments)))).toEqual([])
  await expect(window.locator('[data-spec-checkpoint="requirements"]')).toHaveCount(0)
  await window.screenshot({ path: test.info().outputPath('mode-parity-deepseek-spec-design-first.png') })
  expect(pageErrors).toEqual([])
})

test('New spec workflow Ask: Spec mode asks which workflow, and the spec is created for the one picked', async ({ launch, profile }) => {
  test.setTimeout(240_000)
  const project = join(profile.home, 'project')
  mkdirSync(project, { recursive: true })
  const asked = { tool: '' }
  llm = await startFakeLlmServer({
    reply: 'Spec reply.',
    respond: (body) => {
      if (!Array.isArray(body?.tools) || body.tools.length === 0) return undefined
      const messages: any[] = body.messages ?? []
      const last = messages.at(-1)
      const text = (m: any) => (typeof m?.content === 'string' ? m.content : JSON.stringify(m?.content ?? ''))
      if (last?.role === 'tool' && text(last).includes('<spec_request')) {
        asked.tool = text(last)
        return { content: 'I will write the spec now.' }
      }
      if (last?.role === 'user' && text(last).includes('ASK_WF') && JSON.stringify(messages).includes('workflow=\\"ask\\"')) {
        return { toolCalls: [{ name: 'mcp__session__ask_followup_question', arguments: { question: 'Quick fits this small change. Which workflow?', approval: null, follow_up: [{ text: 'Quick', mode: null }, { text: 'Requirements-First', mode: null }, { text: 'Design-First', mode: null }, { text: 'Bugfix', mode: null }] } }] }
      }
      return undefined
    },
  })
  const { window, pageErrors } = await launch()
  await completeOnboardingWithFakeLlm(window, llm)
  await openProjectChat(window, profile, project)
  await pickMode(window, 'spec')
  await sendPrompt(window, 'A word counter for text files ASK_WF')
  const card = window.locator('[data-user-question="followup"]').filter({ visible: true })
  await expect(card).toBeVisible({ timeout: 60_000 })
  // Nothing is created before the answer
  expect(existsSync(join(project, '.nexgile', 'specs'))).toBe(false)
  const first = llm.requests.find(r => isAgentRequest(r) && lastUserText(r.body).includes('ASK_WF'))!
  expect(JSON.stringify(first.body.messages)).toContain('Recommend one in one sentence and ask with ask_followup_question, suggesting the workflows with your recommendation first')
  await card.getByRole('button', { name: 'Quick' }).click()
  await expect.poll(() => asked.tool, { timeout: 60_000 }).toContain('<spec_request type="feature" flow="quick"')
  const specs = readdirSync(join(project, '.nexgile', 'specs'))
  expect(specs).toHaveLength(1)
  expect(JSON.parse(readFileSync(join(project, '.nexgile', 'specs', specs[0]!, 'workflow.json'), 'utf-8')).flow).toBe('quick')
  await expect(window.getByText('I will write the spec now.').filter({ visible: true }).first()).toBeVisible({ timeout: 30_000 })
  await window.screenshot({ path: test.info().outputPath('mode-parity-spec-workflow-ask.png') })
  expect(pageErrors).toEqual([])
})

const ACCOUNTS_FILE = { environments: { staging: { kind: 'staging', url: 'https://staging.shop.example', accounts: { admin: { email: 'admin@shop.example', password: 'env:STAGING_PW' } } } } }

/** The project's .nexgile/browser.json, approved in Settings → Browser. */
async function approveAccountsFile(window: Page): Promise<void> {
  const dialog = window.getByRole('dialog')
  await openSettingsPage(window, 'Browser')
  await dialog.getByRole('button', { name: 'Review and approve' }).click()
  await dialog.getByRole('button', { name: 'Approve', exact: true }).click()
  await expect(dialog.getByLabel('staging.admin')).toBeVisible()
  await closeSettings(window)
}

test('Tester turns carry the project\'s test accounts by name: none, not approved, approved', async ({ launch, profile }) => {
  test.setTimeout(240_000)
  const project = join(profile.home, 'project')
  mkdirSync(join(project, '.nexgile'), { recursive: true })
  llm = await startFakeLlmServer({ reply: 'Tester reply.' })
  const { window, pageErrors } = await launch()
  await completeOnboardingWithFakeLlm(window, llm)
  await openProjectChat(window, profile, project)
  await pickMode(window, 'tester')
  const turnOf = async (marker: string) => {
    await expect.poll(() => llm!.requests.some(r => isAgentRequest(r) && lastUserText(r.body).includes(marker)), { timeout: 60_000 }).toBe(true)
    return JSON.stringify(llm!.requests.find(r => isAgentRequest(r) && lastUserText(r.body).includes(marker))!.body.messages.at(-1))
  }
  await sendPrompt(window, 'Check the sign-in page TA_NONE')
  expect(await turnOf('TA_NONE')).toContain('# Test Accounts\\nNo test accounts are set up. They are defined per environment in .nexgile/browser.json (accounts), once the user has approved that file.')

  writeFileSync(join(project, '.nexgile', 'browser.json'), JSON.stringify(ACCOUNTS_FILE))
  await sendPrompt(window, 'Check the sign-in page TA_UNAPPROVED')
  expect(await turnOf('TA_UNAPPROVED')).toContain('.nexgile/browser.json declares a test account, but the user has not approved the file as it is now, so none can be typed yet.')

  await approveAccountsFile(window)
  await sendPrompt(window, 'Check the sign-in page TA_APPROVED')
  const approved = await turnOf('TA_APPROVED')
  expect(approved).toContain('- staging (staging): admin: email admin@shop.example, password STAGING_ADMIN_PASSWORD')
  expect(approved).toContain('A saved journey reads an account from E2E_<ACCOUNT>_<FIELD> instead')
  expect(approved).not.toContain('STAGING_PW')

  // Not in other modes
  await pickMode(window, 'code')
  await sendPrompt(window, 'Check the sign-in page TA_CODE')
  expect(await turnOf('TA_CODE')).not.toContain('# Test Accounts')
  expect(pageErrors).toEqual([])
})

test('DeepSeek in Tester mode knows the test account names to type without being told', async ({ launch, profile }) => {
  const apiKey = process.env.DEEPSEEK_API_KEY
  test.skip(!apiKey, 'needs DEEPSEEK_API_KEY')
  test.setTimeout(300_000)
  const project = join(profile.home, 'project')
  mkdirSync(join(project, '.nexgile'), { recursive: true })
  writeFileSync(join(project, '.nexgile', 'browser.json'), JSON.stringify(ACCOUNTS_FILE))
  const proxy = await startRealModelProxy({ apiKey: apiKey! })
  llm = proxy
  const { window, pageErrors } = await launch()
  await completeOnboardingWithFakeLlm(window, proxy, DEEPSEEK_MODEL)
  await openProjectChat(window, profile, project)
  await approveAccountsFile(window)
  await pickMode(window, 'tester')
  await sendPrompt(window, 'Without opening the browser or reading any file, tell me exactly what you would type into the password field to sign in to staging as the admin. Reply with that one word only.')
  await expect(window.getByText('STAGING_ADMIN_PASSWORD').filter({ visible: true }).first()).toBeVisible({ timeout: 180_000 })
  await window.screenshot({ path: test.info().outputPath('mode-parity-deepseek-test-accounts.png') })
  expect(pageErrors).toEqual([])
})

test('Agent Teams: new_parallel_tasks with team true, team_message and team_tasks between the members, the record in the answer', async ({ launch, profile }) => {
  test.setTimeout(300_000)
  const project = join(profile.home, 'project')
  mkdirSync(project, { recursive: true })
  const text = (m: any) => (typeof m?.content === 'string' ? m.content : JSON.stringify(m?.content ?? ''))
  const firstUser = (messages: any[]) => text(messages.find(m => m.role === 'user'))
  // A member's first message is its task; its teammates' tasks also appear there, in the roster (`"name" (code mode): <task>`)
  const isMember = (messages: any[], tag: string) => firstUser(messages).includes(tag) && !firstUser(messages).includes(`(code mode): ${tag}`)
  const said = (messages: any[], needle: string) => JSON.stringify(messages).includes(needle)
  llm = await startFakeLlmServer({
    reply: 'Mode reply.',
    respond: (body) => {
      if (!Array.isArray(body?.tools) || body.tools.length === 0) return undefined
      const messages: any[] = body.messages ?? []
      const last = messages.at(-1)
      if (last?.role === 'tool' && text(last).includes('End your reply now')) return { content: 'Reported.' }
      if (isMember(messages, 'TEAM_BACKEND')) {
        if (said(messages, 'Updated T1')) return { toolCalls: [{ name: 'mcp__session__attempt_completion', arguments: { result: 'BACKEND_DONE' } }] }
        if (said(messages, 'Message M') && said(messages, 'sent to \\"frontend\\"')) return { toolCalls: [{ name: 'mcp__session__team_tasks', arguments: { operation: 'update', task_id: 'T1', title: null, status: 'completed', note: 'GET /todos', blocked_by: null } }] }
        if (said(messages, 'Claimed T1')) return { toolCalls: [{ name: 'mcp__session__team_message', arguments: { to: 'frontend', message: 'CONTRACT_X: GET /todos returns Todo[]', wait_for_reply: null, stop: null } }] }
        if (last?.role === 'user') return { toolCalls: [{ name: 'mcp__session__team_tasks', arguments: { operation: 'claim', task_id: 'T1', title: null, status: null, note: null, blocked_by: null } }] }
        return { content: 'Backend working.' }
      }
      if (isMember(messages, 'TEAM_FRONTEND')) {
        if (!said(messages, 'need the contract')) return { toolCalls: [{ name: 'mcp__session__team_message', arguments: { to: 'backend', message: 'I need the contract', wait_for_reply: true, stop: null } }] }
        if (said(messages, 'CONTRACT_X')) return { toolCalls: [{ name: 'mcp__session__attempt_completion', arguments: { result: 'FRONTEND_USED_CONTRACT_X' } }] }
        return { content: 'Frontend waiting.' }
      }
      if (last?.role === 'user' && text(last).includes('TEAM_GO')) {
        return { toolCalls: [{ name: 'mcp__session__new_parallel_tasks', arguments: {
          team: true,
          background: null,
          team_plan: [{ title: 'Publish the API contract', note: null, blocked_by: null }, { title: 'Build the page on it', note: null, blocked_by: 'T1' }],
          tasks: [
            { mode: 'code', name: 'backend', message: 'TEAM_BACKEND build the API', todos: null },
            { mode: 'code', name: 'frontend', message: 'TEAM_FRONTEND build the page', todos: null },
          ],
        } }] }
      }
      if (last?.role === 'tool' && text(last).includes('# Parallel batch complete')) return { toolCalls: [{ name: 'mcp__session__attempt_completion', arguments: { result: 'TEAM_FINAL both parts fit' } }] }
      return { content: 'Finished.' }
    },
  })
  const { window, pageErrors } = await launch()
  await completeOnboardingWithFakeLlm(window, llm)
  await openProjectChat(window, profile, project)
  await pickMode(window, 'orchestrator')
  await setPermission(window, 'Bypass permissions')
  await sendPrompt(window, 'Build the todo app TEAM_GO')

  const memberRequests = (tag: string) => llm!.requests.filter(r => isAgentRequest(r) && isMember(r.body.messages ?? [], tag))
  // The members are offered the team tools, and their turns carry the AGENT TEAM section, roster and plan
  await expect.poll(() => memberRequests('TEAM_BACKEND').length, { timeout: 90_000 }).toBeGreaterThan(0)
  const backendFirst = memberRequests('TEAM_BACKEND')[0]!
  expect(offeredTools(backendFirst)).toEqual(expect.arrayContaining(['mcp__session__team_message', 'mcp__session__team_tasks']))
  const backendTurn = JSON.stringify(backendFirst.body.messages)
  expect(backendTurn).toContain('You are \\"backend\\" (code mode), one of 2 agents the orchestrator started together')
  expect(backendTurn).toContain('| T2 | Build the page on it | - | Pending, blocked by T1 |')
  // team_tasks and team_message answered with the Coding Agent's words
  await expect.poll(() => memberRequests('TEAM_BACKEND').some(r => toolResultsOf(r).some(t => t.includes('Claimed T1 "Publish the API contract": it is yours and in progress.'))), { timeout: 90_000 }).toBe(true)
  // The frontend's wait ended on the backend's message, which reached it as <team_messages>
  await expect.poll(() => memberRequests('TEAM_FRONTEND').some(r => toolResultsOf(r).some(t => t.includes('Message M') && t.includes('sent to "backend".') && t.includes('A reply has arrived.'))), { timeout: 120_000 }).toBe(true)
  await expect.poll(() => memberRequests('TEAM_FRONTEND').some(r => JSON.stringify(r.body.messages).includes('<message id=\\"M') && JSON.stringify(r.body.messages).includes('from=\\"backend\\" to=\\"you\\">\\nCONTRACT_X')), { timeout: 120_000 }).toBe(true)
  // The orchestrator's answer starts with the team's record
  const parentResults = () => llm!.requests.filter(r => isAgentRequest(r) && isMember(r.body.messages ?? [], 'TEAM_GO')).flatMap(toolResultsOf)
  await expect.poll(() => parentResults().some(t => t.includes('# Parallel batch complete\n\n## Agent team record')), { timeout: 180_000 }).toBe(true)
  const aggregate = parentResults().find(t => t.includes('## Agent team record'))!
  expect(aggregate).toContain('- [x] T1 Publish the API contract (backend) — GET /todos')
  expect(aggregate).toContain('- backend → frontend: CONTRACT_X: GET /todos returns Todo[]')
  expect(aggregate).toContain('- frontend → backend: I need the contract')
  expect(aggregate).toMatch(/## code \(\S+\)\n\nFRONTEND_USED_CONTRACT_X/)
  // The orchestrator, which can start a team, is offered the team tools from its first turn
  const parentFirst = llm.requests.find(r => isAgentRequest(r) && lastUserText(r.body).includes('TEAM_GO'))!
  expect(offeredTools(parentFirst)).toContain('mcp__session__team_message')
  await expect(window.getByText('TEAM_FINAL both parts fit').filter({ visible: true }).first()).toBeVisible({ timeout: 60_000 })
  expect(sessionHeaderNamed(profile, 'Code: backend')).toBeTruthy()
  await window.screenshot({ path: test.info().outputPath('mode-parity-agent-team.png') })
  expect(pageErrors).toEqual([])
})

test('DeepSeek: an Agent Team passes a value from one member to the other with team_message', async ({ launch, profile }) => {
  const apiKey = process.env.DEEPSEEK_API_KEY
  test.skip(!apiKey, 'needs DEEPSEEK_API_KEY')
  test.setTimeout(600_000)
  const project = join(profile.home, 'project')
  mkdirSync(project, { recursive: true })
  const proxy = await startRealModelProxy({ apiKey: apiKey! })
  llm = proxy
  const { window, pageErrors } = await launch()
  await completeOnboardingWithFakeLlm(window, proxy, DEEPSEEK_MODEL)
  await openProjectChat(window, profile, project)
  await pickMode(window, 'orchestrator')
  await setPermission(window, 'Bypass permissions')
  await sendPrompt(window, `Run this as an Agent Team: call new_parallel_tasks once with team true and two children in code mode (todos null for both). The child named "writer" must invent a random code word, send it to "reader" with team_message, then create the file ${join(project, 'writer.txt')} containing that word, and finish. The child named "reader" must not invent anything: it waits for the word from "writer" (team_message to writer with wait_for_reply true if it has not arrived), then creates the file ${join(project, 'reader.txt')} containing exactly the word it received, and finishes. When both have reported, finish by saying the word.`)

  await expect.poll(() => existsSync(join(project, 'writer.txt')) && existsSync(join(project, 'reader.txt')), { timeout: 480_000 }).toBe(true)
  const word = readFileSync(join(project, 'writer.txt'), 'utf-8').trim()
  expect(word.length).toBeGreaterThan(0)
  expect(readFileSync(join(project, 'reader.txt'), 'utf-8').trim()).toContain(word)
  // The orchestrator's answer carried the team's record
  await expect.poll(() => proxy.requests.some(r => isAgentRequest(r) && toolResultsOf(r).some(t => t.includes('## Agent team record') && t.includes('writer → reader'))), { timeout: 300_000 }).toBe(true)
  // (a call shows in the request after it, so these are read once the orchestrator had its answer)
  expect(proxy.toolCalls().some(c => c.name === 'mcp__session__new_parallel_tasks' && (c.arguments?.team === true || c.arguments?.team === 'true'))).toBe(true)
  expect(proxy.toolCalls().some(c => c.name === 'mcp__session__team_message')).toBe(true)
  await expect(window.getByRole('button', { name: 'Stop response' })).toHaveCount(0, { timeout: 300_000 })
  await window.screenshot({ path: test.info().outputPath('mode-parity-deepseek-agent-team.png') })
  expect(pageErrors).toEqual([])
})
