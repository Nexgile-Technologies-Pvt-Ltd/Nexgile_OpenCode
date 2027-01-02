/**
 * Hooks (E7-1, MSH-20): the Hooks panel in the sidebar (KR-18) creates, edits,
 * toggles and runs the hooks of `.nexgile/hooks.json` (KR-79); OpenCode's older
 * hook files written outside the app move into hooks.json, with a report;
 * automations.json keeps working and converts into hooks.json entries.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expectAccessible } from './support/axe'
import { expect, test } from './support/fixtures'
import { lastUserText, startFakeLlmServer, type FakeLlmServer } from './support/fake-llm-server'
import { completeOnboardingWithFakeLlm, openCustomizeEntry } from './support/setup'

const AGENT_PROMPT = 'Hook agent check-in please'

let llm: FakeLlmServer

test.beforeEach(async () => {
  llm = await startFakeLlmServer({ reply: 'Hook reply from the fake model.' })
})

test.afterEach(async () => {
  await llm.close()
})

/** The default workspace's data folder (`<configDir>/workspaces/<slug>/.nexgile`): the project root without a working directory. */
function defaultWorkspaceDir(configDir: string): string {
  const root = join(configDir, 'workspaces')
  const [slug] = readdirSync(root, { withFileTypes: true }).filter(e => e.isDirectory()).map(e => e.name)
  if (!slug) throw new Error(`No workspace folder in ${root}`)
  return join(root, slug, '.nexgile')
}

function readJson(path: string): any {
  return JSON.parse(readFileSync(path, 'utf-8'))
}

/** A hook of a hooks.json file (JSONC: comments and trailing commas are allowed, so they are stripped first). */
function hooksJsonEntry(path: string, id: string): any {
  if (!existsSync(path)) return undefined
  const text = readFileSync(path, 'utf-8').replace(/^\s*\/\/.*$/gm, '').replace(/,(\s*[\]}])/g, '$1')
  return (JSON.parse(text).hooks as any[]).find(h => h.id === id)
}

/** A group of the Hooks list (Workspace, Global, From automations.json). */
function hooksGroup(window: Page, name: string) {
  return window.locator('[data-list-role="hooks"]').getByRole('region', { name, exact: true })
}

function hookRow(window: Page, group: string, name: string) {
  return hooksGroup(window, group).getByRole('listitem').filter({ hasText: name })
}

