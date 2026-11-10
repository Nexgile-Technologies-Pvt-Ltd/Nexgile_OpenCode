/**
 * THR-22 (issue #163): approvals from threads.
 *
 * - A thread asking to run a command its settings do not allow waits under Needs you: its card
 *   in the project chat and its Overview row say "Approve: run …" with Approve, Allow for this
 *   thread and Deny. After Approve the command runs and the thread goes on to report.
 * - A command listed under Thread approvals (Project settings) runs without asking.
 *
 * The fake model plays the coordinator (it starts a thread per request) and each thread: it runs
 * one shell command in the project's folder, then reports.
 */
import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ElectronApplication, Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { lastMessageRole, lastUserText, messageText, offeredToolName, startFakeLlmServer, type FakeLlmServer, type FakeTurn } from './support/fake-llm-server'
import { completeOnboardingWithFakeLlm } from './support/setup'

let llm: FakeLlmServer

const THREADS: Record<string, { request: string; command: string }> = {
  'Run checks': { request: 'Check the app', command: "printf 'approved\\n' > approved.txt" },
  'Touch file': { request: 'Touch the file', command: 'touch listed.txt' },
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

test('a thread asking to run a non-allowed command waits under Needs you and goes on after Approve (THR-22)', async ({ launch, profile }) => {
  test.setTimeout(240_000)
  const { app, window, pageErrors } = await launch()
  await completeOnboardingWithFakeLlm(window, llm)
  await window.evaluate(async () => {
    const api = (window as unknown as { electronAPI: any }).electronAPI
    await api.threads.setSettings({ enabled: true, exploreOnFirstOpen: false, maxAtOnce: 3 })
    const [workspace] = await api.getWorkspaces()
    await api.updateWorkspaceSetting(workspace.id, 'permissionMode', 'ask')
  })

  const folder = join(profile.home, 'code', 'shop')
  mkdirSync(folder, { recursive: true })

  await window.getByRole('button', { name: 'Projects', exact: true }).first().click()
  await window.getByRole('button', { name: 'New project' }).first().click()
  const dialog = window.getByRole('dialog')
  await answerOpenDialog(app, [folder])
  await dialog.getByRole('button', { name: /^Use an existing folder/ }).click()
  await dialog.getByRole('button', { name: 'Create', exact: true }).click()
  await expect(window.getByTestId('project-chat')).toBeVisible()
  await window.getByTestId('threads-untrusted-folder').getByRole('button', { name: 'Trust folder' }).click()
  const projectSlug = await window.evaluate(async () => {
    const api = (window as unknown as { electronAPI: any }).electronAPI
    const [workspace] = await api.getWorkspaces()
    const projects = await api.getProjects(workspace.id)
    const slug = projects[0].config.slug as string
    // Threads ask as the person's own settings say (Ask), and list one command they may run.
    await api.threads.updateProjectSettings(workspace.id, slug, { approvals: { autoMode: false, commands: ['touch listed.txt'] } })
    return slug
  })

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
  await pane.getByRole('button', { name: 'Back to the project chat' }).click()

  await window.getByTestId('project-tabs').getByRole('button', { name: 'Overview', exact: true }).click()
  const filters = window.getByTestId('overview-filters')
  await expect(filters.locator('[data-filter="needs_you"]')).toHaveAttribute('data-count', '1')
  await filters.locator('[data-filter="needs_you"]').click()
  const row = window.locator('li[data-thread-id]').filter({ hasText: 'Run checks' })
  await expect(row).toHaveAttribute('data-thread-state', 'needs_you')
  const rowAsk = row.getByTestId('thread-ask')
  await expect(rowAsk.getByTestId('thread-ask-line')).toHaveText("Approve: run printf 'approved\\n' > approved.txt")
  await screenshot(window, 'thr22-1-needs-you-row')

  // ── Approve: the command runs and the thread goes on to report ──
  await rowAsk.getByRole('button', { name: 'Approve', exact: true }).click()
  await expect(filters.locator('[data-filter="needs_you"]')).toHaveAttribute('data-count', '0', { timeout: 60_000 })
  await filters.locator('[data-filter="all"]').click()
  await expect(window.locator('li[data-thread-id]').filter({ hasText: 'Run checks' })).toHaveAttribute('data-thread-state', 'finished', { timeout: 60_000 })
  await expect.poll(() => existsSync(join(folder, 'approved.txt'))).toBe(true)
  expect(readFileSync(join(folder, 'approved.txt'), 'utf8')).toBe('approved\n')
  await screenshot(window, 'thr22-2-approved-finished')

  await window.getByTestId('project-tabs').getByRole('button', { name: 'Chat', exact: true }).click()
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
