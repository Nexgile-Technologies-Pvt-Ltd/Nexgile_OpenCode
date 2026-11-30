/**
 * The Coding Agent's core built-in modes (MSH-02), end to end:
 *
 * - The `/` menu's Modes list Plan, Spec, Code, Chat, Debug, Spec Bootstrap, Spec Sync, Orchestrator,
 *   Tester, Reviewer, Shipper, then the specialist modes (MSH-03), then this app's Bug Fix and
 *   Quick Spec; Explore, Coordinator and
 *   Greenfield are never listed, and switch_mode refuses them.
 * - switch_mode to Code continues the task in Code with Code's tools.
 * - Tester writes e2e/login.spec.ts and is refused src/app.ts.
 * - Shipper's `git push origin main` is refused.
 * - Plan's plan_exit shows Start a new session / Review / Proceed, and Proceed switches the
 *   session to Code and tells the agent to implement the plan file.
 *
 * The app runs the Pi backend against the fake model; what the agent was offered and told is read
 * from the requests the fake model recorded.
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
  toolResultTexts,
  type FakeLlmServer,
  type RecordedRequest,
} from './support/fake-llm-server'
import { completeOnboardingWithFakeLlm, composer, sendPrompt } from './support/setup'
import { composerForm, openSlashMenu, pickMode, slashMenu, slashModeRow } from './support/modes'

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

/** The first agent request whose last user message contains `text`, after `from`. */
async function agentRequest(text: string, from = 0): Promise<RecordedRequest> {
  let found: RecordedRequest | undefined
  await expect.poll(() => {
    found = llm!.requests.slice(from).find(r => isAgentRequest(r) && lastUserText(r.body).includes(text))
    return !!found
  }, { timeout: 90_000 }).toBe(true)
  return found!
}

/** The results of the tool calls answered in the first agent request after `from` that ends with them. */
async function toolResults(from: number, count = 1): Promise<string[]> {
  const trailing = (r: RecordedRequest): string[] => {
    const messages: any[] = Array.isArray(r.body?.messages) ? r.body.messages : []
    const results: any[] = []
    for (let i = messages.length - 1; i >= 0 && messages[i]?.role === 'tool'; i--) results.unshift(messages[i])
    return toolResultTexts({ messages: results })
  }
  let found: string[] = []
  await expect.poll(() => {
    const request = llm!.requests.slice(from).find(r => r.body?.stream === true && trailing(r).length >= count)
    found = request ? trailing(request) : []
    return found.length >= count
  }, { timeout: 90_000 }).toBe(true)
  return found
}

function offeredTools(request: RecordedRequest): string[] {
  return (request.body.tools as any[]).map(t => t?.function?.name ?? t?.name)
}

