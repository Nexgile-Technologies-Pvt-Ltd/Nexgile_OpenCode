/**
 * THR-10 (issue #151): waits between threads and a thread's budget.
 *
 * - The person asks for an API, then a UI that uses it. The coordinator starts "Items API", then
 *   "Items UI" waiting for it. While the API works, the UI's card says "Waits for “Items API”";
 *   it starts when the API finishes, and its worktree starts from the API's branch (the API's
 *   commit is there).
 * - A thread started with a budget ($0.01, the model priced so one request costs $0.015) stops at
 *   it and shows "Approve: spend up to $0.01 more, past its budget of $0.01". Approve lets it
 *   go on; at its budget again, Deny stops it: Stopped at its budget.
 */
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ElectronApplication, Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { allMessagesText, lastMessageRole, lastUserText, messageText, offeredToolName, startFakeLlmServer, type FakeLlmServer, type FakeTurn } from './support/fake-llm-server'
import { completeOnboardingWithFakeLlm } from './support/setup'
import { openProjectPanel, startThreadsWithoutAsking } from './support/project-page'

let llm: FakeLlmServer

const git = (cwd: string, args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim()

/** The tool results since the person's last message, in the coordinator's request. */
function toolResultsSinceUser(body: any): string[] {
  const messages = (body.messages ?? []) as any[]
  const lastUser = messages.map(m => m.role).lastIndexOf('user')
  return messages.slice(lastUser + 1).filter(m => m.role === 'tool').map(m => messageText(m))
}

function coordinator(body: any, startThread: string): FakeTurn | undefined {
  const text = lastUserText(body)
  const at = text.lastIndexOf('<event source="person"')
  const event = at < 0 ? '' : text.slice(at)
  const results = toolResultsSinceUser(body)
  if (event.includes('items API, then')) {
    if (lastMessageRole(body) === 'user') {
      return { toolCalls: [{ name: startThread, arguments: { title: 'Items API', task: 'Add api.txt with the items API and commit it.' } }] }
    }
    if (results.length === 1) {
      const id = /"threadId":\s*"([^"]+)"/.exec(results[0]!)?.[1]
      return { toolCalls: [{ name: startThread, arguments: { title: 'Items UI', task: 'Build the items UI on the items API.', waits_for: id ? [id] : [] } }] }
    }
    return { content: 'NO_REPLY' }
  }
  if (event.includes('budget of $0.01')) {
    if (lastMessageRole(body) === 'user') {
      return { toolCalls: [{ name: startThread, arguments: { title: 'Budgeted refactor', task: 'Refactor app.txt.', budget: '$0.01' } }] }
    }
    return { content: 'NO_REPLY' }
  }
  return { content: 'NO_REPLY' }
}

function thread(body: any, report: string, bash: string | undefined): FakeTurn | undefined {
  const all = allMessagesText(body)
  const role = lastMessageRole(body)
  const tools = ((body.messages ?? []) as any[]).filter(m => m.role === 'tool').length
  if (all.includes('": "Items API", started by')) {
    if (role === 'user' && bash && tools === 0) {
      // Held until the test saw the UI thread wait (a fixed delay raced the card on a slow machine).
      return { holdUntil: apiWorks, toolCalls: [{ name: bash, arguments: { command: "printf 'GET /items\\n' > api.txt && git add api.txt && git commit -qm 'Add the items API'" } }] }
    }
    if (role === 'tool' && tools === 1) {
      return { toolCalls: [{ name: report, arguments: { outcome: 'finished', summary: 'The items API is in api.txt: GET /items.', did: 'Added api.txt and committed it.' } }] }
    }
    return { content: 'Reported.' }
  }
  if (all.includes('": "Items UI", started by')) {
    if (role === 'user' && bash && tools === 0) return { toolCalls: [{ name: bash, arguments: { command: 'cat api.txt' } }] }
    if (role === 'tool' && tools === 1) {
      return { toolCalls: [{ name: report, arguments: { outcome: 'finished', summary: 'The items UI calls GET /items from api.txt.', did: 'Read api.txt, which the API thread made.' } }] }
    }
    return { content: 'Reported.' }
  }
  if (all.includes('": "Budgeted refactor", started by')) {
    // It never reports: each turn ends at its budget.
    return { content: role === 'user' && lastUserText(body).includes('The person approved') ? 'Refactored half of it.' : 'Started the refactor.' }
  }
  return undefined
}

