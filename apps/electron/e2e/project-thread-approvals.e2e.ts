/**
 * THR-22 (issue #163): approvals from threads.
 *
 * - A thread asking to run a command its settings do not allow waits under Needs you: its card
 *   in the project chat and its Overview row say "Approve: run …" with Approve, Allow for this
 *   thread and Deny. After Approve the command runs and the thread goes on to report.
 * - A command listed under Thread approvals (Project settings) runs without asking.
 * - A thread that puts a question to the person shows a question card (Suggested answers, Your
 *   answer, Send) under Needs you; the answer reaches the thread and it goes on.
 * - A sub-task the thread delegated with new_task (a Reviewer) that asks to run a command: the
 *   thread waits on it, so the ask is the thread's, under Needs you, saying the sub-task asked;
 *   Approve reaches the sub-task, which goes on, and the thread reports. Before, the thread stayed
 *   Working while the Reviewer waited on a prompt only its own hidden chat showed.
 *
 * The fake model plays the coordinator (it starts a thread per request) and each thread: it runs
 * one shell command in the project's folder, then reports.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ElectronApplication, Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { lastMessageRole, lastUserText, messageText, offeredToolName, startFakeLlmServer, type FakeLlmServer, type FakeTurn } from './support/fake-llm-server'
import { completeOnboardingWithFakeLlm } from './support/setup'
import { closeProjectPanel, openProjectPanel, startThreadsWithoutAsking } from './support/project-page'
import { isWritten } from './support/files'

let llm: FakeLlmServer

const THREADS: Record<string, { request: string; command: string }> = {
  'Run checks': { request: 'Check the app', command: "printf 'approved\\n' > approved.txt" },
  'Touch file': { request: 'Touch the file', command: 'touch listed.txt' },
  'Pick provider': { request: 'Set up payments', command: '' },
  'Review change': { request: 'Review the change', command: '' },
  'Review and tidy': { request: 'Review and tidy', command: '' },
}

/** The Reviewer sub-task "Review change" delegates: it writes its notes with one shell command, then hands back its verdict. */
const REVIEWER_COMMAND = "printf 'looks good\\n' > review-notes.txt"
/** In auto mode it removes a file the thread did not make: a permanent deletion, which always asks. */
const REVIEWER_DELETE = 'rm old-notes.txt'

function reviewerSubtask(body: any, bash: string | undefined, complete: string): FakeTurn | undefined {
  const all = ((body.messages ?? []) as any[]).map(m => messageText(m)).join('\n')
  if (!all.includes('Review the change in this folder')) return undefined
  const tools = ((body.messages ?? []) as any[]).filter(m => m.role === 'tool')
  const command = all.includes('remove old-notes.txt') ? REVIEWER_DELETE : REVIEWER_COMMAND
  if (lastMessageRole(body) === 'user' && bash && tools.length === 0) return { toolCalls: [{ name: bash, arguments: { command } }] }
  if (lastMessageRole(body) === 'tool' && tools.length === 1) return { toolCalls: [{ name: complete, arguments: { result: 'Verdict: approve. Notes in review-notes.txt.' } }] }
  return { content: 'Done.' }
}

/** "Review change": it delegates the review to a Reviewer sub-task, then reports its verdict. */
function delegatingThread(body: any, report: string, newTask: string): FakeTurn {
  const tools = ((body.messages ?? []) as any[]).filter(m => m.role === 'tool')
  const role = lastMessageRole(body)
  const tidy = ((body.messages ?? []) as any[]).map(m => messageText(m)).join('\n').includes('"Review and tidy"')
  const message = tidy ? 'Review the change in this folder, and remove old-notes.txt.' : 'Review the change in this folder and write your notes.'
  if (role === 'user' && tools.length === 0) return { toolCalls: [{ name: newTask, arguments: { mode: 'reviewer', message } }] }
  if (role === 'tool' && tools.length === 1) {
    const result = messageText(tools[0]).slice(0, 300)
    return { toolCalls: [{ name: report, arguments: { outcome: 'finished', summary: 'Reviewed by a Reviewer sub-task.', did: `Delegated the review. ${result}` } }] }
  }
  return { content: 'Reported.' }
}

