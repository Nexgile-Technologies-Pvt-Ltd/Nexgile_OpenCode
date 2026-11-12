/**
 * Pre/Post Task Execution hooks (E7-4).
 *
 * KR-87  Hooks can trigger before and after a spec task runs. Running a spec's tasks fires the
 *        project's Pre Task Execution hooks before each task's session starts (their output and
 *        agent prompts reach the task's prompt; a failing command stops the task and the spec page
 *        says why) and its Post Task Execution hooks after each task finishes (commands get the
 *        task's status; agent prompts go to the task's chat).
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { lastUserText, startFakeLlmServer, systemPromptText, type FakeLlmServer, type FakeTurn } from './support/fake-llm-server'
import { completeOnboardingWithFakeLlm, openCustomizeEntry, transcriptMessage } from './support/setup'
import { approveProjectHooks } from './support/trust'

const REPLY = 'Done with this step.'
const IS_WINDOWS = process.platform === 'win32'

let llm: FakeLlmServer
let respond: ((body: any) => FakeTurn | undefined) | undefined

test.beforeEach(async () => {
  respond = undefined
  llm = await startFakeLlmServer({ reply: REPLY, respond: body => respond?.(body) })
})

test.afterEach(async () => {
  await llm.close()
})

/** The agent's turns: streaming chat requests other than title generation. */
const chatRequests = () => llm.requests.filter(r => r.body?.stream === true && !systemPromptText(r.body).startsWith('Reply with ONLY'))

function findSpecDir(roots: string[], name: string): string | null {
  for (const root of roots) {
    if (!existsSync(root)) continue
    const entries = readdirSync(root, { recursive: true }) as string[]
    const suffix = join('.nexgile', 'specs', name)
    const match = entries.find(entry => String(entry).endsWith(suffix))
    if (match) return join(root, String(match))
  }
  return null
}

async function createSpecFromPanel(window: Page, roots: string[], name: string, slug: string, description: string): Promise<string> {
  await openCustomizeEntry(window, 'Specs')
  await window.getByRole('button', { name: 'New spec' }).first().click()
  const dialog = window.getByRole('dialog')
  await dialog.getByRole('textbox', { name: 'Spec name' }).fill(name)
  await dialog.getByRole('textbox', { name: 'Description' }).fill(description)
  await dialog.getByRole('button', { name: 'Create spec' }).click()
  await expect.poll(() => findSpecDir(roots, slug)).not.toBeNull()
  return findSpecDir(roots, slug)!
}

async function openSpecTasks(window: Page, slug: string) {
  await openCustomizeEntry(window, 'Specs')
  await window.locator('[data-list-role="specs"]').locator(`[data-spec-name="${slug}"]`).click()
  await expect(window.getByRole('tablist', { name: 'Spec documents' })).toBeVisible()
  await window.getByRole('tablist', { name: 'Spec documents' }).getByRole('tab', { name: /Tasks/ }).click()
  return window.getByTestId('spec-tasks')
}

function writeHook(projectRoot: string, id: string, hook: Record<string, unknown>): void {
  const dir = join(projectRoot, '.nexgile', 'hooks')
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, `${id}.json`), JSON.stringify({ version: 1, ...hook }, null, 2))
}