test('core modes: mode order, hidden modes, Tester, Shipper and plan_exit', async ({ launch, profile }) => {
  test.setTimeout(420_000)
  const project = join(profile.home, 'project')
  mkdirSync(join(project, 'src'), { recursive: true })
  const planFile = join(project, 'login-plan.md')

  llm = await startFakeLlmServer({
    reply: 'Mode reply.',
    respond: toolCallsOnPrompt({
      // A hidden mode is refused; the Explore helper is refused with a pointer to new_task (MSH-07)
      SWITCH_HIDDEN: [
        { name: 'mcp__session__switch_mode', arguments: { mode_slug: 'coordinator' } },
        { name: 'mcp__session__switch_mode', arguments: { mode_slug: 'explore' } },
      ],
      SWITCH_CODE: [{ name: 'mcp__session__switch_mode', arguments: { mode_slug: 'code', reason: 'the user wants a change' } }],
      TESTER_WRITES: [
        { name: 'write', arguments: { path: 'e2e/login.spec.ts', content: 'test("login", async () => {})\n' } },
        { name: 'write', arguments: { path: 'src/app.ts', content: 'export const app = 1\n' } },
      ],
      SHIPPER_PUSH: [{ name: 'bash', arguments: { command: 'git push origin main' } }],
      PLAN_WRITE: [{ name: 'write', arguments: { path: 'login-plan.md', content: '# Login plan\n\n1. Add the form\n2. Add the tests\n' } }],
      PLAN_EXIT: [{ name: 'mcp__session__plan_exit', arguments: { path: planFile } }],
    }),
  })

  const { window, pageErrors } = await launch()
  await completeOnboardingWithFakeLlm(window, llm)

  // A trusted project folder in Bypass permissions, so only the mode decides what runs
  const workspacesDir = join(profile.configDir, 'workspaces')
  const [workspaceSlug] = readdirSync(workspacesDir)
  const workspaceConfigPath = join(workspacesDir, workspaceSlug!, '.nexgile', 'config.json')
  const workspaceConfig = JSON.parse(readFileSync(workspaceConfigPath, 'utf-8'))
  workspaceConfig.defaults = { ...(workspaceConfig.defaults ?? {}), workingDirectory: project }
  writeFileSync(workspaceConfigPath, JSON.stringify(workspaceConfig, null, 2))

  await window.locator('[data-tutorial="new-chat-button"]').click()
  await window.getByRole('button', { name: 'Trust folder' }).click()
  await expect(window.getByRole('button', { name: 'Trust folder' })).toHaveCount(0)
  await setPermission(window, 'Bypass permissions')

  // The `/` menu's Modes: the eleven core modes in the Coding Agent's order, then its 21 specialist
  // modes (MSH-03), then Bug Fix and Quick Spec; the hidden modes are not there
  await openSlashMenu(window)
  const rows = slashMenu(window).locator('[data-slash-command^="mode:"]')
  await expect(rows).toHaveCount(34)
  const listed = await rows.evaluateAll(nodes => nodes.map(node => node.getAttribute('data-slash-command')!.slice('mode:'.length)))
  expect(listed.slice(0, 11)).toEqual(['plan', 'spec', 'code', 'chat', 'debug', 'spec-bootstrap', 'spec-sync', 'orchestrator', 'tester', 'reviewer', 'shipper'])
  expect(listed.slice(32)).toEqual(['bugfix', 'quick-spec'])
  for (const hidden of ['explore', 'coordinator', 'greenfield']) await expect(slashModeRow(window, hidden)).toHaveCount(0)
  await expect(slashModeRow(window, 'shipper')).toContainText('Stage, commit, and push approved changes to a feature branch')
  await expect(rows.last()).toBeVisible()
  await window.keyboard.press('Escape')
  await window.keyboard.press('ControlOrMeta+A')
  await window.keyboard.press('Backspace')
  await expect(composer(window)).toHaveText('')

  // Chat: switch_mode refuses a hidden mode; switching to Code continues the task in Code
  await pickMode(window, 'chat')
  let from = llm.requests.length
  await sendPrompt(window, 'try SWITCH_HIDDEN')
  const chatTurn = await agentRequest('SWITCH_HIDDEN', from)
  expect(offeredTools(chatTurn)).toContain('mcp__session__switch_mode')
  expect(offeredTools(chatTurn)).not.toContain('mcp__session__plan_exit')
  const hiddenRefusals = (await toolResults(from, 2)).join('\n')
  expect(hiddenRefusals).toContain('The Coordinator mode ("coordinator") is hidden and cannot be switched to')
  expect(hiddenRefusals).toContain('delegate the question with new_task (mode "explore") instead of switching to it')
  await expect(composerForm(window)).toHaveAttribute('data-composer-mode', 'chat')
  await expect(window.getByText(/Tool result:/).first()).toBeVisible({ timeout: 60_000 })

  from = llm.requests.length
  await sendPrompt(window, 'change it SWITCH_CODE')
  expect((await toolResults(from)).join('\n')).toContain('Switched to Code mode')
  await expect(composerForm(window)).toHaveAttribute('data-composer-mode', 'code')
  const continued = await agentRequest('Continue the task in Code mode.', from)
  expect(offeredTools(continued)).toEqual(expect.arrayContaining(['write', 'edit', 'bash']))
  expect(lastUserText(continued.body)).toContain('This session switched to Code mode')

  // Tester (a new session): e2e/login.spec.ts is written, src/app.ts is refused
  await window.locator('[data-tutorial="new-chat-button"]').click()
  await setPermission(window, 'Bypass permissions')
  await pickMode(window, 'tester')
  from = llm.requests.length
  await sendPrompt(window, 'save the journey TESTER_WRITES')
  const testerTurn = await agentRequest('TESTER_WRITES', from)
  expect(systemPromptText(testerTurn.body)).toContain('<mode slug="tester" name="Tester">')
  const [journey, source] = await toolResults(from, 2)
  expect(journey).not.toContain('can only edit files')
  expect(source).toContain('End-to-end journeys in an e2e/ folder')
  await expect.poll(() => existsSync(join(project, 'e2e', 'login.spec.ts'))).toBe(true)
  expect(existsSync(join(project, 'src', 'app.ts'))).toBe(false)

  // Shipper (a new session): no file tools, and a push to main is refused
  await window.locator('[data-tutorial="new-chat-button"]').click()
  await setPermission(window, 'Bypass permissions')
  await pickMode(window, 'shipper')
  from = llm.requests.length
  await sendPrompt(window, 'ship it SHIPPER_PUSH')
  const shipperTurn = await agentRequest('SHIPPER_PUSH', from)
  expect(offeredTools(shipperTurn)).toContain('bash')
  for (const name of ['read', 'write', 'edit']) expect(offeredTools(shipperTurn)).not.toContain(name)
  expect((await toolResults(from)).join('\n')).toContain('Shipper mode never pushes to main')

  // Plan (a new session): plan_exit shows the three choices; Proceed switches to Code
  await window.locator('[data-tutorial="new-chat-button"]').click()
  await setPermission(window, 'Bypass permissions')
  await pickMode(window, 'plan')
  from = llm.requests.length
  await sendPrompt(window, 'write it PLAN_WRITE')
  await toolResults(from)
  await expect.poll(() => existsSync(planFile)).toBe(true)
  await expect(window.getByText(/Tool result:/).first()).toBeVisible({ timeout: 60_000 })
  from = llm.requests.length
  await sendPrompt(window, 'done PLAN_EXIT')
  const planTurn = await agentRequest('PLAN_EXIT', from)
  expect(offeredTools(planTurn)).toContain('mcp__session__plan_exit')
  const choices = window.locator('[data-plan-exit-choice]')
  await expect(choices).toHaveCount(3, { timeout: 60_000 })
  await expect(choices.nth(0)).toHaveText('Start a new session')
  await expect(choices.nth(1)).toHaveText('Review')
  await expect(choices.nth(2)).toHaveText('Proceed')
  await expect(window.getByText('Login plan').first()).toBeVisible()
  await window.screenshot({ path: test.info().outputPath('core-modes-plan-exit.png') })

  from = llm.requests.length
  await window.locator('[data-plan-exit-choice="implement"]').click()
  await expect(composerForm(window)).toHaveAttribute('data-composer-mode', 'code')
  await expect(window.locator('[data-chat-header-mode="code"]')).toHaveText('Code')
  await expect(window.locator('[data-plan-exit-decision="implement"]')).toHaveText('Approved: implementing in Code')
  const implementTurn = await agentRequest(`Plan saved at ${planFile}. You are now in Code mode. Implement the plan in that file.`, from)
  expect(offeredTools(implementTurn)).toEqual(expect.arrayContaining(['write', 'edit', 'bash']))
  expect(lastUserText(implementTurn.body)).toContain('This session switched to Code mode')
  expect(pageErrors).toEqual([])
})
