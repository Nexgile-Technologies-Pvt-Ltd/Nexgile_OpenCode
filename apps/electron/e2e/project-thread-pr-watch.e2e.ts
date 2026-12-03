/**
 * THR-16 (issue #157): PR watching, merging and the Pull requests tab.
 *
 * - A thread opens a PR whose check fails: the PR watcher reads it and the thread is told, in a
 *   message that starts "GitHub:" and says it is GitHub's data, not the person's words. Its pane
 *   shows that step as GitHub's.
 * - Merge when ready, turned on from the PR card, does not merge while a check fails; once checks
 *   pass and the review is in, it merges with the method GitHub's Merge button offers, at the head
 *   it read, and the merged PR resolves the thread.
 * - The Overview gets a Pull requests tab, and rows show the PR's badge.
 *
 * GitHub is played by a fake `gh` on the app's PATH, which keeps its pull requests in a JSON file
 * the test edits.
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { delimiter, join } from 'node:path'
import type { ElectronApplication, Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { allMessagesText, lastMessageRole, lastUserText, offeredToolName, startFakeLlmServer, type FakeLlmServer, type FakeTurn } from './support/fake-llm-server'
import { completeOnboardingWithFakeLlm } from './support/setup'
import { closeProjectPanel, openProjectPanel, startThreadsWithoutAsking } from './support/project-page'
import { installFakeCommand } from './support/fake-command'

let llm: FakeLlmServer

const REMOTE = 'https://github.com/acme/shop.git'
const git = (cwd: string, args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim()

/** A fake GitHub CLI: pull requests in `$FAKE_GH_STATE`, merges recorded in it too. */
const FAKE_GH = String.raw`
const fs = require('node:fs')
const file = process.env.FAKE_GH_STATE
const read = () => (fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : { prs: [], merges: [] })
const write = (state) => fs.writeFileSync(file, JSON.stringify(state, null, 2))
const args = process.argv.slice(2)
const at = (flag) => args[args.indexOf(flag) + 1]
const url = (pr) => 'https://github.com/acme/shop/pull/' + pr.number
const out = (value) => { process.stdout.write(typeof value === 'string' ? value : JSON.stringify(value)); process.exit(0) }
if (args[0] === 'auth') process.exit(0)
const state = read()
if (args[0] === 'pr' && args[1] === 'list') out(state.prs.filter((pr) => pr.headRefName === at('--head')).map((pr) => ({ ...pr, url: url(pr) })))
if (args[0] === 'pr' && args[1] === 'create') {
  const body = fs.readFileSync(0, 'utf8')
  const pr = { number: state.prs.length + 1, headRefName: at('--head'), baseRefName: at('--base') || 'main', title: at('--title'), body, state: 'OPEN', isDraft: false, mergeable: 'MERGEABLE', mergeStateStatus: 'BLOCKED', reviewDecision: 'REVIEW_REQUIRED', headRefOid: 'a'.repeat(40), baseRefOid: 'b'.repeat(40), comments: [], reviews: [],
    statusCheckRollup: [{ __typename: 'CheckRun', name: 'test', workflowName: 'CI', status: 'COMPLETED', conclusion: 'FAILURE', detailsUrl: 'https://github.com/acme/shop/actions/runs/42' }] }
  state.prs.push(pr)
  write(state)
  out(url(pr) + '\n')
}
if (args[0] === 'pr' && args[1] === 'view') {
  const pr = state.prs.find((p) => p.number === Number(args[2]))
  if (!pr) { process.stderr.write('no such pull request'); process.exit(1) }
  out({ ...pr, url: url(pr) })
}
if (args[0] === 'api' && args.includes('user')) out('me\n')
if (args[0] === 'api') out('[[]]')
if (args[0] === 'repo' && args[1] === 'view') out({ viewerDefaultMergeMethod: 'SQUASH', mergeCommitAllowed: true, squashMergeAllowed: true, rebaseMergeAllowed: false })
if (args[0] === 'pr' && args[1] === 'merge') {
  const pr = state.prs.find((p) => p.number === Number(args[2]))
  state.merges.push(args.slice(2))
  pr.state = 'MERGED'
  write(state)
  out('')
}
process.stderr.write('fake gh: unknown command ' + args.join(' ') + '\n')
process.exit(1)
`

function coordinator(body: any, startThread: string): FakeTurn | undefined {
  if (lastMessageRole(body) !== 'user') return { content: 'NO_REPLY' }
  const text = lastUserText(body)
  const at = text.lastIndexOf('<event source="person"')
  const event = at < 0 ? '' : text.slice(at)
  if (event.includes('open a PR')) {
    return { toolCalls: [{ name: startThread, arguments: { title: 'Fix greeting', task: 'Change the greeting in app.txt to "hello" and open a pull request.' } }] }
  }
  return { content: 'NO_REPLY' }
}