/** The thread that asks the person which provider to use, then reports what they answered. */
function askingThread(body: any, report: string): FakeTurn {
  if (lastMessageRole(body) !== 'user') return { content: 'Reported.' }
  const answer = lastUserText(body)
  if (answer.includes('PayPal')) return { toolCalls: [{ name: report, arguments: { outcome: 'finished', summary: 'Using PayPal.', did: 'Set up PayPal.' } }] }
  return {
    toolCalls: [{
      name: report,
      arguments: {
        outcome: 'blocked', summary: 'Needs the payment provider.', did: 'Looked at checkout.', waits_on: 'Which provider to use',
        question: { text: 'Which payment provider should checkout use?', suggestions: ['Stripe', 'PayPal'] },
      },
    }],
  }
}

function coordinator(body: any, startThread: string): FakeTurn | undefined {
  if (lastMessageRole(body) !== 'user') return { content: 'NO_REPLY' }
  const text = lastUserText(body)
  const at = text.lastIndexOf('<event source="person"')
  const event = at < 0 ? '' : text.slice(at)
  for (const [title, { request }] of Object.entries(THREADS)) {
    if (event.includes(request)) return { toolCalls: [{ name: startThread, arguments: { title, task: `${request}.` } }] }
  }
  return { content: 'NO_REPLY' }
}

function thread(body: any, report: string, bash: string | undefined): FakeTurn | undefined {
  const brief = lastUserText(body)
  const all = ((body.messages ?? []) as any[]).map(m => messageText(m)).join('\n')
  if (all.includes('"Pick provider"')) return askingThread(body, report)
  const newTask = offeredToolName(body, /new_task$/)
  if ((all.includes('"Review change"') || all.includes('"Review and tidy"')) && newTask) return delegatingThread(body, report, newTask)
  const title = Object.keys(THREADS).find(t => brief.includes(`"${t}"`))
  if (!title) return undefined
  const role = lastMessageRole(body)
  const tools = ((body.messages ?? []) as any[]).filter(m => m.role === 'tool')
  if (role === 'user' && bash && tools.length === 0) return { toolCalls: [{ name: bash, arguments: { command: THREADS[title]!.command } }] }
  if (role === 'tool' && tools.length === 1) {
    const result = messageText(tools[0]).slice(0, 200)
    return { toolCalls: [{ name: report, arguments: { outcome: 'finished', summary: `${title} done.`, did: `Ran the command. Result: ${result || '(no output)'}` } }] }
  }
  return { content: 'Reported.' }
}

test.beforeEach(async () => {
  llm = await startFakeLlmServer({
    reply: 'ok',
    respond: (body) => {
      const startThread = offeredToolName(body, /start_thread$/)
      if (startThread) return coordinator(body, startThread)
      const report = offeredToolName(body, /report_to_project$/)
      if (report) return thread(body, report, offeredToolName(body, /^bash$/i))
      const complete = offeredToolName(body, /attempt_completion$/)
      if (complete) return reviewerSubtask(body, offeredToolName(body, /^bash$/i), complete)
      return undefined
    },
  })
})

test.afterEach(async () => {
  await llm.close()
})

const answerOpenDialog = (app: ElectronApplication, paths: string[]) =>
  app.evaluate(({ dialog }, filePaths) => {
    dialog.showOpenDialog = (async () => ({ canceled: false, filePaths })) as typeof dialog.showOpenDialog
  }, paths)

async function screenshot(window: Page, name: string): Promise<void> {
  const dir = process.env.E2E_SCREENSHOT_DIR
  if (dir) await window.screenshot({ path: join(dir, `${name}.png`) })
}

const card = (window: Page, title: string) => window.locator('[data-chat-kind="thread-card"]').filter({ hasText: title })
const reportUnder = (window: Page, title: string) => card(window, title).locator('xpath=following-sibling::li[1]')

