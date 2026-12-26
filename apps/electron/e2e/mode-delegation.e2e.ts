/**
 * switch_mode approval, delegation into modes and the Orchestrator chain (MSH-07), end to end:
 *
 * - In Chat (Manual), asking to edit a file leads to a switch_mode request to Code: the person
 *   approves it and the task continues in Code.
 * - An Orchestrator run delegates to Code with new_task, then to Tester and Reviewer at once
 *   with new_parallel_tasks; each child is a session listed under the Orchestrator chat, and each
 *   child's attempt_completion result comes back into the Orchestrator's conversation.
 * - The Orchestrator then asks "Ship?" and waits; only the person's "Yes, ship" sends the
 *   Shipper sub-task.
 *
 * The app runs the Pi backend against the fake model; what the agents were sent is read from
 * the requests the fake model recorded.
 */
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import type {} from '@nexgile/app-ui/shared/types' // Browser window.electronAPI contract; erased at runtime.
import { expect, test } from './support/fixtures'
import {
  lastUserText,
  startFakeLlmServer,
  toolResultTexts,
  type FakeLlmServer,
  type FakeResponder,
  type RecordedRequest,
} from './support/fake-llm-server'
import { completeOnboardingWithFakeLlm, sendPrompt } from './support/setup'
import { composerForm, pickMode } from './support/modes'
import { expectAccessible } from './support/axe'
import { ATTEMPT_COMPLETION_NUDGE } from '@nexgile/shared/modes'

let llm: FakeLlmServer | undefined

test('completion reports appear once in parent and reminded child, with closing notes retained after reload', async ({ launch }) => {
  test.setTimeout(240_000)
  llm = await startFakeLlmServer({ reply: 'Ready.', respond: body => {
    if (!body.tools?.length) return undefined
    const last = body.messages?.at(-1)
    if (last?.role === 'tool') {
      const result = toolResultTexts({ messages: [last] }).join('\n')
      if (result.includes('Your result goes back to the chat that delegated')) return { content: 'CHILD_CLOSING_NOTE The inspection is finished.' }
      if (result.includes('Your result is shown to the user')) return { content: 'PARENT_CLOSING_NOTE The delegated inspection is finished.' }
      if (result.includes('Subtask ') && result.includes('CHILD_CANONICAL_REPORT')) return call('mcp__session__attempt_completion', { result: 'PARENT_CANONICAL_REPORT Inspection complete. Files changed: none.' })
      return undefined
    }
    const text = lastUserText(body)
    if (text.includes(ATTEMPT_COMPLETION_NUDGE)) return call('mcp__session__attempt_completion', { result: 'CHILD_CANONICAL_REPORT Inspection complete. Files changed: none.' })
    if (text.includes('CHILD_SINGLE_REPORT')) return { content: 'CHILD_EARLY_NOTE The inspection is finished.' }
    if (text.includes('COMPLETION_DISPLAY_CHECK')) return call('mcp__session__new_task', { mode: 'code', message: 'CHILD_SINGLE_REPORT Report an inspection without running tools or changing files.' })
    return undefined
  } })
  const { window, pageErrors } = await launch()
  await completeOnboardingWithFakeLlm(window, llm)
  await setPermission(window, 'Bypass permissions')
  await pickMode(window, 'orchestrator')
  await sendPrompt(window, 'COMPLETION_DISPLAY_CHECK Delegate a report-only inspection. Do not change files.')
  const answer = window.locator('[data-search-root="response"]')
  await expect(answer.filter({ hasText: 'PARENT_CANONICAL_REPORT' })).toHaveCount(1, { timeout: 90_000 })
  await expect(window.getByRole('button', { name: 'Stop response' })).toHaveCount(0)
  await expect(answer.filter({ hasText: 'PARENT_CLOSING_NOTE' })).toHaveCount(0)
  const sessions = await window.evaluate(async () => globalThis.window.electronAPI.getSessions())
  const child = sessions.find(s => s.parentSessionId && s.modeSlug === 'code')!
  expect(child).toBeTruthy()
  const parentId = child.parentSessionId!
  const parentRow = window.locator(`[data-session-id="${parentId}"]`).first()
  const expand = parentRow.getByRole('button', { name: /^Show \d+ sub-session/ })
  if (await expand.count()) await expand.click()
  // The button of the sub-sessions stands beside the row's own button, not in it
  await expectAccessible(window, `[data-session-id="${parentId}"]`)
  await window.locator(`[data-session-id="${child.id}"]`).first().click()
  await expect(answer.filter({ hasText: 'CHILD_CANONICAL_REPORT' })).toHaveCount(1)
  await expect(answer.filter({ hasText: /CHILD_EARLY_NOTE|CHILD_CLOSING_NOTE/ })).toHaveCount(0)
  await window.reload()
  await expect(answer.filter({ hasText: 'CHILD_CANONICAL_REPORT' })).toHaveCount(1)
  await expect(answer.filter({ hasText: /CHILD_EARLY_NOTE|CHILD_CLOSING_NOTE/ })).toHaveCount(0)
  // The surrounding messages are still available in the expandable work log.
  // Its collapsed row says what the steps did (the child's one step: attempt_completion)
  await window.getByRole('button', { name: 'Used Attempt Completion' }).first().click()
  // Work-log row labels strip Markdown punctuation (including underscores).
  await expect(window.getByRole('button', { name: 'CHILDEARLYNOTE The inspection is finished.', exact: true })).toBeVisible()
  await expect(window.getByRole('button', { name: 'CHILDCLOSINGNOTE The inspection is finished.', exact: true })).toBeVisible()
  await window.locator(`[data-session-id="${parentId}"]`).first().click()
  await expect(answer.filter({ hasText: 'PARENT_CANONICAL_REPORT' })).toHaveCount(1)
  await expect(answer.filter({ hasText: 'PARENT_CLOSING_NOTE' })).toHaveCount(0)
  await window.screenshot({ path: test.info().outputPath('single-completion-report.png') })
  expect(pageErrors).toEqual([])
})

