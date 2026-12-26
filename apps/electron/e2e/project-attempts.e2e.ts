/**
 * THR-17 (issue #158): trying several ways at one task.
 *
 * - "Try this three ways" shows the attempts card (each attempt's profile, effort and expected
 *   cost, and what the estimate is based on) before anything starts.
 * - Start starts one thread per attempt, each in a worktree of its own.
 * - Compare side by side shows each attempt's result and diff; Keep this one resolves the others.
 *
 * The fake model plays the coordinator (it calls start_attempts) and each attempt: it writes its own
 * line into app.txt with one shell command, then reports.
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ElectronApplication, Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { lastMessageRole, lastUserText, offeredToolName, startFakeLlmServer, type FakeLlmServer, type FakeTurn } from './support/fake-llm-server'
import { completeOnboardingWithFakeLlm } from './support/setup'
import { openProjectPanel } from './support/project-page'

let llm: FakeLlmServer

const git = (cwd: string, args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim()
const WORDS = ['Hello', 'Hi there', 'Good day']

function coordinator(body: any, startAttempts: string): FakeTurn | undefined {
  const role = lastMessageRole(body)
  if (role === 'tool') return { content: 'Three attempts are ready, each with its expected cost: tap Start on the card.' }
  if (role !== 'user') return { content: 'NO_REPLY' }
  const text = lastUserText(body)
  const at = text.lastIndexOf('<event source="person"')
  const event = at < 0 ? '' : text.slice(at)
  if (event.includes('Try this three ways')) {
    return {
      toolCalls: [{
        name: startAttempts,
        arguments: { title: 'Write a greeting', task: 'Write a greeting into app.txt.', attempts: [{ effort: 'low' }, { effort: 'medium' }, { effort: 'high' }] },
      }],
    }
  }
  return { content: 'NO_REPLY' }
}

function attempt(body: any, report: string, bash: string | undefined): FakeTurn | undefined {
  const brief = lastUserText(body)
  const match = /\(attempt (\d) of 3\)/.exec(JSON.stringify(body.messages ?? []))
  if (!match) return undefined
  const which = Number(match[1])
  const words = WORDS[which - 1]!
  const toolsSoFar = (body.messages ?? []).filter((m: any) => m.role === 'tool').length
  const role = lastMessageRole(body)
  if (role === 'user' && bash && brief.includes('Write a greeting')) {
    return { toolCalls: [{ name: bash, arguments: { command: `printf '${words}\\n' > app.txt` } }] }
  }
  if (role === 'tool' && toolsSoFar === 1) {
    return { toolCalls: [{ name: report, arguments: { outcome: 'finished', summary: `Wrote "${words}".`, did: `Changed app.txt to ${words}.` } }] }
  }
  return { content: 'Reported.' }
}

test.beforeEach(async () => {
  llm = await startFakeLlmServer({
    reply: 'ok',
    // A thread runs in Auto mode, whose reviewer checks each command: allow the ones the thread was asked to run
    autoModeReview: 'allow',
    respond: (body) => {
      const startAttempts = offeredToolName(body, /start_attempts$/)
      if (startAttempts) return coordinator(body, startAttempts)
      const report = offeredToolName(body, /report_to_project$/)
      if (report) return attempt(body, report, offeredToolName(body, /^bash$/i))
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

const reportUnder = (window: Page, title: string) =>
  window.locator('[data-chat-kind="thread-card"]').filter({ hasText: title }).locator('xpath=following-sibling::li[1]')

test('"Try this three ways" shows the attempts card first; side by side shows each diff and result; Keep this one (THR-17)', async ({ launch, profile }) => {
  test.setTimeout(240_000)
  const { app, window, pageErrors } = await launch()
  await completeOnboardingWithFakeLlm(window, llm)
  await window.evaluate(async () => {
    const api = (window as unknown as { electronAPI: any }).electronAPI
    await api.threads.setSettings({ exploreOnFirstOpen: false, maxAtOnce: 3 })
    const [workspace] = await api.getWorkspaces()
    await api.updateWorkspaceSetting(workspace.id, 'permissionMode', 'allow-all')
  })

  const folder = join(profile.home, 'code', 'site')
  mkdirSync(folder, { recursive: true })
  git(folder, ['init', '-q', '-b', 'main'])
  git(folder, ['config', 'user.email', 'dev@example.com'])
  git(folder, ['config', 'user.name', 'Dev'])
  writeFileSync(join(folder, 'app.txt'), 'original\n')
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

  const input = window.getByTestId('project-chat-input')
  await input.fill('Try this three ways: write a greeting into app.txt')
  await input.press('Enter')

  // The card shows what each attempt runs on and its expected cost, and nothing has started.
  const card = window.getByTestId('attempts-card')
  await expect(card).toBeVisible({ timeout: 30_000 })
  await expect(card).toContainText('Try several ways: Write a greeting')
  await expect(card.locator('[data-attempt-index]')).toHaveCount(3)
  await expect(card.locator('[data-attempt-index="3"]')).toContainText('Attempt 3')
  await expect(card.locator('[data-attempt-index="3"]')).toContainText('high effort')
  // The fake model has no price, so nothing is estimated and nothing says what an estimate rests on
  await expect(card.getByTestId('attempt-cost')).toHaveText(['cost not known', 'cost not known', 'cost not known'])
  await expect(card.getByTestId('attempts-basis')).toHaveText('')
  await expect(card.getByTestId('attempts-start')).toHaveText('Start 3 attempts')
  await expect(window.locator('[data-chat-kind="coordinator"]').last()).toContainText('Three attempts are ready')
  await expect(window.locator('[data-chat-kind="thread-card"]')).toHaveCount(0)
  await screenshot(window, 'thr17-1-attempts-card')

  // Start: one thread per attempt, each in a worktree of its own; the card lists them live.
  await card.getByTestId('attempts-start').click()
  await expect(window.locator('[data-chat-kind="thread-card"]')).toHaveCount(3)
  await expect(card.getByTestId('attempts-start')).toHaveCount(0)
  for (const n of [1, 2, 3]) {
    await expect(reportUnder(window, `Write a greeting (attempt ${n} of 3)`)).toHaveAttribute('data-outcome', 'finished', { timeout: 90_000 })
  }
  // The person's checkout is untouched: each attempt worked in its own worktree, uncommitted.
  expect(git(folder, ['status', '--porcelain'])).toBe('')
  expect(git(folder, ['branch', '--format=%(refname:short)']).split('\n').filter(b => b.startsWith('nexgile/thread-'))).toHaveLength(3)
  await expect(card.getByTestId('attempts-threads').locator('li')).toHaveCount(3)
  await screenshot(window, 'thr17-2-started')

  // Compare side by side: each attempt's result and its diff since it left main.
  await card.getByTestId('attempts-compare').click()
  const side = window.getByTestId('threads-side-by-side')
  await expect(side).toBeVisible()
  const columns = side.getByTestId('side-by-side-column')
  await expect(columns).toHaveCount(3)
  for (const [i, words] of WORDS.entries()) {
    const column = columns.nth(i)
    await expect(column).toContainText(`Write a greeting (attempt ${i + 1} of 3)`)
    await expect(column.getByTestId('side-by-side-result')).toHaveAttribute('data-outcome', 'finished')
    await expect(column.getByTestId('side-by-side-result')).toContainText(`Wrote "${words}".`)
    await expect(column.locator('[data-file="app.txt"]')).toContainText('+1')
    await expect(column.locator('[data-file="app.txt"]')).toContainText('−1')
    await column.getByText('Show the diff').click()
    await expect(column.getByTestId('side-by-side-diff')).toContainText(`+${words}`)
    await expect(column.getByTestId('side-by-side-diff')).toContainText('-original')
  }
  await screenshot(window, 'thr17-3-side-by-side')

  // From the Overview: an attempt's menu has Compare attempts side by side; the view takes away a
  // column, adds a thread back (up to four) and returns to the project.
  await side.getByTestId('side-by-side-back').click()
  await expect(side).toHaveCount(0)
  await openProjectPanel(window, 'threads')
  const firstRow = window.getByTestId('threads-panel').locator('li[data-thread-id]').filter({ hasText: 'Write a greeting (attempt 1 of 3)' })
  await firstRow.getByTestId('overview-row-menu').click()
  await window.getByTestId('overview-menu-compare-attempts').click()
  await expect(side).toBeVisible()
  await expect(columns).toHaveCount(3)
  await expect(side.getByTestId('side-by-side-back')).toHaveAttribute('aria-label', 'Back to the workstream')
  await columns.nth(2).getByTestId('side-by-side-remove').click()
  await expect(columns).toHaveCount(2)
  await side.getByTestId('side-by-side-add').click()
  await window.getByTestId('side-by-side-add-thread').filter({ hasText: 'Write a greeting (attempt 3 of 3)' }).click()
  await expect(columns).toHaveCount(3)
  await expect(columns.nth(2)).toContainText('Write a greeting (attempt 3 of 3)')
  await screenshot(window, 'thr17-3b-side-by-side-from-overview')

  // Keep this one: the second stays; the other two are resolved, their work saved.
  await columns.nth(1).getByTestId('side-by-side-keep').click()
  await expect(columns.nth(1).getByTestId('attempt-kept')).toBeVisible()
  await expect(columns.nth(0).locator('[data-thread-state]')).toHaveText('Resolved')
  await expect(columns.nth(2).locator('[data-thread-state]')).toHaveText('Resolved')
  await expect(side.getByTestId('side-by-side-keep')).toHaveCount(0)
  await screenshot(window, 'thr17-4-kept')

  // Back in the chat, the card and the line under the kept attempt say what happened.
  await side.getByTestId('side-by-side-back').click()
  await expect(window.locator('[data-chat-kind="attempt-kept"]')).toContainText('Kept “Write a greeting (attempt 2 of 3)”. The 2 other attempts were resolved and their work saved')
  await expect(card.getByTestId('attempt-kept')).toHaveCount(1)
  await screenshot(window, 'thr17-5-chat-after-keep')
  expect(pageErrors).toEqual([])
})