async function openProject(app: ElectronApplication, window: Page, home: string, options: { autoMode?: boolean } = {}): Promise<{ folder: string; projectSlug: string }> {
  await completeOnboardingWithFakeLlm(window, llm)
  await window.evaluate(async () => {
    const api = (window as unknown as { electronAPI: any }).electronAPI
    await api.threads.setSettings({ enabled: true, exploreOnFirstOpen: false, maxAtOnce: 3 })
    const [workspace] = await api.getWorkspaces()
    await api.updateWorkspaceSetting(workspace.id, 'permissionMode', 'ask')
  })

  const folder = join(home, 'code', 'shop')
  mkdirSync(folder, { recursive: true })

  await window.getByRole('button', { name: 'Workstreams', exact: true }).first().click()
  await window.getByRole('button', { name: 'New workstream' }).first().click()
  const dialog = window.getByRole('dialog')
  await answerOpenDialog(app, [folder])
  await dialog.getByRole('button', { name: /^Use an existing folder/ }).click()
  await dialog.getByRole('button', { name: 'Choose folder…' }).click()
  await dialog.getByRole('button', { name: 'Create', exact: true }).click()
  await expect(window.getByTestId('project-chat')).toBeVisible()
  await window.getByTestId('threads-untrusted-folder').getByRole('button', { name: 'Trust folder' }).click()
  await startThreadsWithoutAsking(window)
  const projectSlug = await window.evaluate(async (autoMode) => {
    const api = (window as unknown as { electronAPI: any }).electronAPI
    const [workspace] = await api.getWorkspaces()
    const projects = await api.getProjects(workspace.id)
    const slug = projects[0].config.slug as string
    // Threads ask as the person's own settings say (Ask) unless a test turns auto mode on, and list one command they may run.
    await api.threads.updateProjectSettings(workspace.id, slug, { approvals: { autoMode, commands: ['touch listed.txt'] } })
    return slug
  }, options.autoMode ?? false)

  return { folder, projectSlug }
}

test('a thread asking to run a non-allowed command waits under Needs you and goes on after Approve (THR-22)', async ({ launch, profile }) => {
  test.setTimeout(240_000)
  const { app, window, pageErrors } = await launch()
  const { folder, projectSlug } = await openProject(app, window, profile.home)

  // ── A command nothing allows: Needs you, on its card and its Overview row ──
  const input = window.getByTestId('project-chat-input')
  await input.fill('Check the app, please.')
  await input.press('Enter')
  const cardAsk = card(window, 'Run checks').getByTestId('thread-ask')
  await expect(cardAsk).toBeVisible({ timeout: 60_000 })
  await expect(cardAsk.getByTestId('thread-ask-line')).toHaveText("Approve: run printf 'approved\\n' > approved.txt")
  await expect(cardAsk.getByRole('button', { name: 'Allow for this thread' })).toBeVisible()
  await expect(cardAsk.getByRole('button', { name: 'Deny' })).toBeVisible()
  expect(existsSync(join(folder, 'approved.txt'))).toBe(false)

  // The thread pane lists it too, with the same buttons.
  await card(window, 'Run checks').getByTestId('thread-card-open').click()
  const pane = window.getByTestId('thread-pane')
  await expect(pane.locator('[data-thread-state]').first()).toHaveText('Needs you')
  await expect(pane.getByTestId('thread-ask').getByTestId('thread-ask-line')).toHaveText("Approve: run printf 'approved\\n' > approved.txt")
  await screenshot(window, 'thr22-0-pane')
  await closeProjectPanel(window)

  // The Threads panel: the thread waits on you, with its ask and the buttons to answer it.
  await openProjectPanel(window, 'threads')
  const waiting = window.locator('[data-overview-group="waiting"]').locator('li[data-thread-id]')
  await expect(waiting).toHaveCount(1)
  const row = waiting.filter({ hasText: 'Run checks' })
  await expect(row).toHaveAttribute('data-thread-state', 'needs_you')
  const rowAsk = row.getByTestId('thread-ask')
  await expect(rowAsk.getByTestId('thread-ask-line')).toHaveText("Approve: run printf 'approved\\n' > approved.txt")
  await screenshot(window, 'thr22-1-needs-you-row')

  // ── Approve: the command runs and the thread goes on to report ──
  await rowAsk.getByRole('button', { name: 'Approve', exact: true }).click()
  await expect(waiting).toHaveCount(0, { timeout: 60_000 })
  await expect(window.getByTestId('threads-panel').locator('li[data-thread-id]').filter({ hasText: 'Run checks' })).toHaveAttribute('data-thread-state', 'finished', { timeout: 60_000 })
  await expect.poll(() => isWritten(join(folder, 'approved.txt'))).toBe(true)
  expect(readFileSync(join(folder, 'approved.txt'), 'utf8')).toBe('approved\n')
  await screenshot(window, 'thr22-2-approved-finished')

  await closeProjectPanel(window)
  await expect(reportUnder(window, 'Run checks')).toHaveAttribute('data-outcome', 'finished')
  await expect(card(window, 'Run checks').getByTestId('thread-ask')).toHaveCount(0)

  // ── A command listed under Thread approvals runs without asking ──
  await input.fill('Touch the file, please.')
  await input.press('Enter')
  await expect(reportUnder(window, 'Touch file')).toHaveAttribute('data-outcome', 'finished', { timeout: 60_000 })
  expect(existsSync(join(folder, 'listed.txt'))).toBe(true)
  await expect(card(window, 'Touch file').getByTestId('thread-ask')).toHaveCount(0)
  const touched = await window.evaluate(async (slug) => {
    const api = (window as unknown as { electronAPI: any }).electronAPI
    const [workspace] = await api.getWorkspaces()
    const state = await api.threads.getProject(workspace.id, slug)
    return state.threads.find((t: { title: string }) => t.title === 'Touch file')
  }, projectSlug)
  expect(touched.asks).toBeUndefined()
  await screenshot(window, 'thr22-3-listed-command')
  expect(pageErrors).toEqual([])
})

