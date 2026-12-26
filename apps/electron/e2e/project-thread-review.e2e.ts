/**
 * THR-11 (issue #152): Review changes, Apply to my folder and Move This Chat to a Thread.
 *
 * - Review changes lists a worktree thread's committed and uncommitted files with their lines,
 *   shows All changes or Last turn, and a comment on a line reaches the thread as a message.
 * - Apply to my folder is refused, naming the file, while the folder has its own edit of it, and
 *   then puts the thread's work into the folder as uncommitted changes.
 * - Move This Chat to a Thread takes a chat and its folder's uncommitted changes into a worktree
 *   of the project's; the folder is left clean.
 *
 * The fake model plays the coordinator (it starts one thread) and the thread: it runs one shell
 * command in its worktree (a commit, then a new file left uncommitted), then reports.
 */
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ElectronApplication, Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { lastMessageRole, lastUserText, offeredToolName, startFakeLlmServer, type FakeLlmServer, type FakeTurn } from './support/fake-llm-server'
import { completeOnboardingWithFakeLlm } from './support/setup'
import { newChat, sendMessage } from './support/custom-endpoint'
import { closeProjectPanel, startThreadsWithoutAsking } from './support/project-page'

/** A file's text with Windows line ends as \n: git checks files out with CRLF where core.autocrlf is on (Git for Windows' default). */
const textOf = (path: string) => readFileSync(path, 'utf8').split('\r\n').join('\n')

let llm: FakeLlmServer