test('KR-87: Pre and Post Task Execution hooks run around each spec task', async ({ launch, profile }) => {
  const { window, pageErrors } = await launch()
  await completeOnboardingWithFakeLlm(window, llm)

  respond = (body) => {
    const user = lastUserText(body)
    const task = /Implement task (\d+) /.exec(user)?.[1]
    if (task) return { content: `Task ${task} is implemented and its tests pass.`, delayMs: 500 }
    if (user.includes('<hook_follow_up') && user.includes('trigger="postTaskExecution"')) return { content: 'Double-checked the task.' }
    return undefined
  }

  const specDir = await createSpecFromPanel(window, [profile.home, profile.configDir], 'Checkout', 'checkout', 'Pay for the cart')
  await expect(transcriptMessage(window, REPLY)).toHaveText(REPLY, { timeout: 90_000 })
  // <projectRoot>/.nexgile/specs/checkout
  const projectRoot = dirname(dirname(dirname(specDir)))
  const tasksPath = join(specDir, 'tasks.md')
  writeFileSync(tasksPath, [
    '# Implementation Plan',
    '',
    '- [ ] 1. Add the order model',
    '- [ ] 2. Build the payment API',
    '  - _Depends: 1_',
    '',
  ].join('\n'))

  // The form explains the task triggers and takes spec names as the matcher
  await openCustomizeEntry(window, 'Hooks')
  await window.getByRole('button', { name: 'New hook' }).first().click()
  const form = window.getByRole('dialog')
  await form.getByRole('combobox', { name: 'Event' }).click()
  await window.getByRole('option', { name: 'preTaskExecution', exact: true }).click()
  await expect(form.getByText('Runs before each spec task starts')).toBeVisible()
  await expect(form.getByText('Spec names, comma-separated')).toBeVisible()
  await form.getByRole('button', { name: 'Cancel' }).click()
  await expect(form).toBeHidden()

  writeHook(projectRoot, 'task-context', {
    name: 'Task context',
    trigger: 'preTaskExecution',
    matcher: ['checkout'],
    action: {
      type: 'shell',
      command: IS_WINDOWS
        ? 'echo spec=%NEXGILE_SPEC_NAME% task=%NEXGILE_TASK_ID% title=%NEXGILE_TASK_TITLE%'
        : 'echo "spec=$NEXGILE_SPEC_NAME task=$NEXGILE_TASK_ID title=$NEXGILE_TASK_TITLE"',
    },
  })
  writeHook(projectRoot, 'house-style', { name: 'House style', trigger: 'preTaskExecution', action: { type: 'agent', prompt: 'Follow the house style guide in STYLE.md.' } })
  writeHook(projectRoot, 'other-spec', { name: 'Billing only', trigger: 'preTaskExecution', matcher: ['billing-*'], action: { type: 'agent', prompt: 'Only for billing specs.' } })
  writeHook(projectRoot, 'task-log', {
    name: 'Task log',
    trigger: 'postTaskExecution',
    action: { type: 'shell', command: IS_WINDOWS ? 'echo %NEXGILE_TASK_ID%:%NEXGILE_TASK_STATUS%>> task-log.txt' : 'echo "$NEXGILE_TASK_ID:$NEXGILE_TASK_STATUS" >> task-log.txt' },
  })
  writeHook(projectRoot, 'verify-task', { name: 'Verify task', trigger: 'postTaskExecution', action: { type: 'agent', prompt: 'Double-check the task you just finished against its tests.' } })
  // Project hooks run once the user approved them (MSH-15)
  await approveProjectHooks(window, projectRoot)

  // Run all Tasks
  const panel = await openSpecTasks(window, 'checkout')
  await expect(panel.getByText('2 tasks to do, in 2 parallel waves')).toBeVisible()
  await panel.getByRole('button', { name: 'Run all Tasks' }).click()
  await expect.poll(() => readFileSync(tasksPath, 'utf-8'), { timeout: 90_000 }).toMatch(/- \[x\] 1\.[\s\S]*- \[x\] 2\./)

  // Pre Task: the command's output (with the task in its env) and the agent prompt are in the task's prompt
  const taskPrompt = (id: string) => chatRequests().map(r => lastUserText(r.body)).find(text => text.includes(`Implement task ${id} `))
  for (const [id, title] of [['1', 'Add the order model'], ['2', 'Build the payment API']] as const) {
    const prompt = taskPrompt(id)!
    expect(prompt).toContain(`<hook_output hook="Task context" trigger="preTaskExecution" spec="checkout" task="${id}">`)
    expect(prompt).toContain(`spec=checkout task=${id} title=${title}`)
    expect(prompt).toContain('Follow the house style guide in STYLE.md.')
    expect(prompt).not.toContain('Only for billing specs.')
  }

  // Post Task: the command ran after each task with its status, and the agent prompt went to the task's chat
  await expect.poll(() => existsSync(join(projectRoot, 'task-log.txt')) && readFileSync(join(projectRoot, 'task-log.txt'), 'utf-8').split(/\r?\n/).map(l => l.trim()).filter(Boolean).sort().join(' '), { timeout: 30_000 })
    .toBe('1:done 2:done')
  await expect.poll(() => chatRequests().filter(r => lastUserText(r.body).includes('<hook_follow_up hook="Verify task" trigger="postTaskExecution" spec="checkout"')).length, { timeout: 60_000 })
    .toBe(2)
  const followUp = chatRequests().find(r => lastUserText(r.body).includes('<hook_follow_up hook="Verify task" trigger="postTaskExecution" spec="checkout" task="1">'))!
  expect(lastUserText(followUp.body)).toContain('Double-check the task you just finished against its tests.')
  // …in the same chat that implemented the task
  expect(JSON.stringify(followUp.body.messages)).toContain('Task 1 is implemented and its tests pass.')

  // The runs are in the hook run history, with the spec task
  const workspacesDir = join(profile.configDir, 'workspaces')
  const historyText = () => readdirSync(workspacesDir)
    .map(slug => join(workspacesDir, slug, '.nexgile', 'hooks-history.jsonl'))
    .filter(existsSync)
    .map(path => readFileSync(path, 'utf-8'))
    .join('\n')
  await expect.poll(historyText, { timeout: 30_000 }).toContain('"hookId":"verify-task"')
  const history = historyText().split('\n').filter(Boolean).map(line => JSON.parse(line))
  expect(history.filter(r => r.hookId === 'task-context').map(r => r.taskId).sort()).toEqual(['1', '2'])
  expect(history.every(r => r.hookId === 'other-spec' ? false : true)).toBe(true)

  // A failing Pre Task command stops the task: no session, the task stays to do, and the page says why
  writeHook(projectRoot, 'clean-tree', {
    name: 'Clean tree',
    trigger: 'preTaskExecution',
    action: { type: 'shell', command: 'echo Commit your changes first 1>&2 && exit 3' },
  })
  await approveProjectHooks(window, projectRoot)
  writeFileSync(tasksPath, `${readFileSync(tasksPath, 'utf-8')}- [ ] 3. Add a receipt email\n`)
  const row = panel.locator('[data-task-id="3"]')
  await expect(row).toHaveAttribute('data-status', 'not_started', { timeout: 15_000 })
  await row.getByRole('button', { name: 'Run task 3 Add a receipt email' }).click()
  await expect(window.getByText('Task 3 Add a receipt email did not start')).toBeVisible({ timeout: 30_000 })
  await expect(window.getByText(/Stopped by the "Clean tree" hook \(Pre Task Execution, exit code 3\): Commit your changes first/)).toBeVisible()
  await expect(row).toHaveAttribute('data-status', 'not_started')
  expect(readFileSync(tasksPath, 'utf-8')).toContain('- [ ] 3. Add a receipt email')
  expect(taskPrompt('3')).toBeUndefined()

  // The hook's page lists the run, for that spec task
  await openCustomizeEntry(window, 'Hooks')
  await window.locator('[data-list-role="hooks"]').getByText('Clean tree').click()
  await expect(window.getByRole('heading', { name: 'Clean tree' })).toBeVisible()
  await expect(window.getByText('checkout · task 3')).toBeVisible()
  await expect(window.getByText('Exit code 3').first()).toBeVisible()

  expect(pageErrors).toEqual([])
})
