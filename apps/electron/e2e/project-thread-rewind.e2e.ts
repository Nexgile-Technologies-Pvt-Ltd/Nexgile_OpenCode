/**
 * THR-12 (issue #153): Rewind to here.
 *
 * - A worktree thread commits on its task, then on the person's second message commits again and
 *   leaves a new file. **Rewind to here** on that message, Files and conversation: the worktree's
 *   files and branch are back to where they were when it arrived, the message and what followed
 *   leave the thread's steps, and the thread is idle ("Rewound").
 * - The button is not offered while the thread works.
 *
 * The fake model plays the coordinator (it starts one thread) and the thread: each turn runs one
 * shell command in its worktree, then reports.
 */
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ElectronApplication, Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { allMessagesText, lastMessageRole, lastUserText, offeredToolName, startFakeLlmServer, type FakeLlmServer, type FakeTurn } from './support/fake-llm-server'
import { completeOnboardingWithFakeLlm } from './support/setup'
import { closeProjectPanel, startThreadsWithoutAsking } from './support/project-page'

/** A file's text with Windows line ends as \n: git checks files out with CRLF where core.autocrlf is on (Git for Windows' default). */
const textOf = (path: string) => readFileSync(path, 'utf8').split('\r\n').join('\n')

let llm: FakeLlmServer