test.afterEach(async () => {
  await llm?.close()
  llm = undefined
})

async function setPermission(window: Page, name: 'Manual' | 'Bypass permissions'): Promise<void> {
  await window.getByRole('button', { name: /^Permissions:/ }).click()
  await window.getByRole('option', { name: new RegExp(`^${name}`) }).click()
  await expect(window.getByRole('button', { name: new RegExp(`^Permissions: ${name}`) })).toBeVisible()
}

const visible = (locator: ReturnType<Page['locator']>) => locator.filter({ visible: true }).first()

const isAgentRequest = (r: RecordedRequest) => r.body?.stream === true && Array.isArray(r.body?.tools) && r.body.tools.length > 0
const offeredTools = (r: RecordedRequest): string[] => (r.body.tools as any[]).map(t => t?.function?.name ?? t?.name)

/** The first agent request after `from` whose last user message contains `text`. */
async function agentRequest(text: string, from = 0): Promise<RecordedRequest> {
  let found: RecordedRequest | undefined
  await expect.poll(() => {
    found = llm!.requests.slice(from).find(r => isAgentRequest(r) && lastUserText(r.body).includes(text))
    return !!found
  }, { timeout: 120_000 }).toBe(true)
  return found!
}

/** The first agent request after `from` with a tool result containing `text`. */
async function requestWithToolResult(text: string, from = 0): Promise<RecordedRequest> {
  let found: RecordedRequest | undefined
  await expect.poll(() => {
    found = llm!.requests.slice(from).find(r => isAgentRequest(r) && toolResultTexts(r.body).some(t => t.includes(text)))
    return !!found
  }, { timeout: 120_000 }).toBe(true)
  return found!
}

const call = (name: string, args: Record<string, unknown>) => ({ toolCalls: [{ name, arguments: args }] })

/**
 * The scripted agents: the Orchestrator delegates on ORCH_GO and on "Yes, ship"; each child
 * reports with attempt_completion on its keyword; Chat asks to switch on CHAT_EDIT.
 */
