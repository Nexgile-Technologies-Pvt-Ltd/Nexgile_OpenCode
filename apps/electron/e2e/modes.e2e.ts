/**
 * Modes (MSH-01), end to end: the role a session works in, next to its permission level.
 *
 * - A new session starts in Code (the composer form carries `code`).
 * - In Chat, the edit and command tools are not offered to the model.
 * - In Plan, writing notes.md works and writing src/a.ts is refused with "Markdown files only".
 * - A mode picked mid-conversation reaches the model with the next message.
 * - The mode is kept on the session (session list and header), and a session saved with the
 *   legacy slug `ask` opens as Chat.
 * - Permission level and mode change independently.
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
import { composerForm, openSlashMenu, pickMode, slashModeRow } from './support/modes'

let llm: FakeLlmServer

test.beforeEach(async () => {
  llm = await startFakeLlmServer({
    reply: 'Mode reply.',
    respond: toolCallsOnPrompt({
      PLAN_WRITES: [
        { name: 'write', arguments: { path: 'notes.md', content: '# Plan\n' } },
        { name: 'write', arguments: { path: 'src/a.ts', content: 'export const a = 1\n' } },
      ],
    }),
  })
})

test.afterEach(async () => {
  await llm.close()
})

async function setPermission(window: Page, name: 'Manual' | 'Bypass permissions'): Promise<void> {
  await window.getByRole('button', { name: /^Permissions:/ }).click()
  await window.getByRole('option', { name: new RegExp(`^${name}`) }).click()
  await expect(window.getByRole('button', { name: new RegExp(`^Permissions: ${name}`) })).toBeVisible()
}

/** The first agent request (it offers tools) whose last user message contains `text`, after `from`. */
async function agentRequest(text: string, from = 0): Promise<RecordedRequest> {
  let found: RecordedRequest | undefined
  await expect.poll(() => {
    found = llm.requests.slice(from).find(r => r.body?.stream === true && Array.isArray(r.body?.tools) && r.body.tools.length > 0 && lastUserText(r.body).includes(text))
    return !!found
  }, { timeout: 90_000 }).toBe(true)
  return found!
}

function offeredTools(request: RecordedRequest): string[] {
  return (request.body.tools as any[]).map(t => t?.function?.name ?? t?.name)
}

