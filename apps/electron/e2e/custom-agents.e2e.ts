/**
 * Custom agents (E9-7), end to end.
 *
 * KR-123  Agents defined in `.nexgile/agents/*.json|md` (workspace) and
 *         `~/.nexgile-opencode/agents` (user) bring their instructions, resources, tools,
 *         permissions, hooks and welcome message to the session.
 * KR-28   Settings → Agents lists the User and Workspace agents, sets the default
 *         for new chats, and "New agent" creates an agent file. (The composer has
 *         no agent picker: the built-in spec agents are the modes of the same names.)
 * KR-49   Each custom agent is a `/agent-name` command.
 *
 * The app runs the Pi backend against the fake model; assertions about what the
 * agent sees read the requests the fake model recorded.
 */
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import {
  lastMessageRole,
  lastUserText,
  startFakeLlmServer,
  toolResultTexts,
  type FakeLlmServer,
  type RecordedRequest,
} from './support/fake-llm-server'
import { completeOnboardingWithFakeLlm, composer, sendPrompt } from './support/setup'
import { closeSettings, openSettingsPage } from './support/settings-dialog'
import { isWritten } from './support/files'

const NODE = process.execPath.includes('bun') ? 'node' : process.execPath
const REVIEWER_RULES = 'REVIEWER-INSTRUCTIONS-41a: point out bugs first.'

let llm: FakeLlmServer

test.beforeEach(async () => {
  llm = await startFakeLlmServer({
    reply: 'Agent reply.',
    respond: (body) => {
      if (!Array.isArray(body?.tools) || body.tools.length === 0) return undefined
      if (!lastUserText(body).includes('RUN_TOOLS')) return undefined
      if (lastMessageRole(body) === 'user') {
        return {
          toolCalls: [
            { name: 'bash', arguments: { command: 'echo from-shell' } },
            { name: 'read', arguments: { path: 'docs/review-rules.md' } },
          ],
        }
      }
      return { content: 'Tools done.' }
    },
  })
})

test.afterEach(async () => {
  await llm.close()
})