const respond: FakeResponder = (body) => {
  if (!Array.isArray(body?.tools) || body.tools.length === 0) return undefined
  const messages: any[] = Array.isArray(body?.messages) ? body.messages : []
  const last = messages[messages.length - 1]
  if (last?.role === 'tool') {
    const results = toolResultTexts({ messages: [last] }).join('\n')
    if (results.includes('CODE_DONE')) {
      return call('mcp__session__new_parallel_tasks', {
        tasks: [
          { mode: 'tester', name: 'tester', message: 'TEST_WORK Check that src/hello.ts says hello. Files changed: src/hello.ts' },
          { mode: 'reviewer', name: 'reviewer', message: 'REVIEW_WORK Review src/hello.ts. Files changed: src/hello.ts' },
        ],
      })
    }
    if (results.includes('# Parallel batch complete')) {
      return { content: 'Tester: PASS. Reviewer: APPROVE. Ship? Reply "Yes, ship" to commit and push on a feature branch, or "No" to stop here.' }
    }
    if (results.includes('SHIP_DONE')) return { content: 'Shipped: the change is committed on a feature branch.' }
    if (results.includes('goes back to the chat that delegated')) return { content: 'Reported.' }
    return { content: `Tool result: ${results}` }
  }
  if (last?.role !== 'user') return undefined
  const text = lastUserText(body)
  if (text.includes('CHAT_EDIT')) return call('mcp__session__switch_mode', { mode_slug: 'code', reason: 'The user asked to edit src/app.ts' })
  if (text.includes('ORCH_GO')) return call('mcp__session__new_task', { mode: 'code', message: 'CODE_WORK Add src/hello.ts that exports hello().', todos: '- [ ] write src/hello.ts' })
  if (text.includes('CODE_WORK')) return call('mcp__session__attempt_completion', { result: 'CODE_DONE Added hello().\nFiles changed:\nsrc/hello.ts' })
  if (text.includes('TEST_WORK')) return call('mcp__session__attempt_completion', { result: 'VERDICT: PASS (hello() returns "hello")' })
  if (text.includes('REVIEW_WORK')) return call('mcp__session__attempt_completion', { result: 'VERDICT: APPROVE' })
  if (text.includes('Yes, ship')) return call('mcp__session__new_task', { mode: 'shipper', message: 'SHIP_WORK Commit src/hello.ts on a feature branch and push it.' })
  if (text.includes('SHIP_WORK')) return call('mcp__session__attempt_completion', { result: 'SHIP_DONE Committed on feature/hello and pushed.' })
  return undefined
}

