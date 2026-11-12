/**
 * Agent Stop hooks with confirm options (E7-5).
 *
 * KR-90  A Stop hook can include a `confirm` block with options: when the agent
 *        finishes, the chat asks the hook's question; the hook runs only once
 *        an option is picked, and gets the choice (NEXGILE_CONFIRM_VALUE for a
 *        command, {{confirm.value}} in an agent prompt). Skip runs nothing. The
 *        answered cards survive a restart, and the hook form edits the block.
 *        MSH-20: the older hook files move into hooks.json as Stop hooks with
 *        `confirm` (an OpenCode extension), and still ask first.
 *
 * Hook commands are small Node scripts, so they run the same in sh and cmd.exe.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from './support/fixtures'
import { approveProjectHooks, trustFolder } from './support/trust'
import { lastUserText, startFakeLlmServer, type FakeLlmServer } from './support/fake-llm-server'
import { completeOnboardingWithFakeLlm, openCustomizeEntry, sendPrompt, transcriptMessage } from './support/setup'

const NODE = process.execPath.includes('bun') ? 'node' : process.execPath
const REPLY = 'Done with the change.'
const FOLLOW_UP_REPLY = 'Reviewed the change for security issues.'

let llm: FakeLlmServer

test.beforeEach(async () => {
  llm = await startFakeLlmServer({
    reply: REPLY,
    respond: (body) => {
      if (!Array.isArray(body?.tools) || body.tools.length === 0) return undefined
      if (lastUserText(body).includes('hook_follow_up')) return { content: FOLLOW_UP_REPLY }
      return undefined
    },
  })
})

test.afterEach(async () => {
  await llm.close()
})

test('KR-90: Agent Stop hooks ask with options before they run', async ({ launch, profile }) => {
  const first = await launch()
  const { window } = first
  await completeOnboardingWithFakeLlm(window, llm)

  // The project (the workspace's default working directory) with two Agent Stop hooks that ask first
  const project = join(profile.home, 'project')
  // Project hook files load only from trusted folders (#15)
  await trustFolder(window, project)
  const hooksDir = join(project, '.nexgile', 'hooks')
  mkdirSync(hooksDir, { recursive: true })
  const ranFile = join(project, 'confirm-ran.txt')
  const script = join(project, 'run-tests.js')
  writeFileSync(script, `
    require('fs').writeFileSync(${JSON.stringify(ranFile)}, process.env.NEXGILE_CONFIRM_VALUE + ' ' + process.env.NEXGILE_CONFIRM_LABEL)
    console.log('suite ' + process.env.NEXGILE_CONFIRM_VALUE + ' passed')
  `)
  writeFileSync(join(hooksDir, 'run-tests.json'), JSON.stringify({
    version: 1,
    name: 'Run tests',
    trigger: 'agentStop',
    confirm: { message: 'Run the tests now?', options: [{ label: 'Unit tests', value: 'unit' }, { label: 'All tests', value: 'all' }] },
    action: { type: 'shell', command: `"${NODE}" "${script}"` },
  }, null, 2))
  writeFileSync(join(hooksDir, 'ask-review.json'), JSON.stringify({
    version: 1,
    name: 'Ask for a review',
    trigger: 'agentStop',
    confirm: { message: 'Ask the agent to review the change?', options: [{ label: 'Security review', value: 'security' }] },
    action: { type: 'agent', prompt: 'Review the change for {{confirm.value}} issues.' },
  }, null, 2))
  // Project hooks run once the user approved them (MSH-15)
  await approveProjectHooks(window, project)

  const workspacesDir = join(profile.configDir, 'workspaces')
  const [workspaceSlug] = readdirSync(workspacesDir)
  const workspaceConfigPath = join(workspacesDir, workspaceSlug!, '.nexgile', 'config.json')
  const workspaceConfig = JSON.parse(readFileSync(workspaceConfigPath, 'utf-8'))
  workspaceConfig.defaults = { ...(workspaceConfig.defaults ?? {}), workingDirectory: project }
  writeFileSync(workspaceConfigPath, JSON.stringify(workspaceConfig, null, 2))

  await window.locator('[data-tutorial="new-chat-button"]').click()
  await expect(window.getByRole('button', { name: 'Send message' })).toBeVisible()

  // The turn ends; both hooks ask instead of running
  await sendPrompt(window, 'Make the change')
  await expect(transcriptMessage(window, REPLY)).toBeVisible({ timeout: 90_000 })
  const tests = window.getByRole('group', { name: 'Hook question: Run tests' })
  const review = window.getByRole('group', { name: 'Hook question: Ask for a review' })
  await expect(tests).toContainText('Run the tests now?')
  await expect(tests.getByRole('button', { name: 'Unit tests' })).toBeVisible()
  await expect(tests.getByRole('button', { name: 'All tests' })).toBeVisible()
  await expect(review).toContainText('Ask the agent to review the change?')
  expect(existsSync(ranFile)).toBe(false)

  // Picking an option runs the command with the choice
  await tests.getByRole('button', { name: 'Unit tests' }).click()
  await expect(tests.getByRole('status')).toContainText('Ran with “Unit tests”.')
  await expect(tests.getByRole('status')).toContainText('suite unit passed')
  await expect(tests.getByRole('button', { name: 'All tests' })).toHaveCount(0)
  expect(readFileSync(ranFile, 'utf-8')).toBe('unit Unit tests')

  // An agent action sends its prompt, with the choice, to the agent
  await review.getByRole('button', { name: 'Security review' }).click()
  await expect(review.getByRole('status')).toContainText('Asked the agent.')
  await expect(transcriptMessage(window, FOLLOW_UP_REPLY)).toBeVisible({ timeout: 90_000 })
  const followUp = llm.requests.find(r => lastUserText(r.body).includes('hook_follow_up'))
  expect(lastUserText(followUp!.body)).toContain('Review the change for security issues.')
  expect(lastUserText(followUp!.body)).toContain('hook="Ask for a review" choice="Security review"')

  // The follow-up turn asked again; Skip runs nothing
  const questions = window.getByRole('group', { name: 'Hook question: Run tests' })
  await expect(questions).toHaveCount(2)
  const second = questions.nth(1)
  await second.getByRole('button', { name: 'Skip' }).click()
  await expect(second.getByRole('status')).toContainText('Skipped. The hook did not run.')
  expect(readFileSync(ranFile, 'utf-8')).toBe('unit Unit tests')

  // The hook's run history has the confirmed run
  const history = readFileSync(join(workspacesDir, workspaceSlug!, '.nexgile', 'hooks-history.jsonl'), 'utf-8')
  expect(history).toContain('"hookId":"run-tests"')

  // The answered cards survive a restart
  await first.app.close()
  const second2 = await launch()
  // The app reopens the last session
  const reloaded = second2.window.getByRole('group', { name: 'Hook question: Run tests' })
  await expect(reloaded.first().getByRole('status')).toContainText('Ran with “Unit tests”.', { timeout: 60_000 })
  await expect(reloaded.nth(1).getByRole('status')).toContainText('Skipped. The hook did not run.')
  expect(first.pageErrors).toEqual([])
  expect(second2.pageErrors).toEqual([])
})

test('KR-90: the hook form sets the question and options of an Agent Stop hook', async ({ launch, profile }) => {
  const { app, window, pageErrors } = await launch()
  // The app's smallest window: the long form scrolls inside the dialog, so "Create hook" stays reachable.
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setSize(800, 600))
  await completeOnboardingWithFakeLlm(window, llm)
  await openCustomizeEntry(window, 'Hooks')

  await window.getByRole('button', { name: 'New hook' }).click()
  const dialog = window.getByRole('dialog')
  await dialog.getByLabel('Name').fill('Deploy check')
  // Only Agent Stop hooks can ask first
  await expect(dialog.getByRole('switch', { name: 'Ask before running' })).toHaveCount(0)
  await dialog.getByRole('combobox', { name: 'Event' }).click()
  await window.getByRole('option', { name: 'Stop', exact: true }).click()
  await dialog.getByRole('switch', { name: 'Ask before running' }).click()
  await dialog.getByLabel('Question').fill('Deploy to which environment?')
  await dialog.getByLabel('Options').fill('Staging, Production=prod')
  await dialog.getByLabel('Command').fill('echo deploy')
  await dialog.getByRole('button', { name: 'Create hook' }).click()
  await expect(dialog).toBeHidden()

  // Written to the workspace's hooks.json (the workspace folder is the project root here) as a Stop hook (MSH-20)
  const workspacesDir = join(profile.configDir, 'workspaces')
  const config = JSON.parse(readFileSync(join(profile.configDir, 'config.json'), 'utf-8')) as { workspaces: Array<{ rootPath: string }> }
  const root = config.workspaces[0]?.rootPath ?? join(workspacesDir, readdirSync(workspacesDir)[0]!)
  const hookPath = join(root, '.nexgile', 'hooks.json')
  const entry = () => existsSync(hookPath) ? (JSON.parse(readFileSync(hookPath, 'utf-8')).hooks as any[]).find(h => h.id === 'deploy-check') : undefined
  await expect.poll(() => !!entry()).toBe(true)
  expect(entry()).toMatchObject({
    event: 'Stop',
    command: 'echo',
    args: ['deploy'],
    confirm: { message: 'Deploy to which environment?', options: [{ label: 'Staging', value: 'staging' }, { label: 'Production', value: 'prod' }] },
  })
  // The detail page lists the question and options
  await expect(window.getByRole('heading', { name: 'Deploy check' })).toBeVisible()
  await expect(window.getByText('Deploy to which environment? — Staging / Production')).toBeVisible()
  expect(pageErrors).toEqual([])
})
