/**
 * Editor commands (MSH-09): `/btw`, `/context`, `/memory`, `/goal`, `/batch`, `/import`, `/spec`
 * and `/migrate-to-skills` are caught in the composer before send, so they never reach the agent.
 *
 * - Each command is in the `/` menu with its description and argument hint.
 * - `/btw what changed?` opens the side pane; the main transcript is unchanged.
 * - `/goal tests pass` keeps the agent working until the judge says it holds; `/goal clear` removes it.
 * - `/spec view checkout` opens the spec; `/spec run checkout` runs its tasks after approval.
 * - `/import --dry-run` writes nothing.
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { lastUserText, startFakeLlmServer, systemPromptText, type FakeLlmServer, type FakeTurn } from './support/fake-llm-server'
import { completeOnboardingWithFakeLlm, composer, transcriptMessage } from './support/setup'

const REPLY = 'Sure, on it.'

let llm: FakeLlmServer
let respond: ((body: any) => FakeTurn | undefined) | undefined

test.beforeEach(async () => {
  respond = undefined
  llm = await startFakeLlmServer({ reply: REPLY, respond: body => respond?.(body) })
})

test.afterEach(async () => {
  await llm.close()
})

function write(path: string, content: string): void {
  mkdirSync(join(path, '..'), { recursive: true })
  writeFileSync(path, content)
}

/** Every file under `dir`, relative, sorted. */
function listFiles(dir: string): string[] {
  if (!existsSync(dir)) return []
  return (readdirSync(dir, { recursive: true }) as string[]).map(String).sort()
}

const slashMenu = (window: Page) => window.getByRole('listbox', { name: 'Slash commands' })

async function clearComposer(window: Page): Promise<void> {
  await composer(window).click()
  await window.keyboard.press('ControlOrMeta+A')
  await window.keyboard.press('Backspace')
  await expect(composer(window)).toHaveText('')
}

/** Type a command in the composer and press Enter. */
async function runCommand(window: Page, text: string, { leavesChat = false } = {}): Promise<void> {
  await clearComposer(window)
  await window.keyboard.type(text)
  await window.keyboard.press('Escape')
  await window.getByRole('button', { name: 'Send message' }).click()
  // The composer is cleared and nothing is sent to the agent
  if (!leavesChat) await expect(composer(window)).toHaveText('')
}

const agentTurns = () => llm.requests.filter(r => r.body?.stream === true && Array.isArray(r.body?.tools) && r.body.tools.length > 0)

