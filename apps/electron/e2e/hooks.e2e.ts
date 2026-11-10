/**
 * Hooks (E7-1): hook files `.nexgile/hooks/<id>.json` (KR-79), the Hooks panel
 * in the sidebar (KR-18), and automations.json compatibility.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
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

/** The default workspace's folder (`<configDir>/workspaces/<slug>`): the project root without a working directory. */
function defaultWorkspaceDir(configDir: string): string {
  const root = join(configDir, 'workspaces')
  const [slug] = readdirSync(root, { withFileTypes: true }).filter(e => e.isDirectory()).map(e => e.name)
  if (!slug) throw new Error(`No workspace folder in ${root}`)
  return join(root, slug)
}

function readJson(path: string): any {
  return JSON.parse(readFileSync(path, 'utf-8'))
}

/** A group of the Hooks list (Workspace, Global, From automations.json). */
function hooksGroup(window: Page, name: string) {
  return window.locator('[data-list-role="hooks"]').getByRole('region', { name, exact: true })
}

function hookRow(window: Page, group: string, name: string) {
  return hooksGroup(window, group).getByRole('listitem').filter({ hasText: name })
}

test('hook files are created, listed, toggled and run from the Hooks panel; automations.json keeps working', async ({ launch, profile }) => {
  const { window, pageErrors } = await launch()
  await completeOnboardingWithFakeLlm(window, llm)

  const workspaceDir = defaultWorkspaceDir(profile.configDir)
  const projectHooksDir = join(workspaceDir, '.nexgile', 'hooks')
  const globalHooksDir = join(profile.configDir, 'hooks')

  // Files written outside the app: an invalid project hook, a global hook, a manual agent hook,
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

  // KR-79: create a manual shell hook through the "+" form; it is written as a hook file
  await window.getByRole('button', { name: 'New hook' }).click()
  const dialog = window.getByRole('dialog')
  await expect(dialog.getByRole('heading', { name: 'New hook' })).toBeVisible()
  await dialog.getByLabel('Name').fill('Say hello')
  await expect(dialog.getByRole('combobox', { name: 'Trigger' })).toHaveText(/Manual/)
  await expect(dialog.getByRole('combobox', { name: 'Action' })).toHaveText(/Run a shell command/)
  await dialog.getByLabel('Command').fill('echo hook-ran')
  await dialog.getByLabel('Timeout (seconds)').fill('30')
  await dialog.getByRole('button', { name: 'Create hook' }).click()
  await expect(dialog).toBeHidden()

  const hookPath = join(projectHooksDir, 'say-hello.json')
  await expect.poll(() => existsSync(hookPath)).toBe(true)
  expect(readJson(hookPath)).toEqual({
    version: 1,
    name: 'Say hello',
    enabled: true,
    trigger: 'manual',
    action: { type: 'shell', command: 'echo hook-ran' },
    timeout: 30,
  })
  // Its detail page shows the file's fields
  await expect(window.getByRole('heading', { name: 'Say hello' })).toBeVisible()
  await expect(window.getByText('echo hook-ran').first()).toBeVisible()

  // KR-18: it is listed under Workspace with its trigger; toggling Enabled rewrites the file
  const row = hookRow(window, 'Workspace', 'Say hello')
  await expect(row).toContainText('Manual')
  const rowSwitch = row.getByRole('switch', { name: 'Enabled' })
  await expect(rowSwitch).toBeChecked()
  await rowSwitch.click()
  await expect.poll(() => readJson(hookPath).enabled).toBe(false)
  await expect(rowSwitch).not.toBeChecked()
  await rowSwitch.click()
  await expect.poll(() => readJson(hookPath).enabled).toBe(true)

  // Run the manual hook: the shell command runs and its output and exit code show
  await window.getByRole('button', { name: 'Run', exact: true }).click()
  await expect(window.getByLabel('Run output')).toContainText('hook-ran', { timeout: 30_000 })
  await expect(window.getByTestId('hook-run-status')).toHaveText('Exit code 0')
  await expect(window.getByRole('heading', { name: 'Run history' })).toBeVisible()
  const history = readFileSync(join(workspaceDir, 'hooks-history.jsonl'), 'utf-8')
  expect(history).toContain('"hookId":"say-hello"')

  // An invalid hook file is listed and its page says why
  const brokenRow = hookRow(window, 'Workspace', 'Broken hook')
  await expect(brokenRow).toContainText('Invalid')
  await brokenRow.getByRole('button').first().click()
  await expect(window.getByRole('alert')).toContainText('Unknown trigger "onSave"')

  // A global hook is listed under Global
  await expect(hookRow(window, 'Global', 'Global hello')).toContainText('File Save')

  // MSH-15: a hook file written outside the app runs only once approved (Review Workspace Hooks → Approve)
  await expect(hookRow(window, 'Workspace', 'Ask the agent')).toContainText('Needs approval')
  await expect(hookRow(window, 'Workspace', 'Say hello')).not.toContainText('Needs approval')
  await window.getByRole('button', { name: 'Review Workspace Hooks' }).click()
  const review = window.getByTestId('hook-review-dialog')
  await expect(review.locator('[data-hook-review="ask-agent"]')).toContainText(AGENT_PROMPT)
  await expect(review.locator('[data-hook-review="ask-agent"]')).toContainText('Needs approval')
  await expect(review.locator('[data-hook-review="say-hello"]')).toContainText('Approved')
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

  // automations.json: the agent-event entry shows under "From automations.json"; Convert writes a hook file
  const automationRow = hookRow(window, 'From automations.json', 'Guard shell')
  await expect(automationRow).toContainText('PreToolUse')
  await expect(automationRow).toContainText('Pre Tool Use')
  await automationRow.getByRole('button').first().click()
  await window.getByRole('button', { name: 'Convert to hook file' }).click()
  const convertedPath = join(projectHooksDir, 'automation-guard1.json')
  await expect.poll(() => existsSync(convertedPath)).toBe(true)
  expect(readJson(convertedPath)).toMatchObject({
    version: 1,
    name: 'Guard shell',
    enabled: true,
    trigger: 'preToolUse',
    matcher: 'Bash',
    action: { type: 'agent', prompt: 'Check the shell command' },
  })
  // The automation itself is kept
  expect(readJson(automationsPath).automations.PreToolUse[0].id).toBe('guard1')
  await expect(window.getByRole('heading', { name: 'Guard shell' })).toBeVisible()
  await expect(hookRow(window, 'Workspace', 'Guard shell')).toContainText('Pre Tool Use')
  await expect(hookRow(window, 'From automations.json', 'Guard shell')).toContainText('Converted')

  // An app-event automation still loads: the Automations view lists it
  await openCustomizeEntry(window, 'Automations')
  await expect(window.getByText('Daily summary').first()).toBeVisible()

  expect(pageErrors).toEqual([])
})