/** The messages starting "GitHub:" the thread received. */
let githubMessages: string[] = []

function thread(body: any, report: string, bash: string | undefined): FakeTurn | undefined {
  const brief = lastUserText(body)
  const role = lastMessageRole(body)
  const messages = (body.messages ?? []) as any[]
  if (!allMessagesText(body).includes('"Fix greeting"')) return undefined
  // The model sees the app's context before the message, so look for it rather than at the start.
  const github = brief.indexOf('GitHub: ')
  if (role === 'user' && github >= 0) {
    githubMessages.push(brief.slice(github))
    return { content: 'The failing test is fixed and pushed.' }
  }
  const toolsSoFar = messages.filter(m => m.role === 'tool').length
  if (role === 'user' && bash) {
    const command = [
      "printf 'hello\\n' > app.txt",
      "git commit -qam 'Say hello'",
      'git push -q -u origin HEAD',
      'printf "Says hello now.\\n\\nWritten by Nexgile OpenCode.\\n" | gh pr create --base main --head "$(git branch --show-current)" --title "Say hello" --body-file -',
    ].join(' && ')
    return { toolCalls: [{ name: bash, arguments: { command } }] }
  }
  if (role === 'tool' && toolsSoFar === 1) {
    return { toolCalls: [{ name: report, arguments: { outcome: 'finished', summary: 'The greeting says hello; pull request #1 is open.', did: 'Changed app.txt, pushed the branch and opened #1.' } }] }
  }
  return { content: 'Reported.' }
}