const git = (cwd: string, args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim()

const FIRST = "printf 'A\\nkeep\\n' > app.txt && git commit -qam 'Write A' && printf 'first note\\n' > notes.txt"
const SECOND = "sleep 4 && printf 'B\\nkeep\\n' > app.txt && git commit -qam 'Write B' && printf 'extra\\n' > extra.txt && printf 'second note\\n' > notes.txt"

function coordinator(body: any, startThread: string): FakeTurn | undefined {
  if (lastMessageRole(body) !== 'user') return { content: 'NO_REPLY' }
  const text = lastUserText(body)
  const at = text.lastIndexOf('<event source="person"')
  const event = at < 0 ? '' : text.slice(at)
  if (event.includes('Edit the app')) {
    return { toolCalls: [{ name: startThread, arguments: { title: 'Edit app', task: 'Write A into app.txt, commit it, and start notes.txt.' } }] }
  }
  return { content: 'NO_REPLY' }
}

function thread(body: any, report: string, bash: string | undefined): FakeTurn | undefined {
  if (!allMessagesText(body).includes('"Edit app"')) return undefined
  const messages = (body.messages ?? []) as any[]
  let lastUser = messages.length - 1
  while (lastUser >= 0 && messages[lastUser].role !== 'user') lastUser--
  const toolsThisTurn = messages.slice(lastUser + 1).filter((m: any) => m.role === 'tool').length
  const second = lastUserText(body).includes('Make it B')
  if (lastMessageRole(body) === 'user' && bash) return { toolCalls: [{ name: bash, arguments: { command: second ? SECOND : FIRST } }] }
  if (lastMessageRole(body) === 'tool' && toolsThisTurn === 1) {
    return { toolCalls: [{ name: report, arguments: { outcome: 'finished', summary: second ? 'Wrote B.' : 'Wrote A.', did: 'Changed app.txt.' } }] }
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

/** The project's one thread, read through the app's own API. */
const threadOf = (window: Page, projectSlug: string) => window.evaluate(async (slug) => {
  const api = (window as unknown as { electronAPI: any }).electronAPI
  const [workspace] = await api.getWorkspaces()
  const state = await api.threads.getProject(workspace.id, slug)
  return state.threads[0] as { running?: unknown; worktree?: string; stopped?: { reason: string }; rewound?: { mode: string } }
}, projectSlug)

test('Rewind to here takes a worktree thread\'s files and conversation back to before a message (THR-12)', async ({ launch, profile }) => {
  test.setTimeout(300_000)
  const { app, window, pageErrors } = await launch()
  await completeOnboardingWithFakeLlm(window, llm)
  await window.evaluate(async () => {
    const api = (window as unknown as { electronAPI: any }).electronAPI
    await api.threads.setSettings({ enabled: true, exploreOnFirstOpen: false, maxAtOnce: 3 })
    const [workspace] = await api.getWorkspaces()
    await api.updateWorkspaceSetting(workspace.id, 'permissionMode', 'allow-all')
  })

  const folder = join(profile.home, 'code', 'shop')
  mkdirSync(folder, { recursive: true })
  git(folder, ['init', '-q', '-b', 'main'])
  git(folder, ['config', 'user.email', 'dev@example.com'])
  git(folder, ['config', 'user.name', 'Dev'])
  writeFileSync(join(folder, 'app.txt'), 'original\nkeep\n')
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
  const projectSlug = await window.evaluate(async () => {
    const api = (window as unknown as { electronAPI: any }).electronAPI
    const [workspace] = await api.getWorkspaces()
    const projects = await api.getProjects(workspace.id)
    return projects[0].config.slug as string
  })

  const input = window.getByTestId('project-chat-input')
  await input.fill('Edit the app, please.')
  await input.press('Enter')
  await expect(reportUnder(window, 'Edit app')).toHaveAttribute('data-outcome', 'finished', { timeout: 60_000 })
  const worktree = (await threadOf(window, projectSlug)).worktree!
  expect(worktree).toBeTruthy()
  await expect.poll(() => git(worktree, ['log', '-1', '--format=%s'])).toBe('Write A')
  const afterA = git(worktree, ['rev-parse', 'HEAD'])

  // ── The person's second message: the thread commits B and leaves a new file ──
  await card(window, 'Edit app').getByText('Edit app', { exact: true }).first().click()
  const pane = window.getByTestId('thread-pane')
  await expect(pane).toBeVisible()
  // A started thread's pane is its chat: the person writes in its message box
  await pane.locator('[contenteditable="true"]').first().click()
  await window.keyboard.type('Make it B, please.')
  await pane.getByRole('button', { name: 'Send message' }).click()
  // Its steps (More actions > Steps) list the message
  await pane.getByTestId('thread-pane-more').click()
  await window.getByTestId('thread-pane-steps').click()
  const message = pane.locator('[data-step-kind]').filter({ hasText: 'Make it B, please.' })
  await expect(message).toBeVisible({ timeout: 30_000 })
  // While it works, no message offers Rewind to here.
  await expect(pane.locator('[data-thread-state]').first()).toHaveText('Working')
  await expect(pane.getByTestId('thread-step-rewind')).toHaveCount(0)
  await screenshot(window, 'thr12-0-working-no-rewind')

  await expect.poll(async () => !!(await threadOf(window, projectSlug)).running, { timeout: 60_000 }).toBe(false)
  await expect.poll(() => git(worktree, ['log', '-1', '--format=%s']), { timeout: 30_000 }).toBe('Write B')
  await expect.poll(() => existsSync(join(worktree, 'extra.txt'))).toBe(true)
  const afterB = git(worktree, ['rev-parse', 'HEAD'])

  // ── Rewind to here, on the second message only (never the task) ──
  await expect(pane.getByTestId('thread-step-rewind')).toHaveCount(1, { timeout: 30_000 })
  await expect(message.getByTestId('thread-step-rewind')).toBeVisible()
  await message.getByTestId('thread-step-rewind').click()
  const rewind = window.getByTestId('thread-rewind-dialog')
  await expect(rewind.getByTestId('thread-rewind-message')).toHaveText('Make it B, please.')
  await expect(rewind.locator('[data-rewind-mode="files"] input')).toBeChecked()
  await expect(rewind.locator('[data-rewind-mode="conversation"] input')).toBeEnabled()
  await screenshot(window, 'thr12-1-dialog')
  await rewind.getByTestId('thread-rewind-confirm').click()
  await expect(rewind).toHaveCount(0, { timeout: 30_000 })

  // Files and branch as when the message arrived: A committed, notes.txt uncommitted, no extra.txt.
  expect(git(worktree, ['rev-parse', 'HEAD'])).toBe(afterA)
  expect(textOf(join(worktree, 'app.txt'))).toBe('A\nkeep\n')
  expect(textOf(join(worktree, 'notes.txt'))).toBe('first note\n')
  expect(existsSync(join(worktree, 'extra.txt'))).toBe(false)

  // The conversation ends before it; the thread is idle, "Rewound".
  await expect(pane.locator('[data-step-kind]').filter({ hasText: 'Make it B, please.' })).toHaveCount(0, { timeout: 30_000 })
  await expect(pane.locator('[data-thread-state]').first()).toHaveText('Rewound')
  await expect(pane.getByTestId('thread-rewound')).toHaveAttribute('data-rewind-mode', 'files')
  const record = await threadOf(window, projectSlug)
  expect(record.stopped?.reason).toBe('rewound')
  expect(record.rewound?.mode).toBe('files')
  await screenshot(window, 'thr12-2-rewound-pane')

  // The project chat says so under its card.
  await closeProjectPanel(window)
  await expect(window.locator('[data-chat-kind="rewound"]')).toBeVisible({ timeout: 30_000 })
  await expect(card(window, 'Edit app').getByTestId('thread-rewound')).toBeVisible()
  // Its report from after the message left the card; the one before it stays.
  await expect(window.locator('[data-chat-kind="thread-report"]').filter({ hasText: 'Wrote B.' })).toHaveCount(0)
  await expect(window.locator('[data-chat-kind="thread-report"]').filter({ hasText: 'Wrote A.' })).toHaveCount(1)
  await screenshot(window, 'thr12-3-chat')

  // ── Undo rewind, in its pane until it runs again: files, branch, conversation and report back ──
  await card(window, 'Edit app').getByText('Edit app', { exact: true }).first().click()
  await expect(pane).toBeVisible()
  await expect(pane.getByTestId('thread-undo-rewind')).toBeVisible()
  await pane.getByTestId('thread-undo-rewind').click()
  await expect(pane.getByTestId('thread-rewound')).toHaveCount(0, { timeout: 30_000 })
  expect(git(worktree, ['rev-parse', 'HEAD'])).toBe(afterB)
  expect(existsSync(join(worktree, 'extra.txt'))).toBe(true)
  await pane.getByTestId('thread-pane-more').click()
  await window.getByTestId('thread-pane-steps').click()
  await expect(pane.locator('[data-step-kind]').filter({ hasText: 'Make it B, please.' })).toHaveCount(1, { timeout: 30_000 })
  expect((await threadOf(window, projectSlug)).rewound).toBeUndefined()
  await screenshot(window, 'thr12-4-undone-pane')
  await closeProjectPanel(window)
  await expect(window.locator('[data-chat-kind="rewind-undone"]')).toContainText('Undid the rewind of "Edit app": it is back as it was before.', { timeout: 30_000 })
  await expect(window.locator('[data-chat-kind="thread-report"]').filter({ hasText: 'Wrote B.' })).toHaveCount(1)
  expect(pageErrors).toEqual([])
})