test('editor commands: menu, /btw, /context, /goal, /spec, /import, /memory and /migrate-to-skills', async ({ launch, profile }) => {
  test.setTimeout(300_000)
  const project = join(profile.home, 'shop')
  // A spec with one open task
  write(join(project, '.nexgile', 'specs', 'checkout', 'requirements.md'), '# Requirements\n\nPAY-FOR-THE-CART-REQ.\n')
  write(join(project, '.nexgile', 'specs', 'checkout', 'tasks.md'), '# Implementation Plan\n\n- [ ] 1. Add the order model\n')
  // Another tool's setup to import
  write(join(project, 'CLAUDE.md'), '# Project rules\n\nUse tabs.\n')
  write(join(project, '.claude', 'commands', 'deploy.md'), '---\ndescription: Deploy the app\n---\nDeploy to staging.\n')
  // A rule to migrate
  write(join(project, '.nexgile', 'steering', 'api-style.md'), '---\ninclusion: manual\ndescription: REST API conventions\n---\nPlural resource names.\n')

  let judgeCalls = 0
  respond = (body) => {
    const system = systemPromptText(body)
    if (system.includes('You are answering a side question')) return { content: 'BTW-ANSWER-7f2: nothing has changed yet.' }
    if (system.includes('You are the goal judge')) {
      judgeCalls++
      return judgeCalls === 1
        ? { content: '{"met": false, "reason": "JUDGE-NOT-YET: the test run is missing"}' }
        : { content: '{"met": true, "reason": "JUDGE-MET: the tests ran and passed"}' }
    }
    const user = lastUserText(body)
    if (/Implement task 1 /.test(user)) return { content: 'Task 1 is implemented and its tests pass.' }
    if (user.includes('<goal_follow_up')) return { content: 'I ran the tests: 12 passed.' }
    return undefined
  }

  const { window, pageErrors } = await launch()
  await completeOnboardingWithFakeLlm(window, llm)
  const workspacesDir = join(profile.configDir, 'workspaces')
  const [workspaceSlug] = readdirSync(workspacesDir)
  const workspaceConfigPath = join(workspacesDir, workspaceSlug!, 'config.json')
  const workspaceConfig = JSON.parse(readFileSync(workspaceConfigPath, 'utf-8'))
  workspaceConfig.defaults = { ...(workspaceConfig.defaults ?? {}), workingDirectory: project }
  writeFileSync(workspaceConfigPath, JSON.stringify(workspaceConfig, null, 2))

  await window.locator('[data-tutorial="new-chat-button"]').click()
  await window.getByRole('button', { name: 'Trust folder' }).click()
  await expect(window.getByRole('button', { name: 'Trust folder' })).toHaveCount(0)

  // Each command is in the `/` menu with its description and argument hint
  await clearComposer(window)
  await window.keyboard.type('/')
  const menu = slashMenu(window)
  await expect(menu).toBeVisible()
  const expected: Array<[string, string, string]> = [
    ['btw', '<question>', 'Ask a side question without interrupting the task'],
    ['context', '', 'Show context window usage by category'],
    ['memory', '[<name> | edit <name> | forget <name> | open | help]', 'View and manage what Nexgile remembers'],
    ['goal', '<condition> | clear', 'Keep working until an independent model confirms a condition'],
    ['batch', '<description>', 'Plan a large change as parallel tasks in worktrees with draft PRs'],
    ['import', '[--dry-run] [claude|cursor|copilot|roo|kilo|windsurf]', 'Copy another tool\'s rules, skills, commands, agents and MCP servers into .nexgile'],
    ['spec', 'new|run|start|analyze|sync|view|trace <name>', 'Run a spec workflow command'],
    ['migrate-to-skills', '[--dry-run] [--include-glob <glob>] [--remove-originals]', 'Turn rules and commands into skills'],
  ]
  for (const [id, hint, description] of expected) {
    const option = menu.locator(`[data-slash-command="editor:${id}"]`)
    await expect(option).toBeVisible()
    await expect(option).toContainText(`/${id}`)
    if (hint) await expect(option).toContainText(hint)
    await expect(option).toContainText(description)
  }
  await menu.locator('[data-slash-command="editor:migrate-to-skills"]').scrollIntoViewIfNeeded()
  await window.screenshot({ path: test.info().outputPath('slash-menu.png') })
  await window.keyboard.press('Escape')

  // Start the chat with one normal message
  await clearComposer(window)
  await window.keyboard.type('hello there FIRST_TURN')
  await window.getByRole('button', { name: 'Send message' }).click()
  await expect(transcriptMessage(window, REPLY)).toBeVisible({ timeout: 90_000 })
  const turnsBefore = agentTurns().length

  // `/btw what changed?` opens the side pane and answers there; the transcript is unchanged
  await runCommand(window, '/btw what changed?')
  const pane = window.getByRole('region', { name: 'Side question' })
  await expect(pane).toBeVisible()
  await expect(pane.getByText('what changed?')).toBeVisible()
  await expect(pane.getByTestId('btw-answer')).toContainText('BTW-ANSWER-7f2')
  const btwRequest = llm.requests.find(r => systemPromptText(r.body).includes('You are answering a side question'))!
  expect(btwRequest.body.tools ?? []).toEqual([])
  expect(JSON.stringify(btwRequest.body)).toContain('there FIRST_TURN')
  expect(agentTurns().length).toBe(turnsBefore)
  await window.screenshot({ path: test.info().outputPath('btw-pane.png') })
  await pane.getByRole('button', { name: 'Close side question (Escape)' }).click()
  await expect(pane).toBeHidden()
  // Neither the question nor the answer is in the main transcript
  await expect(window.getByText('what changed?')).toHaveCount(0)
  await expect(window.getByText(/BTW-ANSWER-7f2/)).toHaveCount(0)

  // `/context` shows usage by category
  await runCommand(window, '/context')
  let card = window.locator('[data-editor-card="context"]')
  await expect(card).toBeVisible()
  await expect(card.getByRole('table', { name: 'Context usage by category' })).toBeVisible()
  for (const category of ['System prompt, tools and memory', 'Messages', 'Free space']) {
    await expect(card.getByText(category, { exact: true })).toBeVisible()
  }
  await window.screenshot({ path: test.info().outputPath('context-card.png') })
  await window.keyboard.press('Escape')
  await expect(card).toBeHidden()

  // `/memory help` lists the sub-commands
  await runCommand(window, '/memory help')
  card = window.locator('[data-editor-card="memory"]')
  await expect(card.getByText('/memory forget <name>')).toBeVisible()
  await window.keyboard.press('Escape')

  // `/goal tests pass` keeps the agent working until the judge says it holds
  await runCommand(window, '/goal tests pass')
  card = window.locator('[data-editor-card="goal"]')
  await expect(card.getByText('tests pass', { exact: true })).toBeVisible()
  await expect(card.getByText('Active', { exact: true })).toBeVisible()
  await window.keyboard.press('Escape')
  expect(agentTurns().length).toBe(turnsBefore)
  await clearComposer(window)
  await window.keyboard.type('run the tests GOAL_TURN')
  await window.getByRole('button', { name: 'Send message' }).click()
  await expect(window.getByText(/Goal met: JUDGE-MET/)).toBeVisible({ timeout: 90_000 })
  expect(judgeCalls).toBe(2)
  const followUp = agentTurns().find(r => lastUserText(r.body).includes('<goal_follow_up'))
  expect(followUp).toBeTruthy()
  expect(lastUserText(followUp!.body)).toContain('JUDGE-NOT-YET')
  await expect(window.getByText(/Goal not met yet \(1\): JUDGE-NOT-YET/)).toBeVisible()
  await expect(transcriptMessage(window, 'I ran the tests: 12 passed.')).toBeVisible()
  await window.screenshot({ path: test.info().outputPath('goal-met.png') })
  await runCommand(window, '/goal')
  card = window.locator('[data-editor-card="goal"]')
  await expect(card.getByText('Met', { exact: true })).toBeVisible()
  await window.keyboard.press('Escape')
  // `/goal clear` removes it: the next turn is not checked
  await runCommand(window, '/goal clear')
  await expect(window.locator('[data-editor-card="goal"]').getByText('Goal cleared.')).toBeVisible()
  await window.keyboard.press('Escape')
  await clearComposer(window)
  await window.keyboard.type('one more thing AFTER_CLEAR')
  await window.getByRole('button', { name: 'Send message' }).click()
  await expect.poll(() => agentTurns().some(r => lastUserText(r.body).includes('AFTER_CLEAR'))).toBe(true)
  await expect(window.getByRole('button', { name: 'Send message' })).toBeVisible({ timeout: 60_000 })
  await window.waitForTimeout(1_500)
  expect(judgeCalls).toBe(2)

  // `/import --dry-run` shows the plan and writes nothing
  const before = listFiles(join(project, '.nexgile'))
  await runCommand(window, '/import claude --dry-run')
  card = window.locator('[data-editor-card="import"]')
  await expect(card.getByRole('note')).toHaveText('Dry run: this is the plan only, nothing will be written.')
  await expect(card.getByRole('checkbox', { name: 'Command: deploy' })).toBeVisible()
  await expect(card.getByRole('button', { name: /^Import/ })).toHaveCount(0)
  await window.screenshot({ path: test.info().outputPath('import-dry-run.png') })
  await window.keyboard.press('Escape')
  expect(listFiles(join(project, '.nexgile'))).toEqual(before)
  expect(existsSync(join(project, '.nexgile', 'commands', 'deploy.md'))).toBe(false)

  // Without --dry-run only the ticked items are written
  await runCommand(window, '/import claude')
  card = window.locator('[data-editor-card="import"]')
  const rule = card.getByRole('checkbox', { name: 'Rule: claude' })
  await expect(card.getByRole('checkbox', { name: 'Command: deploy' })).toBeChecked()
  await expect(rule).toBeChecked()
  await rule.uncheck()
  await card.getByRole('button', { name: /^Import 1 item/ }).click()
  await expect(card.getByText('Wrote 1 item.')).toBeVisible()
  await window.keyboard.press('Escape')
  expect(existsSync(join(project, '.nexgile', 'commands', 'deploy.md'))).toBe(true)
  expect(existsSync(join(project, '.nexgile', 'steering', 'claude.md'))).toBe(false)

  // `/migrate-to-skills --dry-run` lists the rule and the imported command, and writes nothing
  await runCommand(window, '/migrate-to-skills --dry-run')
  card = window.locator('[data-editor-card="migrate"]')
  await expect(card.getByRole('checkbox', { name: 'Rule: api-style' })).toBeVisible()
  await expect(card.getByRole('note')).toBeVisible()
  await window.keyboard.press('Escape')
  expect(existsSync(join(project, '.agents', 'skills', 'api-style'))).toBe(false)

  // `/spec run checkout` asks first, then runs the open tasks
  await runCommand(window, '/spec run checkout')
  card = window.locator('[data-editor-card="spec"]')
  await expect(card.getByText('Run every unfinished task of the spec "checkout"? Each task runs in its own session.')).toBeVisible()
  expect(readFileSync(join(project, '.nexgile', 'specs', 'checkout', 'tasks.md'), 'utf-8')).toContain('- [ ] 1.')
  await card.getByRole('button', { name: 'Run tasks' }).click()
  await expect.poll(() => readFileSync(join(project, '.nexgile', 'specs', 'checkout', 'tasks.md'), 'utf-8'), { timeout: 90_000 }).toContain('- [x] 1. Add the order model')

  // `/spec view checkout` opens the spec
  await runCommand(window, '/spec view checkout', { leavesChat: true })
  await expect(window.getByRole('paragraph').filter({ hasText: 'PAY-FOR-THE-CART-REQ.' })).toBeVisible()
  await window.screenshot({ path: test.info().outputPath('spec-view.png') })

  // None of the commands reached the agent as a message
  for (const r of agentTurns()) {
    expect(lastUserText(r.body)).not.toMatch(/^\/(btw|context|memory|goal|import|spec|migrate-to-skills)\b/)
  }

  expect(pageErrors).toEqual([])
})