test('switch_mode asks in Chat; the Orchestrator delegates to Code, Tester and Reviewer and asks "Ship?" before Shipper', async ({ launch, profile }) => {
  test.setTimeout(480_000)
  const project = join(profile.home, 'project')
  mkdirSync(join(project, 'src'), { recursive: true })

  llm = await startFakeLlmServer({ reply: 'Mode reply.', respond })
  const { window, pageErrors } = await launch()
  await completeOnboardingWithFakeLlm(window, llm)

  const workspacesDir = join(profile.configDir, 'workspaces')
  const [workspaceSlug] = readdirSync(workspacesDir)
  const workspaceConfigPath = join(workspacesDir, workspaceSlug!, '.nexgile', 'config.json')
  const workspaceConfig = JSON.parse(readFileSync(workspaceConfigPath, 'utf-8'))
  workspaceConfig.defaults = { ...(workspaceConfig.defaults ?? {}), workingDirectory: project }
  writeFileSync(workspaceConfigPath, JSON.stringify(workspaceConfig, null, 2))

  await window.locator('[data-tutorial="new-chat-button"]').click()
  await window.getByRole('button', { name: 'Trust folder' }).click()
  await expect(window.getByRole('button', { name: 'Trust folder' })).toHaveCount(0)

  // 1. Chat in Manual: an edit request becomes a switch_mode request to Code, which the person approves
  await setPermission(window, 'Manual')
  await pickMode(window, 'chat')
  let from = llm.requests.length
  await sendPrompt(window, 'Please change src/app.ts CHAT_EDIT')
  const chatTurn = await agentRequest('CHAT_EDIT', from)
  expect(offeredTools(chatTurn)).toEqual(expect.arrayContaining(['mcp__session__switch_mode', 'mcp__session__new_task', 'mcp__session__new_parallel_tasks']))
  // As in the Coding Agent, every chat ends its task with attempt_completion (not only sub-tasks)
  expect(offeredTools(chatTurn)).toContain('mcp__session__attempt_completion')
  await expect(visible(window.getByText('Permission required'))).toBeVisible({ timeout: 60_000 })
  await expect(visible(window.getByText('Switch to Code mode: The user asked to edit src/app.ts'))).toBeVisible()
  // Still in Chat while the request waits (the prompt takes the composer's place)
  await expect(window.locator('[data-chat-header-mode="chat"]')).toBeVisible()
  await window.screenshot({ path: test.info().outputPath('msh07-switch-mode-request.png') })
  await visible(window.getByRole('button', { name: 'Yes', exact: true })).click()
  await expect(composerForm(window)).toHaveAttribute('data-composer-mode', 'code', { timeout: 60_000 })
  const continued = await agentRequest('Continue the task in Code mode.', from)
  expect(offeredTools(continued)).toEqual(expect.arrayContaining(['write', 'edit', 'bash']))

  // 2. Orchestrator (Bypass permissions): Code, then Tester + Reviewer at once, each a child of this chat
  await window.locator('[data-tutorial="new-chat-button"]').click()
  await setPermission(window, 'Bypass permissions')
  await pickMode(window, 'orchestrator')
  from = llm.requests.length
  await sendPrompt(window, 'Add a hello() helper ORCH_GO')
  const orchestratorTurn = await agentRequest('ORCH_GO', from)
  for (const name of ['read', 'write', 'edit', 'bash']) expect(offeredTools(orchestratorTurn)).not.toContain(name)
  expect(offeredTools(orchestratorTurn)).toEqual(expect.arrayContaining(['mcp__session__new_task', 'mcp__session__new_parallel_tasks']))

  // The Code child: started in Code with the message and to-do list, offered attempt_completion
  const codeTurn = await agentRequest('CODE_WORK', from)
  expect(lastUserText(codeTurn.body)).toContain('Start from this to-do list')
  expect(offeredTools(codeTurn)).toEqual(expect.arrayContaining(['mcp__session__attempt_completion', 'write', 'edit', 'bash']))

  // Its result is new_task's answer in the Orchestrator's conversation, which then starts the checks
  const afterCode = await requestWithToolResult('CODE_DONE', from)
  expect(toolResultTexts(afterCode.body).join('\n')).toMatch(/Subtask \S+ completed\.\n\nResult:\nCODE_DONE Added hello\(\)\.\nFiles changed:\nsrc\/hello\.ts/)
  const testerTurn = await agentRequest('TEST_WORK', from)
  const reviewerTurn = await agentRequest('REVIEW_WORK', from)
  expect(offeredTools(testerTurn)).toContain('mcp__session__attempt_completion')
  expect(offeredTools(reviewerTurn)).toContain('mcp__session__attempt_completion')

  // Both verdicts come back in one report, one section per child
  const afterChecks = await requestWithToolResult('# Parallel batch complete', from)
  const report = toolResultTexts(afterChecks.body).find(t => t.includes('# Parallel batch complete'))!
  expect(report).toMatch(/## tester \(\S+\)\n\nVERDICT: PASS/)
  expect(report).toMatch(/## reviewer \(\S+\)\n\nVERDICT: APPROVE/)

  // "Ship?" and the Orchestrator waits: no Shipper yet
  await expect(window.getByText(/Ship\? Reply "Yes, ship"/).first()).toBeVisible({ timeout: 60_000 })
  expect(llm.requests.some(r => isAgentRequest(r) && lastUserText(r.body).includes('SHIP_WORK'))).toBe(false)

  // The three children are listed under the Orchestrator chat
  const orchestratorRow = window.locator('[data-session-id]').filter({ has: window.locator('[data-history-mode="orchestrator"]') }).first()
  await expect(orchestratorRow).toBeVisible()
  const subSessions = orchestratorRow.getByRole('button', { name: /^Show \d+ sub-sessions$/ })
  await expect(subSessions).toContainText('3')
  if ((await subSessions.getAttribute('aria-expanded')) !== 'true') await subSessions.click()
  // Code is the default mode, so its row carries no mode badge (checked by its title below)
  for (const mode of ['tester', 'reviewer']) {
    await expect(window.locator(`[data-history-mode="${mode}"]`).first()).toBeVisible()
  }
  await expect(window.getByText('Code: CODE_WORK Add src/hello.ts that exports hello().').first()).toBeVisible()
  await window.screenshot({ path: test.info().outputPath('msh07-orchestrator-ship.png') })

  // "Yes, ship": only now the Shipper runs, and its result comes back
  from = llm.requests.length
  await sendPrompt(window, 'Yes, ship')
  await agentRequest('SHIP_WORK', from)
  await requestWithToolResult('SHIP_DONE', from)
  await expect(window.getByText('Shipped: the change is committed on a feature branch.').first()).toBeVisible({ timeout: 60_000 })
  await expect(window.locator('[data-history-mode="shipper"]').first()).toBeVisible()
  await window.screenshot({ path: test.info().outputPath('msh07-orchestrator-shipped.png') })
  expect(pageErrors).toEqual([])
})

test('Orchestrator enforces a model question with approval null in Bypass permissions', async ({ launch }) => {
  test.setTimeout(180_000)
  llm = await startFakeLlmServer({ reply: 'Ready.', respond: body => {
    if (!body.tools?.length) return undefined
    const last = body.messages?.at(-1)
    if (last?.role === 'tool') return { content: 'USER_ANSWER_RECEIVED' }
    if (lastUserText(body).includes('ORCH_CLARIFY')) return call('mcp__session__ask_followup_question', {
      question: 'What should be improved?', follow_up: [{ text: 'Cancel this check', mode: null }], approval: null,
    })
    return undefined
  } })
  const { window, pageErrors } = await launch()
  await completeOnboardingWithFakeLlm(window, llm)
  await setPermission(window, 'Bypass permissions')
  await pickMode(window, 'orchestrator')
  await sendPrompt(window, 'ORCH_CLARIFY Make it better.')
  const question = visible(window.locator('[data-user-question="followup"]'))
  await expect(question).toHaveAttribute('data-user-question-approval', 'true')
  await window.reload()
  await expect(question).toHaveAttribute('data-user-question-approval', 'true', { timeout: 30_000 })
  await window.waitForTimeout(1500)
  expect(llm.requests.some(r => toolResultTexts(r.body).some(t => t.includes('<user_message>')))).toBe(false)
  await window.screenshot({ path: test.info().outputPath('orchestrator-enforced-approval.png') })
  await question.getByRole('button', { name: 'Cancel this check', exact: true }).click()
  await expect(window.getByText('USER_ANSWER_RECEIVED', { exact: true })).toBeVisible()
  expect(pageErrors).toEqual([])
})

test('Orchestrator exposes a waiting child and a Bash alias still requires approval', async ({ launch, profile }) => {
  test.setTimeout(240_000)
  llm = await startFakeLlmServer({ reply: 'Ready.', respond: body => {
    if (!body.tools?.length) return undefined
    const last = body.messages?.at(-1)
    if (last?.role === 'tool') {
      const results = toolResultTexts({ messages: [last] }).join('\n')
      if (results.includes('CHILD_ALIAS_OK')) return call('mcp__session__attempt_completion', { result: 'CHILD_VERIFIED\nFiles changed: none' })
      if (results.includes('CHILD_VERIFIED')) return { content: 'PARENT_VERIFIED' }
      return { content: `Unexpected result: ${results}` }
    }
    const text = lastUserText(body)
    if (text.includes('ORCH_CHILD_APPROVAL')) return call('mcp__session__new_task', {
      mode: 'code', message: 'CHILD_ALIAS_CHECK Run the supplied read-only smoke check; do not change any file.',
    })
    if (text.includes('CHILD_ALIAS_CHECK')) return call('bash', {
      _command: 'node -e "console.log(\'CHILD_ALIAS_OK\')"', timeout: 30,
    })
    return undefined
  } })
  const { window, pageErrors } = await launch()
  await completeOnboardingWithFakeLlm(window, llm)
  const workspacesDir = join(profile.configDir, 'workspaces')
  const [slug] = readdirSync(workspacesDir)
  const configPath = join(workspacesDir, slug!, '.nexgile', 'config.json')
  const config = JSON.parse(readFileSync(configPath, 'utf8'))
  const project = join(profile.home, 'project')
  mkdirSync(project, { recursive: true })
  config.defaults = { ...config.defaults, workingDirectory: project }
  writeFileSync(configPath, JSON.stringify(config))
  await window.locator('[data-tutorial="new-chat-button"]').click()
  await window.getByRole('button', { name: 'Trust folder' }).click()
  await setPermission(window, 'Manual')
  await pickMode(window, 'orchestrator')
  await sendPrompt(window, 'ORCH_CHILD_APPROVAL Verify delegation without edits.')
  await visible(window.getByRole('button', { name: 'Yes', exact: true })).click()
  const waiting = window.getByRole('status').getByRole('button', { name: /Waiting.*Code: CHILD_ALIAS_CHECK/ })
  await expect(waiting).toBeVisible({ timeout: 90_000 })
  await window.reload()
  await expect(waiting).toBeVisible({ timeout: 30_000 })
  // Parent remains open, and the child has not executed before the person answers.
  await expect(window.locator('[data-chat-header-mode="orchestrator"]')).toBeVisible()
  expect(llm.requests.some(r => toolResultTexts(r.body).some(t => t.includes('CHILD_ALIAS_OK')))).toBe(false)
  const parent = window.locator('[data-session-id]').filter({ has: window.locator('[data-history-mode="orchestrator"]') }).first()
  const parentId = await parent.getAttribute('data-session-id')
  await window.screenshot({ path: test.info().outputPath('orchestrator-child-waiting.png') })
  await waiting.click()
  await expect(visible(window.getByText('Permission required'))).toBeVisible()
  await visible(window.getByRole('button', { name: 'Yes', exact: true })).click()
  await expect.poll(() => llm!.requests.some(r => toolResultTexts(r.body).some(t => t.includes('CHILD_ALIAS_OK'))), { timeout: 60_000 }).toBe(true)
  await window.locator(`[data-session-id="${parentId}"]`).first().click()
  await expect(window.getByText('PARENT_VERIFIED', { exact: true })).toBeVisible({ timeout: 60_000 })
  await expect(waiting).toHaveCount(0)
  await window.screenshot({ path: test.info().outputPath('orchestrator-child-completed.png') })
  expect(pageErrors).toEqual([])
})


test('parallel child approvals survive the first answer and reload, then finish the parent', async ({ launch, profile }) => {
  test.setTimeout(240_000)
  llm = await startFakeLlmServer({ reply: 'Ready.', respond: body => {
    if (!body.tools?.length) return undefined
    if (body.messages?.at(-1)?.role === 'tool') {
      const results = toolResultTexts(body).join('\n')
      const latest = toolResultTexts({ messages: [body.messages.at(-1)] }).join('\n')
      if (latest.includes('PARALLEL_CHILD_DONE')) return { content: 'PARALLEL_PARENT_DONE' }
      if (/PARALLEL_[AB]/.test(latest) && results.includes('PARALLEL_A') && results.includes('PARALLEL_B')) return call('mcp__session__attempt_completion', { result: 'PARALLEL_CHILD_DONE\nFiles changed: none' })
      return { content: `Unexpected result: ${results}` }
    }
    const text = lastUserText(body)
    if (text.includes('PARALLEL_PARENT_CHECK')) return call('mcp__session__new_task', { mode: 'code', message: 'PARALLEL_CHILD_CHECK Run two read-only commands.' })
    if (text.includes('PARALLEL_CHILD_CHECK')) return { toolCalls: ['PARALLEL_A', 'PARALLEL_B'].map(marker => ({ name: 'bash', arguments: { command: `node -e "console.log('${marker}')"`, timeout: 30 } })) }
    return undefined
  } })
  const { window, pageErrors } = await launch()
  await completeOnboardingWithFakeLlm(window, llm)
  const workspacesDir = join(profile.configDir, 'workspaces')
  const [slug] = readdirSync(workspacesDir)
  const configPath = join(workspacesDir, slug!, '.nexgile', 'config.json')
  const config = JSON.parse(readFileSync(configPath, 'utf8'))
  const project = join(profile.home, 'project')
  mkdirSync(project, { recursive: true })
  config.defaults = { ...config.defaults, workingDirectory: project }
  writeFileSync(configPath, JSON.stringify(config))
  await window.locator('[data-tutorial="new-chat-button"]').click()
  await window.getByRole('button', { name: 'Trust folder' }).click()
  await setPermission(window, 'Manual')
  await pickMode(window, 'orchestrator')
  await sendPrompt(window, 'PARALLEL_PARENT_CHECK')
  await visible(window.getByRole('button', { name: 'Yes', exact: true })).click()
  const waiting = window.getByRole('status').getByRole('button', { name: /Waiting.*Code: PARALLEL_CHILD_CHECK/ })
  await expect(waiting).toBeVisible({ timeout: 90_000 })
  const parent = window.locator('[data-session-id]').filter({ has: window.locator('[data-history-mode="orchestrator"]') }).first()
  const parentId = await parent.getAttribute('data-session-id')
  await waiting.click()
  await expect.poll(async () => {
    return window.evaluate(async () => (await globalThis.window.electronAPI.getSessions()).flatMap(s => s.pendingPermissions ?? []).filter(p => p.command?.includes('PARALLEL_')).length)
  }).toBe(2)
  await visible(window.getByRole('button', { name: 'Yes', exact: true })).click()
  await expect(visible(window.getByText('Permission required'))).toBeVisible()
  await expect.poll(async () => {
    return window.evaluate(async () => (await globalThis.window.electronAPI.getSessions()).flatMap(s => s.pendingPermissions ?? []).filter(p => p.command?.includes('PARALLEL_')).length)
  }).toBe(1)
  await window.reload()
  await expect(visible(window.getByText('Permission required'))).toBeVisible({ timeout: 30_000 })
  await window.screenshot({ path: test.info().outputPath('parallel-second-approval-after-reload.png') })
  await visible(window.getByRole('button', { name: 'Yes', exact: true })).click()
  await window.locator(`[data-session-id="${parentId}"]`).first().click()
  await expect(window.getByText('PARALLEL_PARENT_DONE', { exact: true })).toBeVisible({ timeout: 60_000 })
  await expect(window.getByRole('button', { name: 'Stop response' })).toHaveCount(0)
  // Stopping a second run withdraws its asks, including after a fresh renderer starts.
  await sendPrompt(window, 'PARALLEL_PARENT_CHECK again')
  await visible(window.getByRole('button', { name: 'Yes', exact: true })).click()
  await expect(waiting).toBeVisible({ timeout: 90_000 })
  await visible(window.getByRole('button', { name: 'Stop response' })).click()
  await expect(window.getByRole('button', { name: 'Stop response' })).toHaveCount(0)
  await window.reload()
  await expect(waiting).toHaveCount(0)
  await expect.poll(async () => window.evaluate(async () =>
    (await globalThis.window.electronAPI.getSessions()).flatMap(s => s.pendingPermissions ?? []).length)).toBe(0)
  expect(pageErrors).toEqual([])
})