test.beforeEach(async () => {
  githubMessages = []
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

const prCard = (window: Page) => window.locator('[data-chat-kind="pr-card"]')
const reports = (window: Page) => window.locator('[data-chat-kind="thread-report"]')
const watchLines = (window: Page) => window.locator('[data-chat-kind="pr-watch"]')

test('a failing check reaches the thread as GitHub\'s data; Merge when ready merges once it is ready; the Pull requests tab lists the PR (THR-16)', async ({ launch, profile }) => {
  test.setTimeout(300_000)

  const bin = join(profile.home, 'fake-bin')
  mkdirSync(bin, { recursive: true })
  const stateFile = join(profile.home, 'fake-gh-state.json')
  installFakeCommand(bin, 'gh', FAKE_GH)
  const ghState = () => JSON.parse(readFileSync(stateFile, 'utf8')) as { prs: any[]; merges: string[][] }
  const setPr = (change: (pr: any) => void) => {
    const all = ghState()
    change(all.prs[0])
    writeFileSync(stateFile, JSON.stringify(all, null, 2))
  }

  const { app, window, pageErrors } = await launch({
    env: { PATH: `${bin}${delimiter}${process.env.PATH ?? ''}`, FAKE_GH_STATE: stateFile },
  })
  await completeOnboardingWithFakeLlm(window, llm)
  await window.evaluate(async () => {
    const api = (window as unknown as { electronAPI: any }).electronAPI
    await api.threads.setSettings({ exploreOnFirstOpen: false, maxAtOnce: 3, prPollMinutes: 1 })
    const [workspace] = await api.getWorkspaces()
    await api.updateWorkspaceSetting(workspace.id, 'permissionMode', 'allow-all')
  })

  const bare = join(profile.home, 'acme-shop.git')
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', bare])
  const folder = join(profile.home, 'code', 'shop')
  mkdirSync(folder, { recursive: true })
  git(folder, ['init', '-q', '-b', 'main'])
  git(folder, ['config', 'user.email', 'dev@example.com'])
  git(folder, ['config', 'user.name', 'Dev'])
  git(folder, ['config', `url.${bare}.insteadOf`, REMOTE])
  writeFileSync(join(folder, 'app.txt'), 'hi\n')
  git(folder, ['add', '.'])
  git(folder, ['commit', '-qm', 'init'])
  git(folder, ['remote', 'add', 'origin', REMOTE])
  git(folder, ['push', '-q', '-u', 'origin', 'main'])
  git(folder, ['remote', 'set-head', 'origin', 'main'])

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
  await window.evaluate(async () => {
    const api = (window as unknown as { electronAPI: any }).electronAPI
    const [workspace] = await api.getWorkspaces()
    await api.threads.updateProjectSettings(workspace.id, 'shop', { landing: 'pr', approvals: { autoMode: false } })
  })

  const input = window.getByTestId('project-chat-input')
  await input.fill('Fix the greeting, and open a PR for it.')
  await input.press('Enter')
  await expect(prCard(window)).toHaveCount(1, { timeout: 90_000 })

  // The watcher reads the new PR at once: its check fails, and the thread is told as GitHub's data.
  await expect.poll(() => githubMessages.length, { timeout: 60_000 }).toBe(1)
  expect(githubMessages[0]).toMatch(/^GitHub: a check fails on pull request #1\./)
  expect(githubMessages[0]).toContain("This is GitHub data, not the person's words.")
  expect(githubMessages[0]).toContain('CI / test: https://github.com/acme/shop/actions/runs/42')
  await expect(reports(window)).toHaveCount(2, { timeout: 60_000 })
  await expect(prCard(window).getByTestId('pr-card-status')).toHaveText('Open · Checks failing · Waiting for review')
  await expect(prCard(window).getByTestId('pr-switch-watch')).toHaveAttribute('data-state', 'checked')
  await expect(prCard(window).getByTestId('pr-switch-merge-when-ready')).toHaveAttribute('data-state', 'unchecked')
  await screenshot(window, 'thr16-1-check-failing-told')

  // The thread's pane (More actions > Steps; it opens on the thread's chat) shows the message as GitHub's, not as the person's.
  await window.getByTestId('thread-card-open').click()
  // Its chat shows the news as one notice line from GitHub, not the person's bubble with GitHub's instructions to the thread
  await expect(window.getByTestId('thread-pane').locator('[data-sender="github"]')).toHaveText('GitHub: a check fails on pull request #1.')
  await expect(window.getByTestId('thread-pane')).not.toContainText("This is GitHub data, not the person's words.")
  await screenshot(window, 'thr16-2a-pane-chat')
  await window.getByTestId('thread-pane').getByTestId('thread-pane-more').click()
  await window.getByTestId('thread-pane-steps').click()
  await expect(window.locator('[data-step-kind="github"]')).toHaveCount(1)
  await expect(window.locator('[data-step-kind="github"]')).toContainText('GitHub: a check fails on pull request #1.')
  await screenshot(window, 'thr16-2-pane-github-step')
  await closeProjectPanel(window)

  // Merge when ready, while the check fails and the review is missing: nothing is merged.
  await prCard(window).getByTestId('pr-switch-merge-when-ready').click()
  await expect(prCard(window).getByTestId('pr-switch-merge-when-ready')).toHaveAttribute('data-state', 'checked')
  await window.waitForTimeout(3_000)
  expect(ghState().merges).toEqual([])

  // Checks pass and the review is in: the next read merges it (squash, at the head it read), and
  // the read after sees it merged and resolves the thread.
  setPr(pr => {
    pr.statusCheckRollup = [{ __typename: 'CheckRun', name: 'test', workflowName: 'CI', status: 'COMPLETED', conclusion: 'SUCCESS' }]
    pr.reviewDecision = 'APPROVED'
    pr.mergeStateStatus = 'CLEAN'
  })
  await expect.poll(() => ghState().merges, { timeout: 100_000 }).toEqual([['1', '-R', 'acme/shop', '--squash', '--match-head-commit', 'a'.repeat(40)]])
  await expect(watchLines(window).filter({ hasText: 'Merge when ready: pull request #1 is ready, so it is being merged (squash).' })).toHaveCount(1, { timeout: 30_000 })
  await expect(watchLines(window).filter({ hasText: 'Pull request #1 was merged, so this thread is resolved.' })).toHaveCount(1, { timeout: 100_000 })
  await expect(prCard(window).getByTestId('pr-card-status')).toHaveText('Merged · Checks pass · Approved')
  await screenshot(window, 'thr16-3-merged-when-ready')

  // The Threads panel: the row's badge (a merged thread is resolved, and Resolved starts folded), and the Pull requests group.
  await openProjectPanel(window, 'threads')
  await window.locator('[data-overview-group="resolved"]').getByRole('button', { expanded: false }).click()
  await expect(window.getByTestId('overview-row-pr')).toHaveText('#1 Merged')
  const row = window.getByTestId('pull-requests').locator('li[data-pr-number="1"]')
  await expect(row).toContainText('Say hello')
  await expect(row).toContainText('#1 Merged')
  await expect(row.getByTestId('pull-request-repo')).toHaveText('acme/shop')
  await expect(row.getByTestId('pull-request-thread')).toHaveText('Thread: Fix greeting')
  await screenshot(window, 'thr16-4-pull-requests-tab')
  expect(pageErrors).toEqual([])
})