function write(path: string, content: string): void {
  mkdirSync(join(path, '..'), { recursive: true })
  writeFileSync(path, content)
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

async function newChat(window: Page): Promise<void> {
  await window.locator('[data-tutorial="new-chat-button"]').click()
  await expect(window.getByRole('button', { name: 'Send message' })).toBeVisible()
}

/** The chat's agent as the composer reports it (there is no agent picker) */
const composerAgent = (window: Page) => window.locator('form[data-composer-agent]').first()
const agentRow = (window: Page, id: string) => window.getByRole('dialog').locator(`[data-agent-row="${id}"]`)

/** Pick a custom agent for the chat from the `/` menu (its Agents section row). */
async function pickAgentCommand(window: Page, typed: string, row: string): Promise<void> {
  await composer(window).click()
  await window.keyboard.type(typed)
  await window.getByRole('listbox', { name: 'Slash commands' }).getByRole('option', { name: row, exact: true }).click()
}

test('custom agents: Settings → Agents, instructions, tools, hooks, /agent-name commands and a default', async ({ launch, profile }) => {
  test.setTimeout(300_000)
  const { window, pageErrors } = await launch()
  await completeOnboardingWithFakeLlm(window, llm)

  // The project, with a workspace agent (JSON, Kiro field names) and a user agent (Markdown)
  const project = join(profile.home, 'project')
  write(join(project, 'docs', 'review-rules.md'), 'RESOURCE-RULES-7d2: every bug needs a test.\n')
  const hookScript = join(profile.home, 'agent-hook.js')
  write(hookScript, `console.log('AGENT-HOOK-55 ' + process.env.NEXGILE_HOOK_TRIGGER)`)
  write(join(project, '.nexgile', 'agents', 'reviewer.json'), JSON.stringify({
    name: 'Code reviewer',
    description: 'Reviews changes for bugs',
    icon: '🔍',
    prompt: REVIEWER_RULES,
    tools: ['read', 'shell'],
    permissions: { mode: 'ask', deny: ['shell'] },
    resources: ['file://docs/review-rules.md'],
    welcomeMessage: 'Name a branch or paste a diff to review.',
    hooks: [{ trigger: 'promptSubmit', action: { type: 'shell', command: `"${NODE}" "${hookScript}"` } }],
  }, null, 2))
  write(join(profile.configDir, 'agents', 'writer.md'), [
    '---',
    'name: Writer',
    'description: Drafts release notes',
    '---',
    'WRITER-INSTRUCTIONS-9e0: write in plain English.',
    '',
  ].join('\n'))
  const workspacesDir = join(profile.configDir, 'workspaces')
  const [workspaceSlug] = readdirSync(workspacesDir)
  const workspaceConfigPath = join(workspacesDir, workspaceSlug!, '.nexgile', 'config.json')
  const workspaceConfig = JSON.parse(readFileSync(workspaceConfigPath, 'utf-8'))
  workspaceConfig.defaults = { ...(workspaceConfig.defaults ?? {}), workingDirectory: project }
  writeFileSync(workspaceConfigPath, JSON.stringify(workspaceConfig, null, 2))

  // An untrusted project's agents are not loaded (issue #15): Settings → Agents says so
  await newChat(window)
  await openSettingsPage(window, 'Agents')
  await expect(agentRow(window, 'writer')).toHaveAttribute('data-agent-scope', 'user')
  await expect(agentRow(window, 'reviewer')).toHaveCount(0)
  await expect(window.getByRole('dialog').getByText(/not trusted yet, so its agents are not loaded/)).toBeVisible()
  await closeSettings(window)
  await window.getByRole('button', { name: 'Trust folder' }).click()
  await expect(window.getByRole('button', { name: 'Trust folder' })).toHaveCount(0)
  // MSH-15: the workspace agent's hook came with the project, so it runs once approved
  const hookReview = window.getByTestId('hook-review-banner')
  await hookReview.getByRole('button', { name: 'Review hooks' }).click()
  const review = window.getByTestId('hook-review-dialog')
  await expect(review.locator('[data-hook-review^="agent:reviewer/"]')).toContainText('Code reviewer')
  await review.getByRole('button', { name: 'Approve' }).click()
  await expect(hookReview).toBeHidden()

  // KR-28: Settings → Agents lists the User and Workspace agents; new chats start with Default
  await openSettingsPage(window, 'Agents')
  await expect(agentRow(window, 'writer')).toHaveAttribute('data-agent-scope', 'user')
  await expect(agentRow(window, 'reviewer')).toHaveAttribute('data-agent-scope', 'workspace')
  await expect(window.getByTestId('settings-default-agent')).toHaveAttribute('data-agent', 'default')
  await closeSettings(window)

  // Selecting an agent from the / menu: its welcome message and permission mode apply
  await pickAgentCommand(window, '/review', 'Code reviewer /reviewer')
  await expect(composerAgent(window)).toHaveAttribute('data-composer-agent', 'reviewer')
  await expect(window.locator('[data-agent-welcome="reviewer"]')).toContainText('Name a branch or paste a diff to review.')
  await expect(window.getByRole('button', { name: 'Permissions: Manual' })).toBeVisible({ timeout: 15_000 })

  // KR-123: instructions, resources and hooks reach the model; a denied tool is blocked
  await sendPrompt(window, 'RUN_TOOLS review the docs')
  const first = await agentRequest('RUN_TOOLS')
  const firstText = JSON.stringify(first.body)
  expect(firstText).toContain('REVIEWER-INSTRUCTIONS-41a')
  expect(firstText).toContain('RESOURCE-RULES-7d2')
  expect(lastUserText(first.body)).toContain('AGENT-HOOK-55 promptSubmit')
  let toolTurn: RecordedRequest | undefined
  await expect.poll(() => {
    toolTurn = llm.requests.find(r => r.body?.stream === true && lastMessageRole(r.body) === 'tool' && lastUserText(r.body).includes('RUN_TOOLS'))
    return !!toolTurn
  }, { timeout: 90_000 }).toBe(true)
  const [shell, read] = toolResultTexts(toolTurn!.body)
  expect(shell).toContain('The "Code reviewer" agent may not use')
  expect(shell).not.toContain('from-shell')
  expect(read).toContain('RESOURCE-RULES-7d2')
  await expect(window.getByText('Tools done.').first()).toBeVisible({ timeout: 60_000 })

  // KR-49: the / menu offers each custom agent; picking one switches the session to it
  await newChat(window)
  await composer(window).click()
  await window.keyboard.type('/writ')
  // NAM-02: an agent file is offered as a mode too; the Agents section's row picks the agent
  await window.getByRole('listbox', { name: 'Slash commands' }).getByRole('option', { name: 'Writer /writer', exact: true }).click()
  await expect(composerAgent(window)).toHaveAttribute('data-composer-agent', 'writer')
  const beforeWriter = llm.requests.length
  await sendPrompt(window, 'Draft the notes WRITER_TURN')
  const writerTurn = await agentRequest('WRITER_TURN', beforeWriter)
  expect(JSON.stringify(writerTurn.body)).toContain('WRITER-INSTRUCTIONS-9e0')
  expect(JSON.stringify(writerTurn.body)).not.toContain('REVIEWER-INSTRUCTIONS-41a')

  // …and `/agent-name message` typed in full selects the agent and sends the rest to it
  await newChat(window)
  const beforeTyped = llm.requests.length
  await sendPrompt(window, '/reviewer check TYPED_COMMAND')
  const typed = await agentRequest('TYPED_COMMAND', beforeTyped)
  expect(JSON.stringify(typed.body)).toContain('REVIEWER-INSTRUCTIONS-41a')
  expect(lastUserText(typed.body)).not.toContain('/reviewer')
  await expect(composerAgent(window)).toHaveAttribute('data-composer-agent', 'reviewer')

  // The message box says which agent answers in this chat, and its chip ends that (#1113)
  const agentChip = window.getByTestId('chat-agent-chip')
  await expect(agentChip).toContainText('Agent: Code reviewer')
  await window.screenshot({ path: test.info().outputPath('chat-agent-chip.png') })
  await agentChip.getByRole('button', { name: 'Stop using Code reviewer in this chat' }).click()
  await expect(agentChip).toHaveCount(0)
  await expect(composerAgent(window)).toHaveAttribute('data-composer-agent', 'default')
  const beforeDefault = llm.requests.length
  await sendPrompt(window, 'and now DEFAULT_TURN')
  const defaultTurn = await agentRequest('DEFAULT_TURN', beforeDefault)
  expect(JSON.stringify(defaultTurn.body)).not.toContain('REVIEWER-INSTRUCTIONS-41a')

  // Enter on the first row of `/reviewe` takes the agent, not the mode of the same name (NAM-02)
  await newChat(window)
  await composer(window).click()
  await window.keyboard.type('/reviewe')
  await expect(window.getByRole('listbox', { name: 'Slash commands' }).getByRole('option').first()).toBeVisible()
  await window.keyboard.press('Enter')
  await expect(composerAgent(window)).toHaveAttribute('data-composer-agent', 'reviewer')
  await expect(agentChip).toBeVisible()

  // KR-28: make the Writer the default for new chats (Settings → Agents)
  await openSettingsPage(window, 'Agents')
  const defaultAgent = window.getByTestId('settings-default-agent')
  await defaultAgent.getByRole('button').first().click()
  await window.getByRole('button', { name: /^Writer/ }).click()
  await expect.poll(() => JSON.parse(readFileSync(workspaceConfigPath, 'utf-8')).defaults?.agentId).toBe('writer')
  await expect(defaultAgent).toHaveAttribute('data-agent', 'writer')
  await closeSettings(window)
  await newChat(window)
  await expect(composerAgent(window)).toHaveAttribute('data-composer-agent', 'writer')

  // "New agent" (Settings → Agents) writes an agent file from the template and lists it
  await openSettingsPage(window, 'Agents')
  await window.getByTestId('settings-new-agent').click()
  const dialog = window.getByRole('dialog', { name: 'New agent' })
  await dialog.getByRole('textbox', { name: 'Name' }).fill('Docs helper')
  await expect(dialog.getByRole('textbox', { name: 'Command' })).toHaveValue('docs-helper')
  await dialog.getByRole('textbox', { name: 'Description' }).fill('Keeps the docs current')
  await dialog.getByRole('textbox', { name: 'Instructions' }).fill('DOCS-HELPER-INSTRUCTIONS-3c3')
  await dialog.getByRole('button', { name: 'Create' }).click()
  const created = join(project, '.nexgile', 'agents', 'docs-helper.md')
  await expect.poll(() => isWritten(created)).toBe(true)
  const createdText = readFileSync(created, 'utf-8')
  expect(createdText).toContain('name: "Docs helper"')
  expect(createdText).toContain('DOCS-HELPER-INSTRUCTIONS-3c3')
  expect(createdText).toContain('# tools:')
  await expect(agentRow(window, 'docs-helper')).toHaveAttribute('data-agent-scope', 'workspace')
  await closeSettings(window)

  expect(pageErrors).toEqual([])
})
