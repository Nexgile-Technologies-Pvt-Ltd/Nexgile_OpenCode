/**
 * switch_mode approval, delegation into modes and the Orchestrator chain (MSH-07), end to end:
 *
 * - In Chat (Ask), asking to edit a file leads to a switch_mode request to Code: the person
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

let llm: FakeLlmServer | undefined

test.afterEach(async () => {
  await llm?.close()
  llm = undefined
})

async function setPermission(window: Page, name: 'Ask' | 'Execute'): Promise<void> {
  await window.getByRole('button', { name: /^Permissions:/ }).click()
  await window.getByRole('option', { name: new RegExp(`^${name}`) }).click()
  await expect(window.getByRole('button', { name: new RegExp(`^Permissions: ${name}`) })).toBeVisible()
}

const modeChip = (window: Page) => window.getByRole('button', { name: /^Mode: / })

async function pickMode(window: Page, slug: string): Promise<void> {
  await modeChip(window).click()
  await window.getByRole('listbox', { name: 'Mode' }).locator(`[data-mode-option="${slug}"]`).click()
  await expect(modeChip(window)).toHaveAttribute('data-mode', slug)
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

  // 1. Chat in Ask: an edit request becomes a switch_mode request to Code, which the person approves
  await setPermission(window, 'Ask')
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
  await visible(window.getByRole('button', { name: 'Allow', exact: true })).click()
  await expect(modeChip(window)).toHaveAttribute('data-mode', 'code', { timeout: 60_000 })
  const continued = await agentRequest('Continue the task in Code mode.', from)
  expect(offeredTools(continued)).toEqual(expect.arrayContaining(['write', 'edit', 'bash']))

  // 2. Orchestrator (Execute): Code, then Tester + Reviewer at once, each a child of this chat
  await window.locator('[data-tutorial="new-chat-button"]').click()
  await setPermission(window, 'Execute')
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