const git = (cwd: string, args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim()
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'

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
  const brief = lastUserText(body)
  const role = lastMessageRole(body)
  if (!brief.includes('"Edit app"')) return undefined
  const toolsSoFar = (body.messages ?? []).filter((m: any) => m.role === 'tool').length
  if (role === 'user' && bash) {
    return { toolCalls: [{ name: bash, arguments: { command: "printf 'A\\nkeep\\n' > app.txt && git commit -qam 'Write A' && printf 'first note\\n' > notes.txt" } }] }
  }
  if (role === 'tool' && toolsSoFar === 1) {
    return { toolCalls: [{ name: report, arguments: { outcome: 'finished', summary: 'Wrote A.', did: 'Changed app.txt, started notes.txt.' } }] }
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
const reviewFile = (window: Page, path: string) => window.getByTestId('thread-review').locator(`[data-review-file="${path}"]`)

/** More actions > Apply to my folder. The page may reload the thread as its turn's last changes land, closing the menu: open it again. */
async function applyFromMenu(window: Page): Promise<void> {
  await expect(async () => {
    await window.getByTestId('thread-pane-more').click()
    await window.getByTestId('thread-pane-apply').click({ timeout: 2_000 })
  }).toPass({ timeout: 30_000 })
}

/** Whether the project's thread is working, read through the app's own API. */
const threadRunning = (window: Page, projectSlug: string) => window.evaluate(async (slug) => {
  const api = (window as unknown as { electronAPI: any }).electronAPI
  const [workspace] = await api.getWorkspaces()
  const state = await api.threads.getProject(workspace.id, slug)
  return state.threads.map((t: { running?: boolean }) => !!t.running)
}, projectSlug)

test('reviews a thread\'s changes, applies them to the folder, and moves a chat to a thread (THR-11)', async ({ launch, profile }) => {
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

  // ── Review changes ──
  await card(window, 'Edit app').getByText('Edit app', { exact: true }).first().click()
  await expect(window.getByTestId('thread-pane')).toBeVisible()
  await window.getByTestId('thread-pane-review').click()
  await expect(window.getByTestId('thread-review')).toBeVisible()
  await expect(reviewFile(window, 'app.txt')).toHaveAttribute('data-status', 'modified')
  await expect(reviewFile(window, 'notes.txt')).toHaveAttribute('data-status', 'added')
  await expect(window.getByTestId('review-note')).toHaveAttribute('data-show', 'all')
  // The committed line, numbered before and after.
  await expect(reviewFile(window, 'app.txt').locator('[data-line-kind="removed"][data-old="1"]')).toContainText('original')
  await expect(reviewFile(window, 'app.txt').locator('[data-line-kind="added"][data-new="1"]')).toContainText('A')
  await screenshot(window, 'thr11-1-review-all')

  // Last turn: the thread's one turn made both changes.
  await window.getByTestId('review-show-last-turn').click()
  await expect(window.getByTestId('review-note')).toHaveAttribute('data-show', 'last_turn')
  await expect(reviewFile(window, 'notes.txt')).toBeVisible()
  await window.getByTestId('review-show-all').click()
  await expect(window.getByTestId('review-note')).toHaveAttribute('data-show', 'all')

  // A comment on a line goes to the thread with the line quoted.
  const added = reviewFile(window, 'app.txt').locator('[data-line-kind="added"][data-new="1"]')
  await added.hover()
  await added.getByTestId('review-comment-line').click()
  await window.getByTestId('review-comment-box').getByRole('textbox').fill('Spell it out: "Alpha".')
  await screenshot(window, 'thr11-2-comment')
  await window.getByTestId('review-comment-send').click()
  await expect.poll(() => llm.requests.some(r => JSON.stringify(r.body).includes('app.txt:1\\n> A\\n\\nSpell it out')), { timeout: 30_000 }).toBe(true)
  await expect.poll(() => threadRunning(window, projectSlug), { timeout: 60_000 }).toEqual([false])

  // ── Apply to my folder ──
  writeFileSync(join(folder, 'app.txt'), 'my own edit\n')
  await applyFromMenu(window)
  await expect(window.getByTestId('thread-folder-refusal')).toContainText('app.txt')
  await screenshot(window, 'thr11-3-apply-refused')
  git(folder, ['checkout', '-q', '--', 'app.txt'])
  await applyFromMenu(window)
  await expect(window.getByTestId('thread-folder-refusal')).toHaveCount(0)
  await expect.poll(() => textOf(join(folder, 'app.txt'))).toBe('A\nkeep\n')
  expect(textOf(join(folder, 'notes.txt'))).toBe('first note\n')
  // Uncommitted, on the folder's own branch.
  expect(git(folder, ['rev-parse', '--abbrev-ref', 'HEAD'])).toBe('main')
  expect(git(folder, ['log', '-1', '--format=%s'])).toBe('init')
  await screenshot(window, 'thr11-4-applied')

  // ── Move This Chat to a Thread ──
  git(folder, ['checkout', '-q', '--', '.'])
  rmSync(join(folder, 'notes.txt'))
  writeFileSync(join(folder, 'todo.txt'), 'from the chat\n')
  await newChat(window)
  await sendMessage(window, 'hello')
  const sessionId = await window.evaluate(async () => {
    const api = (window as unknown as { electronAPI: any }).electronAPI
    const sessions = await api.getSessions()
    return sessions.find((s: { projectId?: string; hidden?: boolean }) => !s.projectId && !s.hidden)?.id as string
  })
  expect(sessionId).toBeTruthy()
  // A chat that is working cannot move: wait for its turn to end.
  await expect.poll(() => window.evaluate(async (id) => {
    const api = (window as unknown as { electronAPI: any }).electronAPI
    const sessions = await api.getSessions()
    return !!sessions.find((s: { id: string }) => s.id === id)?.isProcessing
  }, sessionId), { timeout: 30_000 }).toBe(false)
  await window.evaluate(async ([id, dir]) => {
    const api = (window as unknown as { electronAPI: any }).electronAPI
    await api.sessionCommand(id, { type: 'updateWorkingDirectory', dir })
  }, [sessionId, folder] as const)

  await window.keyboard.press(`${MOD}+Shift+P`)
  const palette = window.getByTestId('command-palette')
  await palette.getByRole('combobox').fill('>Move This Chat')
  await palette.getByRole('option', { name: /Move This Chat to a Thread/ }).click()
  const move = window.getByTestId('move-to-thread-dialog')
  await expect(move.getByTestId('move-to-thread-project')).toContainText('shop')
  await screenshot(window, 'thr11-5-move-dialog')
  await move.getByTestId('move-to-thread-confirm').click()
  await expect(move).toHaveCount(0)
  // The project opens on the new thread's pane, its chat carrying on there.
  const pane = window.getByTestId('thread-pane')
  await expect(pane).toContainText('hello', { timeout: 30_000 })
  // What the app tells it about its new place is not drawn as the person's words; the model gets it (below).
  await expect.poll(() => llm.requests.some(r => JSON.stringify(r.body).includes('You work in a worktree of your own from now on')), { timeout: 30_000 }).toBe(true)
  await expect(pane).not.toContainText('You work in a worktree of your own from now on')
  await screenshot(window, 'thr11-6-moved-pane')
  await closeProjectPanel(window)
  await expect(window.locator('[data-chat-kind="moved-to-thread"]')).toBeVisible({ timeout: 30_000 })
  await expect(window.locator('[data-chat-kind="thread-card"]')).toHaveCount(2)

  // The folder is clean; the change is in the new thread's worktree, uncommitted.
  expect(git(folder, ['status', '--porcelain'])).toBe('')
  expect(existsSync(join(folder, 'todo.txt'))).toBe(false)
  const worktrees = git(folder, ['worktree', 'list', '--porcelain']).split('\n\n').map(e => e.split('\n')[0]!.slice('worktree '.length))
  const moved = worktrees.find(w => existsSync(join(w, 'todo.txt')))
  expect(moved).toBeTruthy()
  expect(textOf(join(moved!, 'todo.txt'))).toBe('from the chat\n')
  // The moved chat was told where it works now.
  await expect.poll(() => llm.requests.some(r => JSON.stringify(r.body).includes('You work in a worktree of your own from now on')), { timeout: 30_000 }).toBe(true)
  await screenshot(window, 'thr11-7-moved-chat')
  expect(pageErrors).toEqual([])
})