test('modes: Code by default, Chat offers no edit or command tools, Plan writes Markdown only', async ({ launch, profile }) => {
  test.setTimeout(300_000)
  let { app, window, pageErrors } = await launch()
  await completeOnboardingWithFakeLlm(window, llm)

  // A trusted project folder in Execute, so only the mode decides what runs
  const project = join(profile.home, 'project')
  mkdirSync(join(project, 'src'), { recursive: true })
  const workspacesDir = join(profile.configDir, 'workspaces')
  const [workspaceSlug] = readdirSync(workspacesDir)
  const workspaceConfigPath = join(workspacesDir, workspaceSlug!, '.nexgile', 'config.json')
  const workspaceConfig = JSON.parse(readFileSync(workspaceConfigPath, 'utf-8'))
  workspaceConfig.defaults = { ...(workspaceConfig.defaults ?? {}), workingDirectory: project }
  writeFileSync(workspaceConfigPath, JSON.stringify(workspaceConfig, null, 2))

  // A new session starts in Code, which the composer form carries
  await window.locator('[data-tutorial="new-chat-button"]').click()
  await expect(composerForm(window)).toHaveAttribute('data-composer-mode', 'code')
  await window.getByRole('button', { name: 'Trust folder' }).click()
  await expect(window.getByRole('button', { name: 'Trust folder' })).toHaveCount(0)
  await setPermission(window, 'Bypass permissions')

  // The `/` menu's Modes list the modes with their descriptions; hidden modes are never listed
  await openSlashMenu(window)
  await expect(slashModeRow(window, 'code')).toContainText('Write, modify, and refactor code')
  await expect(slashModeRow(window, 'chat')).toContainText('Get answers and explanations')
  await expect(slashModeRow(window, 'plan')).toBeVisible()
  await expect(slashModeRow(window, 'explore')).toHaveCount(0)
  await window.keyboard.press('Escape')
  await window.keyboard.press('ControlOrMeta+A')
  await window.keyboard.press('Backspace')
  await expect(composer(window)).toHaveText('')

  // Code: every tool is offered, and the role is in the system prompt
  await sendPrompt(window, 'hello CODE_TURN')
  const codeTurn = await agentRequest('CODE_TURN')
  expect(offeredTools(codeTurn)).toEqual(expect.arrayContaining(['read', 'write', 'edit', 'bash']))
  expect(systemPromptText(codeTurn.body)).toContain('<mode slug="code" name="Code">')
  await expect(window.getByText('Mode reply.').first()).toBeVisible({ timeout: 60_000 })

  // Chat, picked mid-conversation: no edit or command tools from the next message on, and the new
  // role travels with that message. The permission level stays Execute.
  await pickMode(window, 'chat')
  await expect(window.locator('[data-chat-header-mode="chat"]')).toHaveText('Chat')
  await expect(window.getByRole('button', { name: /^Permissions: Bypass permissions/ })).toBeVisible()
  const beforeChat = llm.requests.length
  await sendPrompt(window, 'question CHAT_TURN')
  const chatTurn = await agentRequest('CHAT_TURN', beforeChat)
  const chatTools = offeredTools(chatTurn)
  expect(chatTools).toContain('read')
  for (const name of ['write', 'edit', 'bash', 'mcp__session__dev_server']) expect(chatTools).not.toContain(name)
  expect(lastUserText(chatTurn.body)).toContain('This session switched to Chat mode')

  // Changing the permission level keeps the mode
  await setPermission(window, 'Manual')
  await expect(composerForm(window)).toHaveAttribute('data-composer-mode', 'chat')
  await setPermission(window, 'Bypass permissions')
  await expect(composerForm(window)).toHaveAttribute('data-composer-mode', 'chat')

  // Plan (a new session): notes.md is written, src/a.ts is refused with the mode's restriction
  await window.locator('[data-tutorial="new-chat-button"]').click()
  await setPermission(window, 'Bypass permissions')
  await pickMode(window, 'plan')
  const beforePlan = llm.requests.length
  await sendPrompt(window, 'write the plan PLAN_WRITES')
  const planTurn = await agentRequest('PLAN_WRITES', beforePlan)
  expect(offeredTools(planTurn)).toEqual(expect.arrayContaining(['read', 'write', 'edit']))
  expect(offeredTools(planTurn)).not.toContain('bash')
  expect(systemPromptText(planTurn.body)).toContain('<mode slug="plan" name="Plan">')
  let toolTurn: RecordedRequest | undefined
  await expect.poll(() => {
    toolTurn = llm.requests.slice(beforePlan).find(r => r.body?.stream === true && toolResultTexts(r.body).length >= 2)
    return !!toolTurn
  }, { timeout: 90_000 }).toBe(true)
  const [notes, source] = toolResultTexts(toolTurn!.body)
  expect(notes).not.toContain('can only edit files')
  expect(source).toContain('Markdown files only')
  await expect.poll(() => existsSync(join(project, 'notes.md'))).toBe(true)
  expect(existsSync(join(project, 'src', 'a.ts'))).toBe(false)
  await expect(window.getByText(/Tool result:/).first()).toBeVisible({ timeout: 60_000 })

  // The session list names a mode that is not Code
  await expect(window.locator('[data-history-mode="plan"]').first()).toBeVisible()
  await expect(window.locator('[data-history-mode="chat"]').first()).toBeVisible()
  await window.screenshot({ path: test.info().outputPath('modes-plan.png') })
  expect(pageErrors).toEqual([])

  // A session saved with the legacy slug `ask` opens as Chat after a restart
  const sessionsDir = join(workspacesDir, workspaceSlug!, '.nexgile', 'sessions')
  const sessionWithPlan = readdirSync(sessionsDir).find(id => {
    const file = join(sessionsDir, id, 'session.jsonl')
    return existsSync(file) && readFileSync(file, 'utf-8').split('\n')[0]!.includes('"modeSlug":"plan"')
  })
  expect(sessionWithPlan).toBeTruthy()
  await app.close()
  const file = join(sessionsDir, sessionWithPlan!, 'session.jsonl')
  const [header, ...rest] = readFileSync(file, 'utf-8').split('\n')
  writeFileSync(file, [JSON.stringify({ ...JSON.parse(header!), modeSlug: 'ask' }), ...rest].join('\n'))
  ;({ app, window, pageErrors } = await launch())
  await expect(window.locator('[data-history-mode="chat"]')).toHaveCount(2, { timeout: 30_000 })
  // Open the session that was saved as `ask` (the most recent one, listed first)
  await window.locator('[data-history-mode="chat"]').first().click()
  await expect(composerForm(window)).toHaveAttribute('data-composer-mode', 'chat')
  await expect(window.locator('[data-chat-header-mode="chat"]')).toHaveText('Chat')
  expect(pageErrors).toEqual([])
})