test('hooks are created, listed, toggled and run from the Hooks panel; older hook files and automations.json move into hooks.json', async ({ launch, profile }) => {
  const { window, pageErrors } = await launch()
  await completeOnboardingWithFakeLlm(window, llm)

  const workspaceDir = defaultWorkspaceDir(profile.configDir)
  const projectHooksDir = join(workspaceDir, '.nexgile', 'hooks')
  const globalHooksDir = join(profile.configDir, 'hooks')
  const projectHooksJson = join(workspaceDir, '.nexgile', 'hooks.json')
  const globalHooksJson = join(profile.configDir, 'hooks.json')

  // Older hook files written outside the app: an invalid project hook, a global hook, a manual agent hook,
  // and an automations.json with an agent-event entry and an app-event entry.
  mkdirSync(projectHooksDir, { recursive: true })
  writeFileSync(join(projectHooksDir, 'broken.json'), JSON.stringify({ version: 1, name: 'Broken hook', trigger: 'onSave', action: { type: 'shell', command: 'echo x' } }))
  writeFileSync(join(projectHooksDir, 'ask-agent.json'), JSON.stringify({ version: 1, name: 'Ask the agent', trigger: 'manual', action: { type: 'agent', prompt: AGENT_PROMPT } }))
  mkdirSync(globalHooksDir, { recursive: true })
  writeFileSync(join(globalHooksDir, 'global-hello.json'), JSON.stringify({ version: 1, name: 'Global hello', trigger: 'fileSave', matcher: '*.md', action: { type: 'shell', command: 'echo global' } }))
  const automationsPath = join(workspaceDir, 'automations.json')
  const existingAutomations = existsSync(automationsPath) ? readJson(automationsPath) : {}
  writeFileSync(automationsPath, JSON.stringify({
    ...existingAutomations,
    version: existingAutomations.version ?? 2,
    automations: {
      ...(existingAutomations.automations ?? {}),
      PreToolUse: [{ id: 'guard1', name: 'Guard shell', matcher: 'Bash', actions: [{ type: 'prompt', prompt: 'Check the shell command' }] }],
      SchedulerTick: [{ id: 'daily1', name: 'Daily summary', cron: '0 9 * * *', actions: [{ type: 'prompt', prompt: 'Summarise the day' }] }],
    },
  }, null, 2))

  // KR-18: Customize → Hooks opens the Hooks panel
  await openCustomizeEntry(window, 'Hooks')
  await expect(hooksGroup(window, 'Workspace')).toBeVisible()

  // MSH-20: the older files moved into hooks.json; the panel shows the report
  const report = window.getByTestId('hook-migration-report').filter({ hasText: 'Workspace hook files moved' })
  await expect(report).toBeVisible({ timeout: 30_000 })
  await report.getByRole('button', { name: 'Details' }).click()
  await expect(report.locator('[data-migration-item="broken"]')).toContainText('Not migrated')
  await expect(report.locator('[data-migration-item="broken"]')).toContainText('Unknown trigger "onSave"')
  await expect(report.locator('[data-migration-item="ask-agent"]')).toContainText('Manual → manual')
  expect(hooksJsonEntry(projectHooksJson, 'ask-agent')).toEqual({ id: 'ask-agent', event: 'manual', name: 'Ask the agent', timeoutMs: 60000, type: 'agent', prompt: AGENT_PROMPT })
  expect(hooksJsonEntry(globalHooksJson, 'global-hello')).toMatchObject({ event: 'PostFileSave', matcher: { paths: ['*.md'] }, command: 'echo', args: ['global'] })
  expect(existsSync(join(projectHooksDir, 'ask-agent.json'))).toBe(false)
  expect(existsSync(join(workspaceDir, '.nexgile', 'hooks.migrated', 'broken.json'))).toBe(true)
  await expect(window.getByTestId('hook-migration-report').filter({ hasText: 'Global hook files moved' })).toBeVisible()

  // KR-79: create a manual shell hook through the "+" form; it is written into hooks.json
  await window.getByRole('button', { name: 'New hook' }).click()
  const dialog = window.getByRole('dialog')
  await expect(dialog.getByRole('heading', { name: 'New hook' })).toBeVisible()
  await dialog.getByLabel('Name').fill('Say hello')
  // NAM-03: the form names events and actions as hooks.json does
  const eventSelect = dialog.getByRole('combobox', { name: 'Event' })
  await expect(eventSelect).toHaveText('manual')
  await eventSelect.click()
  for (const event of ['UserPromptSubmit', 'Stop', 'TaskStart', 'PreToolUse', 'PostToolUse', 'PreCompact', 'PostCompact', 'PostFileCreate', 'PostFileSave', 'PostFileDelete', 'preTaskExecution', 'postTaskExecution', 'manual']) {
    await expect(window.getByRole('option', { name: event, exact: true })).toBeVisible()
  }
  await expect(window.getByRole('option', { name: /Prompt Submit|Agent Stop|File Save/ })).toHaveCount(0)
  await window.getByRole('option', { name: 'manual', exact: true }).click()
  await expect(dialog.getByRole('combobox', { name: 'Action' })).toHaveText('command · Run a command')
  await dialog.getByLabel('Command').fill('echo hook-ran')
  // A hook of a workspace may take two minutes: a longer time is refused, not cut without a word
  await dialog.getByLabel('Timeout (seconds)').fill('121')
  await dialog.getByRole('button', { name: 'Create hook' }).click()
  await expect(dialog.getByRole('alert')).toHaveText(/^Timeout \(seconds\): .*\b120\b/)
  expect(hooksJsonEntry(projectHooksJson, 'say-hello')).toBeUndefined()
  await dialog.getByLabel('Timeout (seconds)').fill('30')
  await dialog.getByRole('button', { name: 'Create hook' }).click()
  await expect(dialog).toBeHidden()

  await expect.poll(() => hooksJsonEntry(projectHooksJson, 'say-hello')).toBeTruthy()
  expect(hooksJsonEntry(projectHooksJson, 'say-hello')).toEqual({
    id: 'say-hello',
    event: 'manual',
    name: 'Say hello',
    timeoutMs: 30000,
    type: 'command',
    command: 'echo',
    args: ['hook-ran'],
    failureMode: 'block',
  })
  expect(existsSync(join(projectHooksDir, 'say-hello.json'))).toBe(false)
  // Its detail page shows the hook's fields
  await expect(window.getByRole('heading', { name: 'Say hello' })).toBeVisible()
  await expect(window.getByText('echo hook-ran').first()).toBeVisible()
  await expect(window.getByText('command · Run a command').first()).toBeVisible()

  // KR-18: it is listed under Workspace with its event; toggling Enabled rewrites its entry
  const row = hookRow(window, 'Workspace', 'Say hello')
  await expect(row).toContainText('manual')
  const rowSwitch = row.getByRole('switch', { name: 'Enabled' })
  await expect(rowSwitch).toBeChecked()
  await rowSwitch.click()
  await expect.poll(() => hooksJsonEntry(projectHooksJson, 'say-hello').enabled).toBe(false)
  await expect(rowSwitch).not.toBeChecked()
  await rowSwitch.click()
  await expect.poll(() => hooksJsonEntry(projectHooksJson, 'say-hello').enabled).toBeUndefined()

  // Run the manual hook: the command runs and its output and exit code show
  await window.getByRole('button', { name: 'Run', exact: true }).click()
  await expect(window.getByLabel('Run output')).toContainText('hook-ran', { timeout: 30_000 })
  await expect(window.getByTestId('hook-run-status')).toHaveText('Exit code 0')
  await expectAccessible(window)
  await expect(window.getByRole('heading', { name: 'Run history' })).toBeVisible()
  const history = readFileSync(join(workspaceDir, 'hooks-history.jsonl'), 'utf-8')
  expect(history).toContain('"hookId":"say-hello"')

  // A hooks.json entry that does not load is listed and its page says why
  const text = readFileSync(projectHooksJson, 'utf-8')
  writeFileSync(projectHooksJson, text.replace(/\]\s*}\s*$/, ',\n    { "id": "broken-entry", "event": "onSave", "command": "echo" }\n  ]\n}\n'))
  const brokenRow = hookRow(window, 'Workspace', 'broken-entry')
  await expect(brokenRow).toContainText('Invalid', { timeout: 30_000 })
  await brokenRow.getByRole('button').first().click()
  await expect(window.getByRole('alert')).toContainText('Unknown event "onSave"')

  // A global hook is listed under Global
  await expect(hookRow(window, 'Global', 'Global hello')).toContainText('PostFileSave')

  // MSH-15: a hook written outside the app runs only once approved (Review Workspace Hooks → Approve)
  await expect(hookRow(window, 'Workspace', 'Ask the agent')).toContainText('Needs approval')
  await expect(hookRow(window, 'Workspace', 'Say hello')).not.toContainText('Needs approval')
  await window.getByRole('button', { name: 'Review Workspace Hooks' }).click()
  const review = window.getByTestId('hook-review-dialog')
  await expect(review.locator('[data-hook-review="hooks.json:ask-agent"]')).toContainText(AGENT_PROMPT)
  await expect(review.locator('[data-hook-review="hooks.json:ask-agent"]')).toContainText('Needs approval')
  // NAM-03: the review names the event and the hooks.json type
  await expect(review.locator('[data-hook-review="hooks.json:ask-agent"] [data-testid="hook-review-type"]')).toHaveText('agent')
  await expect(review.locator('[data-hook-review="hooks.json:say-hello"] [data-testid="hook-review-type"]')).toHaveText('command')
  await expect(review.locator('[data-hook-review="hooks.json:say-hello"]')).toContainText('manual')
  await expect(review.locator('[data-hook-review="hooks.json:say-hello"]')).toContainText('Approved')
  await review.getByRole('button', { name: 'Approve' }).click()
  await expect(review).toBeHidden()
  await expect(hookRow(window, 'Workspace', 'Ask the agent')).not.toContainText('Needs approval')

  // A manual agent hook starts a new chat session with its prompt
  await hookRow(window, 'Workspace', 'Ask the agent').getByRole('button').first().click()
  await expect(window.getByRole('heading', { name: 'Ask the agent' })).toBeVisible()
  await window.getByRole('button', { name: 'Run', exact: true }).click()
  await expect(window.getByTestId('hook-run-status')).toHaveText('Started a session', { timeout: 30_000 })
  await expect.poll(
    () => llm.requests.some(r => r.body?.stream === true && lastUserText(r.body).includes(AGENT_PROMPT)),
    { timeout: 90_000 },
  ).toBe(true)

  // automations.json: the agent-event entry shows under "From automations.json"; Convert adds a hooks.json entry
  const automationRow = hookRow(window, 'From automations.json', 'Guard shell')
  await expect(automationRow).toContainText('PreToolUse')
  await expect(automationRow).toContainText('PreToolUse → PreToolUse')
  await automationRow.getByRole('button').first().click()
  await expect(window.getByLabel('hooks.json preview')).toContainText('"id": "automation-guard1"')
  await window.getByRole('button', { name: 'Convert to hook' }).click()
  await expect.poll(() => hooksJsonEntry(projectHooksJson, 'automation-guard1')).toBeTruthy()
  expect(hooksJsonEntry(projectHooksJson, 'automation-guard1')).toMatchObject({
    event: 'PreToolUse',
    name: 'Guard shell',
    matcher: { tools: ['Bash'] },
    type: 'agent',
    prompt: 'Check the shell command',
  })
  // The automation itself is kept
  expect(readJson(automationsPath).automations.PreToolUse[0].id).toBe('guard1')
  await expect(window.getByRole('heading', { name: 'Guard shell' })).toBeVisible()
  await expect(hookRow(window, 'Workspace', 'Guard shell')).toContainText('PreToolUse')
  await expect(hookRow(window, 'From automations.json', 'Guard shell')).toContainText('Converted')

  // An app-event automation still loads: the Automations view lists it
  await openCustomizeEntry(window, 'Automations')
  await expect(window.getByText('Daily summary').first()).toBeVisible()

  expect(pageErrors).toEqual([])
})