test('a thread that asks the person a question shows Suggested answers, Your answer and Send, and goes on with the answer (THR-22)', async ({ launch, profile }) => {
  test.setTimeout(240_000)
  const { app, window, pageErrors } = await launch()
  await openProject(app, window, profile.home)

  const input = window.getByTestId('project-chat-input')
  await input.fill('Set up payments, please.')
  await input.press('Enter')
  const cardQuestion = card(window, 'Pick provider').getByTestId('thread-question')
  await expect(cardQuestion).toBeVisible({ timeout: 60_000 })
  await expect(cardQuestion.getByTestId('thread-question-text')).toHaveText('Which payment provider should checkout use?')
  await expect(cardQuestion.getByText('Suggested answers')).toBeVisible()
  await expect(cardQuestion.getByTestId('thread-question-suggestion')).toHaveText(['Stripe', 'PayPal'])
  await expect(cardQuestion.getByText('Your answer')).toBeVisible()
  await expect(cardQuestion.getByRole('button', { name: 'Send' })).toBeDisabled()

  // Under Waiting on you in the Threads panel, with the same card.
  await openProjectPanel(window, 'threads')
  const waiting = window.locator('[data-overview-group="waiting"]').locator('li[data-thread-id]')
  await expect(waiting).toHaveCount(1)
  const row = waiting.filter({ hasText: 'Pick provider' })
  await expect(row).toHaveAttribute('data-thread-state', 'needs_you')
  await expect(row.getByTestId('thread-question-text')).toHaveText('Which payment provider should checkout use?')
  await screenshot(window, 'thr22-4-question-row')

  // In its pane: pick a suggested answer and Send; the thread goes on with it.
  await closeProjectPanel(window)
  await card(window, 'Pick provider').getByTestId('thread-card-open').click()
  const pane = window.getByTestId('thread-pane')
  const paneQuestion = pane.getByTestId('thread-question')
  await expect(paneQuestion).toBeVisible()
  await paneQuestion.getByRole('button', { name: 'PayPal' }).click()
  await expect(paneQuestion.getByTestId('thread-question-answer')).toHaveValue('PayPal')
  await screenshot(window, 'thr22-5-question-pane')
  await paneQuestion.getByRole('button', { name: 'Send' }).click()
  await expect(pane.locator('[data-thread-state]').first()).toHaveText('Finished', { timeout: 60_000 })
  await expect(pane.getByTestId('thread-question')).toHaveCount(0)
  const answered = await window.evaluate(async () => {
    const api = (window as unknown as { electronAPI: any }).electronAPI
    const [workspace] = await api.getWorkspaces()
    const [project] = await api.getProjects(workspace.id)
    const state = await api.threads.getProject(workspace.id, project.config.slug)
    return state.threads.find((t: { title: string }) => t.title === 'Pick provider').lastReport.report.summary
  })
  expect(answered).toBe('Using PayPal.')
  expect(pageErrors).toEqual([])
})

