/**
 * THR-05 (issue #146): a worktree per thread.
 *
 * - Two threads edit the same file without conflict in the person's checkout.
 * - Branch and path names match `nexgile/thread-<project8>/<slug>` and
 *   `~/.nexgile-opencode/worktrees/thread-<repo>-<thread8>`.
 * - A worktree with an unpushed commit is not removed when the thread is resolved; a clean one is,
 *   its changes saved, and Reopen brings it back.
 *
 * The fake model plays the coordinator (it starts two threads) and each thread: it runs one shell
 * command in its folder (A commits, B leaves an uncommitted change), then reports.
 */
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ElectronApplication, Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { lastMessageRole, lastUserText, offeredToolName, startFakeLlmServer, type FakeLlmServer, type FakeTurn } from './support/fake-llm-server'
import { completeOnboardingWithFakeLlm } from './support/setup'
import { openProjectPanel, openProjectSettings, startThreadsWithoutAsking } from './support/project-page'

/** A file's text with Windows line ends as \n: git checks files out with CRLF where core.autocrlf is on (Git for Windows' default). */
const textOf = (path: string) => readFileSync(path, 'utf8').split('\r\n').join('\n')

let llm: FakeLlmServer

const git = (cwd: string, args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim()

function coordinator(body: any, startThread: string): FakeTurn | undefined {
  if (lastMessageRole(body) !== 'user') return { content: 'NO_REPLY' }
  const text = lastUserText(body)
  const at = text.lastIndexOf('<event source="person"')
  const event = at < 0 ? '' : text.slice(at)
  if (event.includes('Two edits')) {
    return {
      toolCalls: [
        { name: startThread, arguments: { title: 'Edit A', task: 'Write A into app.txt and commit it.' } },
        { name: startThread, arguments: { title: 'Edit B', task: 'Write B into app.txt; do not commit.' } },
      ],
    }
  }
  return { content: 'NO_REPLY' }
}

function thread(body: any, report: string, bash: string | undefined): FakeTurn | undefined {
  const brief = lastUserText(body)
  const role = lastMessageRole(body)
  const which = brief.includes('"Edit A"') ? 'A' : brief.includes('"Edit B"') ? 'B' : null
  if (!which) return undefined
  const toolsSoFar = (body.messages ?? []).filter((m: any) => m.role === 'tool').length
  if (role === 'user' && bash) {
    const command = which === 'A'
      ? "printf 'A\\n' > app.txt && git commit -qam 'Write A'"
      : "printf 'B\\n' > app.txt"
    return { toolCalls: [{ name: bash, arguments: { command } }] }
  }
  if (role === 'tool' && toolsSoFar === 1) {
    return { toolCalls: [{ name: report, arguments: { outcome: 'finished', summary: `Wrote ${which}.`, did: `Changed app.txt to ${which}.` } }] }
  }
  return { content: 'Reported.' }
}

test.beforeEach(async () => {
  llm = await startFakeLlmServer({
    reply: 'ok',
    // A thread runs in Auto mode, whose reviewer checks each command: allow the ones the thread was asked to run
    autoModeReview: 'allow',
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
const row = (window: Page, title: string) => window.getByTestId('threads-panel').locator('li[data-thread-id]').filter({ hasText: title })

/** An item of a thread's row menu in the Threads panel (Resolve, Reopen…). */
async function rowMenu(window: Page, title: string, item: string): Promise<void> {
  await row(window, title).getByTestId('overview-row-menu').click()
  await window.getByRole('menuitem').and(window.getByTestId(item)).click()
}

test('two threads edit the same file in worktrees of their own; resolve keeps unpushed work and Reopen brings the rest back (THR-05)', async ({ launch, profile }) => {
  test.setTimeout(240_000)
  const { app, window, pageErrors } = await launch()
  await completeOnboardingWithFakeLlm(window, llm)
  await window.evaluate(async () => {
    const api = (window as unknown as { electronAPI: any }).electronAPI
    await api.threads.setSettings({ exploreOnFirstOpen: false, maxAtOnce: 3 })
    const [workspace] = await api.getWorkspaces()
    // Threads may run their commands without asking, as Execute does.
    await api.updateWorkspaceSetting(workspace.id, 'permissionMode', 'allow-all')
  })

  const folder = join(profile.home, 'code', 'shop')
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
  await startThreadsWithoutAsking(window)

  const input = window.getByTestId('project-chat-input')
  await input.fill('Two edits, please.')
  await input.press('Enter')
  await expect(window.locator('[data-chat-kind="thread-card"]')).toHaveCount(2)
  await expect(reportUnder(window, 'Edit A')).toHaveAttribute('data-outcome', 'finished', { timeout: 60_000 })
  await expect(reportUnder(window, 'Edit B')).toHaveAttribute('data-outcome', 'finished', { timeout: 60_000 })
  await screenshot(window, 'thr05-1-two-threads')

  // Each thread worked in a worktree of its own, on a branch of its own: the checkout is untouched.
  const worktreesDir = join(profile.configDir, 'worktrees')
  const made = readdirSync(worktreesDir).filter(name => name.startsWith('thread-'))
  expect(made).toHaveLength(2)
  for (const name of made) expect(name).toMatch(/^thread-shop-[0-9a-f]{8}$/)
  expect(textOf(join(folder, 'app.txt'))).toBe('original\n')
  expect(git(folder, ['status', '--porcelain'])).toBe('')
  expect(git(folder, ['rev-parse', '--abbrev-ref', 'HEAD'])).toBe('main')
  const branches = git(folder, ['branch', '--format=%(refname:short)']).split('\n').filter(b => b.startsWith('nexgile/thread-'))
  expect(branches.sort()).toEqual([expect.stringMatching(/^nexgile\/thread-[0-9a-f]{8}\/edit-a$/), expect.stringMatching(/^nexgile\/thread-[0-9a-f]{8}\/edit-b$/)])
  const branchA = branches.find(b => b.endsWith('/edit-a'))!
  expect(git(folder, ['show', `${branchA}:app.txt`])).toBe('A')
  // A's commit carries its thread's trailer.
  expect(git(folder, ['log', '-1', '--format=%B', branchA])).toMatch(/Nexgile-Thread: [0-9a-f]{8}\/[0-9a-f]{8}/)
  const worktreeOf = (branch: string) => {
    const list = git(folder, ['worktree', 'list', '--porcelain']).split('\n\n')
    const entry = list.find(e => e.includes(`branch refs/heads/${branch}`))!
    return entry.split('\n')[0]!.slice('worktree '.length)
  }
  const branchB = branches.find(b => b.endsWith('/edit-b'))!
  const worktreeB = worktreeOf(branchB)
  expect(textOf(join(worktreeB, 'app.txt'))).toBe('B\n')

  // The Threads panel names each thread's branch.
  await openProjectPanel(window, 'threads')
  await expect(row(window, 'Edit A').locator(`[data-thread-branch="${branchA}"]`)).toBeVisible()
  await expect(row(window, 'Edit B').locator(`[data-thread-branch="${branchB}"]`)).toBeVisible()
  await screenshot(window, 'thr05-2-threads-tab-branches')

  // Resolve both (a row's menu): A's unpushed commit keeps its worktree; B's worktree goes, its change saved.
  await rowMenu(window, 'Edit A', 'thread-resolve')
  // Resolved threads are folded under Resolved
  await window.locator('[data-overview-group="resolved"]').getByRole('button', { expanded: false }).click()
  await expect(row(window, 'Edit A').getByTestId('thread-worktree-kept')).toHaveText(`Worktree kept: ${branchA} has 1 commit no remote has. Push it, or open a pull request, and it can go`)
  await rowMenu(window, 'Edit B', 'thread-resolve')
  await expect(row(window, 'Edit B').getByTestId('thread-worktree-removed')).toBeVisible()
  expect(existsSync(worktreeOf(branchA))).toBe(true)
  expect(existsSync(worktreeB)).toBe(false)
  await screenshot(window, 'thr05-3-resolved-kept-and-removed')

  // Reopen brings B's worktree back with its uncommitted change.
  await rowMenu(window, 'Edit B', 'thread-reopen')
  await expect(row(window, 'Edit B').getByTestId('thread-worktree-removed')).toHaveCount(0)
  await expect.poll(() => existsSync(join(worktreeB, 'app.txt')) && textOf(join(worktreeB, 'app.txt'))).toBe('B\n')
  // (a row carries its state itself)
  await expect(row(window, 'Edit B')).toHaveAttribute('data-thread-state', 'finished')
  await screenshot(window, 'thr05-4-reopened')

  // Base branch (Project settings > Environment, its folders): new worktrees start from the branch chosen there.
  git(folder, ['branch', 'develop'])
  await openProjectSettings(window, 'environment')
  const baseBranch = window.getByTestId('project-settings-base-branch')
  await expect(baseBranch.getByRole('button', { name: 'Base branch' })).toContainText('Default branch (main)')
  await baseBranch.getByRole('button', { name: 'Base branch' }).click()
  await window.getByRole('button', { name: 'develop', exact: true }).click()
  await expect(window.getByTestId('project-settings-folder-kind')).toHaveText('Git repository · Threads start from develop')
  await expect(baseBranch.getByRole('button', { name: 'Base branch' })).toContainText('develop')
  await screenshot(window, 'thr05-5-base-branch')
  expect(pageErrors).toEqual([])
})