/** The API thread's first step waits until the test has seen the UI thread wait for it. */
let releaseApi: () => void = () => {}
let apiWorks: Promise<void> = Promise.resolve()

test.beforeEach(async () => {
  apiWorks = new Promise<void>(resolve => { releaseApi = resolve })
  llm = await startFakeLlmServer({
    reply: 'ok',
    respond: (body) => {
      const startThread = offeredToolName(body, /start_thread$/)
      if (startThread) return coordinator(body, startThread)
      const report = offeredToolName(body, /report_to_project$/)
      if (report) return thread(body, report, offeredToolName(body, /^bash$/i))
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

async function projectThreads(window: Page): Promise<any[]> {
  return window.evaluate(async () => {
    const api = (window as unknown as { electronAPI: any }).electronAPI
    const [workspace] = await api.getWorkspaces()
    return (await api.threads.getProject(workspace.id, 'shop')).threads
  })
}

test('a thread that waits starts from the branch it waited for; a thread at its budget asks to approve more (THR-10)', async ({ launch, profile }) => {
  test.setTimeout(240_000)
  const { app, window, pageErrors } = await launch()
  await completeOnboardingWithFakeLlm(window, llm)
  await window.evaluate(async () => {
    const api = (window as unknown as { electronAPI: any }).electronAPI
    await api.threads.setSettings({ exploreOnFirstOpen: false, maxAtOnce: 3 })
    const [workspace] = await api.getWorkspaces()
    await api.updateWorkspaceSetting(workspace.id, 'permissionMode', 'allow-all')
  })

  const folder = join(profile.home, 'code', 'shop')
  mkdirSync(folder, { recursive: true })
  git(folder, ['init', '-q', '-b', 'main'])
  git(folder, ['config', 'user.email', 'dev@example.com'])
  git(folder, ['config', 'user.name', 'Dev'])
  writeFileSync(join(folder, 'app.txt'), 'hi\n')
  git(folder, ['add', '.'])
  git(folder, ['commit', '-qm', 'init'])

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
  // Threads run as the workspace's Execute mode says, so their commits need no approval.
  await window.evaluate(async () => {
    const api = (window as unknown as { electronAPI: any }).electronAPI
    const [workspace] = await api.getWorkspaces()
    await api.threads.updateProjectSettings(workspace.id, 'shop', { approvals: { autoMode: false } })
  })

  // ── Waits ──
  const input = window.getByTestId('project-chat-input')
  await input.fill('Build the items API, then the items UI that uses it.')
  await input.press('Enter')
  await expect(window.locator('[data-chat-kind="thread-card"]')).toHaveCount(2, { timeout: 30_000 })
  // While the API works, the UI waits for it.
  const ui = card(window, 'Items UI')
  await expect(ui.getByTestId('thread-waits')).toHaveText('Waits for “Items API”')
  await expect(ui.locator('[data-thread-state]')).toHaveAttribute('data-thread-state', 'queued')
  await screenshot(window, 'thr10-1-waits-for')
  // Esc in its pane, as after closing a menu there, leaves it in the queue: only Stop takes it out.
  await ui.getByText('Items UI', { exact: true }).click()
  const pane = window.getByTestId('thread-pane')
  await pane.getByText('Task', { exact: true }).click()
  await pane.getByRole('button', { name: 'Expand' }).focus()
  await window.keyboard.press('Escape')
  await expect(pane.locator('[data-thread-state]')).toHaveAttribute('data-thread-state', 'queued')
  await pane.getByRole('button', { name: 'Close', exact: true }).click()
  await expect(ui.locator('[data-thread-state]')).toHaveAttribute('data-thread-state', 'queued')
  releaseApi()

  // The API finishes; the UI starts from its branch and finishes too.
  await expect(card(window, 'Items UI').locator('[data-thread-state]')).toHaveAttribute('data-thread-state', 'finished', { timeout: 60_000 })
  await expect(ui.getByTestId('thread-waits')).toHaveCount(0)
  const threads = await projectThreads(window)
  const api = threads.find(t => t.title === 'Items API')
  const uiThread = threads.find(t => t.title === 'Items UI')
  expect(uiThread.waitsFor).toEqual([api.id])
  expect(uiThread.startedFrom).toEqual([api.branch])
  expect(uiThread.branch).not.toBe(api.branch)
  // (git checks it out with CRLF where core.autocrlf is on, as Git for Windows sets it)
  expect(readFileSync(join(uiThread.worktree, 'api.txt'), 'utf8').split('\r\n').join('\n')).toBe('GET /items\n')
  expect(git(uiThread.worktree, ['log', '--format=%s'])).toContain('Add the items API')
  expect(window.locator('[data-chat-kind="thread-report"]').filter({ hasText: 'The items UI calls GET /items' })).toBeTruthy()
  await screenshot(window, 'thr10-2-started-from-branch')

  // ── Budget ──
  // The model is priced: each request (10 + 5 tokens) costs $0.015.
  await window.evaluate(async () => {
    const api = (window as unknown as { electronAPI: any }).electronAPI
    const [connection] = await api.listLlmConnections()
    const full = await api.getLlmConnection(connection.slug)
    const ids = (full.models?.length ? full.models : [full.defaultModel]).map((m: any) => (typeof m === 'string' ? m : m.id))
    full.models = ids.map((id: string) => ({ id, name: id, shortName: id, description: '', provider: 'pi', contextWindow: 128_000, pricing: { input: 1000, output: 1000 } }))
    const saved = await api.saveLlmConnection(full)
    if (!saved.success) throw new Error(saved.error)
  })
  await input.fill('Refactor app.txt, with a budget of $0.01.')
  await input.press('Enter')
  const budgeted = card(window, 'Budgeted refactor')
  await expect(budgeted).toHaveCount(1, { timeout: 30_000 })
  const ask = budgeted.getByTestId('thread-budget-ask')
  await expect(ask).toContainText('Approve: spend up to $0.01 more, past its budget of $0.01', { timeout: 60_000 })
  await expect(budgeted.locator('[data-thread-state]')).toHaveAttribute('data-thread-state', 'needs_you')
  await expect(budgeted.getByTestId('thread-budget')).toHaveText('$0.0150 of $0.01')
  await screenshot(window, 'thr10-3-budget-approval')

  // Approve: it goes on, and stops at its budget again ($0.02).
  await ask.getByRole('button', { name: 'Approve' }).click()
  await expect(ask).toContainText('past its budget of $0.02', { timeout: 60_000 })
  await expect(budgeted.getByTestId('thread-budget')).toHaveText('$0.03 of $0.02')

  // Deny: Stopped at its budget.
  await ask.getByRole('button', { name: 'Deny' }).click()
  await expect(budgeted.locator('[data-thread-state]')).toHaveAttribute('data-stop-reason', 'cost_limit')
  await expect(budgeted.locator('[data-thread-state]')).toHaveText('Stopped at its budget')
  await expect(budgeted.getByTestId('thread-budget-ask')).toHaveCount(0)
  await screenshot(window, 'thr10-4-stopped-at-budget')

  // The Overview row shows its spend too.
  await openProjectPanel(window, 'threads')
  const row = window.getByTestId('threads-panel').locator('li[data-thread-id]').filter({ hasText: 'Budgeted refactor' })
  await expect(row.getByTestId('thread-budget')).toHaveText('$0.03 of $0.02')
  expect(existsSync(join(api.worktree, 'api.txt'))).toBe(true)
  expect(pageErrors).toEqual([])
})