test("a sub-task's ask shows on its thread under Needs you, and Approve reaches the sub-task (THR-22)", async ({ launch, profile }) => {
  test.setTimeout(240_000)
  const { app, window, pageErrors } = await launch()
  const { folder } = await openProject(app, window, profile.home)

  const input = window.getByTestId('project-chat-input')
  await input.fill('Review the change, please.')
  await input.press('Enter')
  const cardAsks = card(window, 'Review change').getByTestId('thread-ask')

  // In Ask, the delegation itself is the thread's own ask
  await expect(cardAsks.first().getByTestId('thread-ask-line')).toContainText('Approve:', { timeout: 60_000 })
  await expect(cardAsks.first().getByTestId('thread-ask-subtask')).toHaveCount(0)
  await cardAsks.first().getByRole('button', { name: 'Approve', exact: true }).click()

  // The Reviewer asks to run its command: the thread waits on it, so it is the thread's ask
  const subtaskAsk = cardAsks.filter({ has: window.getByTestId('thread-ask-subtask') })
  await expect(subtaskAsk).toHaveCount(1, { timeout: 60_000 })
  await expect(subtaskAsk.getByTestId('thread-ask-line')).toHaveText(`Approve: run ${REVIEWER_COMMAND}`)
  await expect(subtaskAsk.getByTestId('thread-ask-subtask')).toHaveText('Asked by its Reviewer sub-task, which the thread waits for')
  expect(existsSync(join(folder, 'review-notes.txt'))).toBe(false)

  await card(window, 'Review change').getByTestId('thread-card-open').click()
  const pane = window.getByTestId('thread-pane')
  await expect(pane.locator('[data-thread-state]').first()).toHaveText('Needs you')
  await expect(pane.getByTestId('thread-ask-subtask')).toHaveText('Asked by its Reviewer sub-task, which the thread waits for')
  await screenshot(window, 'thr22-6-subtask-ask-pane')

  // The Threads panel lists it under Waiting on you
  await closeProjectPanel(window)
  await openProjectPanel(window, 'threads')
  const row = window.locator('[data-overview-group="waiting"]').locator('li[data-thread-id]').filter({ hasText: 'Review change' })
  await expect(row).toHaveAttribute('data-thread-state', 'needs_you')
  await screenshot(window, 'thr22-7-subtask-ask-row')

  // Approve: the sub-task runs its command, hands back its verdict, and the thread reports
  await row.getByTestId('thread-ask').getByRole('button', { name: 'Approve', exact: true }).click()
  await expect(window.getByTestId('threads-panel').locator('li[data-thread-id]').filter({ hasText: 'Review change' })).toHaveAttribute('data-thread-state', 'finished', { timeout: 60_000 })
  await expect.poll(() => existsSync(join(folder, 'review-notes.txt'))).toBe(true)
  await closeProjectPanel(window)
  await expect(reportUnder(window, 'Review change')).toHaveAttribute('data-outcome', 'finished')
  await expect(card(window, 'Review change').getByTestId('thread-ask')).toHaveCount(0)
  expect(pageErrors).toEqual([])
})

test("in auto mode, a sub-task's ask the screen leaves with the person shows on its thread, and Approve reaches it (THR-22)", async ({ launch, profile }) => {
  test.setTimeout(240_000)
  const { app, window, pageErrors } = await launch()
  const { folder } = await openProject(app, window, profile.home, { autoMode: true })
  writeFileSync(join(folder, 'old-notes.txt'), 'old\n')

  const input = window.getByTestId('project-chat-input')
  await input.fill('Review and tidy, please.')
  await input.press('Enter')
  // A thread in auto mode delegates at once; its Reviewer's deletion asks the person
  const ask = card(window, 'Review and tidy').getByTestId('thread-ask')
  await expect(ask).toHaveCount(1, { timeout: 60_000 })
  // Why it asks stands between the question and the command
  await expect(ask.getByTestId('thread-ask-line')).toContainText('Approve: run')
  await expect(ask.getByTestId('thread-ask-reason')).toContainText('Permanently deletes')
  await expect(ask.getByTestId('thread-ask-line').locator('pre').first()).toHaveText(REVIEWER_DELETE)
  await expect(ask.getByTestId('thread-ask-subtask')).toHaveText('Asked by its Reviewer sub-task, which the thread waits for')
  await expect(card(window, 'Review and tidy').locator('[data-thread-state]').first()).toHaveText('Needs you')
  expect(existsSync(join(folder, 'old-notes.txt'))).toBe(true)
  await screenshot(window, 'thr22-8-subtask-ask-auto-mode')

  await ask.getByRole('button', { name: 'Approve', exact: true }).click()
  await expect(reportUnder(window, 'Review and tidy')).toHaveAttribute('data-outcome', 'finished', { timeout: 60_000 })
  expect(existsSync(join(folder, 'old-notes.txt'))).toBe(false)
  await expect(card(window, 'Review and tidy').getByTestId('thread-ask')).toHaveCount(0)
  expect(pageErrors).toEqual([])
})
