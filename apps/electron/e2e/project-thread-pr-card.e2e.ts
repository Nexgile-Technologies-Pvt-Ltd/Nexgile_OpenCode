/**
 * THR-15 (issue #156): how threads land their work and the PR card.
 *
 * - With "Open a pull request" (the default), the person asks for a PR; the thread commits, pushes
 *   its branch and opens one, and the PR card appears under its card.
 * - The card's buttons change with the PR's state: Merge it and Review PR on an open PR; Resolve
 *   conflicts and Fix CI (no Merge it) once it conflicts and its checks fail; only Review PR once
 *   merged, which opens it on GitHub.
 *
 * GitHub is played by a fake `gh` on the app's PATH, which keeps its pull requests in a JSON file
 * the test edits. The repository's `origin` names GitHub; git reaches a bare repository in its
 * place (`url.<bare>.insteadOf`).
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { delimiter, join } from 'node:path'
import type { ElectronApplication, Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { allMessagesText, lastMessageRole, lastUserText, offeredToolName, startFakeLlmServer, type FakeLlmServer, type FakeTurn } from './support/fake-llm-server'
import { completeOnboardingWithFakeLlm } from './support/setup'
import { openProjectPanel, startThreadsWithoutAsking } from './support/project-page'
import { installFakeCommand } from './support/fake-command'

let llm: FakeLlmServer

const REMOTE = 'https://github.com/acme/shop.git'
const git = (cwd: string, args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim()

/** A fake GitHub CLI: `pr list`, `pr create`, `pr merge` and `auth status`, its pull requests in `$FAKE_GH_STATE`. */
const FAKE_GH = String.raw`
const fs = require('node:fs')
const file = process.env.FAKE_GH_STATE
const read = () => (fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : [])
const args = process.argv.slice(2)
const at = (flag) => args[args.indexOf(flag) + 1]
const url = (pr) => 'https://github.com/acme/shop/pull/' + pr.number
if (args[0] === 'auth') process.exit(0)
if (args[0] === 'pr' && args[1] === 'list') {
  const prs = read().filter((pr) => pr.headRefName === at('--head')).map((pr) => ({ ...pr, url: url(pr) }))
  process.stdout.write(JSON.stringify(prs))
  process.exit(0)
}
if (args[0] === 'pr' && args[1] === 'create') {
  const prs = read()
  const body = args.includes('--body-file') && at('--body-file') === '-' ? fs.readFileSync(0, 'utf8') : (at('--body') || '')
  const pr = { number: prs.length + 1, headRefName: at('--head'), baseRefName: at('--base') || 'main', title: at('--title'), body, state: 'OPEN', isDraft: false, mergeable: 'MERGEABLE', reviewDecision: '', statusCheckRollup: [] }
  prs.push(pr)
  fs.writeFileSync(file, JSON.stringify(prs, null, 2))
  process.stdout.write(url(pr) + '\n')
  process.exit(0)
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

/** What the thread was told first, for the test to read. */
let firstBrief = ''

function thread(body: any, report: string, bash: string | undefined): FakeTurn | undefined {
  const brief = lastUserText(body)
  const role = lastMessageRole(body)
  const messages = (body.messages ?? []) as any[]
  if (!allMessagesText(body).includes('"Fix greeting"')) return undefined
  if (role === 'user' && brief.includes('Merge pull request #1')) return { content: 'Pull request #1 conflicts with main, so I did not merge it.' }
  if (role === 'user' && brief.includes('Fix the failing checks on pull request #1')) return { content: 'The checks pass again.' }
  const toolsSoFar = messages.filter(m => m.role === 'tool').length
  if (role === 'user' && bash) {
    firstBrief = brief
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
  firstBrief = ''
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

async function recordExternalOpens(app: ElectronApplication): Promise<() => Promise<string[]>> {
  await app.evaluate(({ shell }) => {
    const opened: string[] = []
    ;(globalThis as { __externalOpens?: string[] }).__externalOpens = opened
    shell.openExternal = async (url: string) => { opened.push(url) }
  })
  return () => app.evaluate(() => [...((globalThis as { __externalOpens?: string[] }).__externalOpens ?? [])])
}

async function screenshot(window: Page, name: string): Promise<void> {
  const dir = process.env.E2E_SCREENSHOT_DIR
  if (dir) await window.screenshot({ path: join(dir, `${name}.png`) })
}

const prCard = (window: Page) => window.locator('[data-chat-kind="pr-card"]')
const prButtons = (window: Page) => prCard(window).locator('[data-pr-action]')
const reports = (window: Page) => window.locator('[data-chat-kind="thread-report"]')

test('a thread asked for a PR opens one from its branch; the PR card appears and its buttons follow the PR (THR-15)', async ({ launch, profile }) => {
  test.setTimeout(240_000)

  // The fake GitHub CLI, first on the app's PATH.
  const bin = join(profile.home, 'fake-bin')
  mkdirSync(bin, { recursive: true })
  const state = join(profile.home, 'fake-gh-prs.json')
  installFakeCommand(bin, 'gh', FAKE_GH)
  const prs = () => JSON.parse(readFileSync(state, 'utf8')) as any[]
  const setPr = (change: (pr: any) => void) => {
    const all = prs()
    change(all[0])
    writeFileSync(state, JSON.stringify(all, null, 2))
  }

  const { app, window, pageErrors } = await launch({
    env: { PATH: `${bin}${delimiter}${process.env.PATH ?? ''}`, FAKE_GH_STATE: state },
  })
  const externalOpens = await recordExternalOpens(app)
  await completeOnboardingWithFakeLlm(window, llm)
  await window.evaluate(async () => {
    const api = (window as unknown as { electronAPI: any }).electronAPI
    await api.threads.setSettings({ exploreOnFirstOpen: false, maxAtOnce: 3 })
    const [workspace] = await api.getWorkspaces()
    await api.updateWorkspaceSetting(workspace.id, 'permissionMode', 'allow-all')
  })

  // A clone of acme/shop: origin names GitHub, a bare repository stands in for it.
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
  // Project settings: "Open a pull request"; threads run as the workspace's Execute mode says (not
  // auto mode, which asks before every push), so the thread pushes without asking.
  await window.evaluate(async () => {
    const api = (window as unknown as { electronAPI: any }).electronAPI
    const [workspace] = await api.getWorkspaces()
    await api.threads.updateProjectSettings(workspace.id, 'shop', { landing: 'pr', approvals: { autoMode: false } })
  })

  const input = window.getByTestId('project-chat-input')
  await input.fill('Fix the greeting, and open a PR for it.')
  await input.press('Enter')
  await expect(window.locator('[data-chat-kind="thread-card"]')).toHaveCount(1)
  await expect(reports(window).first()).toHaveAttribute('data-outcome', 'finished', { timeout: 60_000 })

  // The thread was told how the project lands its work: Open a pull request, the default.
  expect(firstBrief).toContain('## Pull requests')
  expect(firstBrief).toContain('You may also open one on your own for a bug fix')
  expect(firstBrief.trim().split('\n').at(-1)).toContain('"Open a pull request"')

  // It opened #1 from its own branch, into main; the PR card sits under its card.
  const [opened] = prs()
  expect(opened).toMatchObject({ number: 1, baseRefName: 'main', title: 'Say hello' })
  expect(opened.headRefName).toMatch(/^nexgile\/thread-[0-9a-f]{8}\/fix-greeting$/)
  expect(git(bare, ['rev-parse', '--verify', `refs/heads/${opened.headRefName}`])).toMatch(/^[0-9a-f]{40}$/)
  await expect(prCard(window)).toHaveCount(1, { timeout: 30_000 })
  await expect(prCard(window)).toContainText('Pull request #1')
  await expect(prCard(window)).toContainText('Say hello')
  await expect(prCard(window).getByTestId('pr-card-status')).toHaveText('Open')
  await expect(prButtons(window)).toHaveText(['Merge it', 'Review PR'])
  await screenshot(window, 'thr15-1-pr-card-open')

  // Its checks fail and it conflicts with main: Merge it goes; Resolve conflicts and Fix CI come.
  // The card follows when the thread next ends a turn: here, the person's Merge it.
  setPr(pr => {
    pr.mergeable = 'CONFLICTING'
    pr.statusCheckRollup = [{ __typename: 'CheckRun', name: 'test', status: 'COMPLETED', conclusion: 'FAILURE' }]
  })
  await prCard(window).getByRole('button', { name: 'Merge it' }).click()
  await expect(reports(window)).toHaveCount(2, { timeout: 60_000 })
  await expect(prCard(window).getByTestId('pr-card-status')).toHaveText('Open · Checks failing · Conflicts with its base')
  await expect(prButtons(window)).toHaveText(['Resolve conflicts', 'Fix CI', 'Review PR'])
  await screenshot(window, 'thr15-2-pr-card-failing')

  // Merged: only Review PR, which opens the PR on GitHub.
  setPr(pr => {
    pr.state = 'MERGED'
    pr.mergeable = 'UNKNOWN'
    pr.statusCheckRollup = [{ __typename: 'CheckRun', name: 'test', status: 'COMPLETED', conclusion: 'SUCCESS' }]
  })
  await prCard(window).getByRole('button', { name: 'Fix CI' }).click()
  await expect(reports(window)).toHaveCount(3, { timeout: 60_000 })
  await expect(prCard(window).getByTestId('pr-card-status')).toHaveText('Merged · Checks pass')
  await expect(prButtons(window)).toHaveText(['Review PR'])
  await prCard(window).getByRole('button', { name: 'Review PR' }).click()
  await expect.poll(externalOpens).toEqual(['https://github.com/acme/shop/pull/1'])
  await screenshot(window, 'thr15-3-pr-card-merged')

  // The Threads panel: the PR's badge on the thread's row, and the PR in the Pull requests group.
  await openProjectPanel(window, 'threads')
  await expect(window.getByTestId('overview-row-pr')).toHaveText('#1 Merged')
  const row = window.getByTestId('pull-requests').locator('li[data-pr-number="1"]')
  await expect(row.getByTestId('pull-request-status')).toHaveText('Merged · Checks pass')
  await expect(row.getByTestId('pull-request-thread')).toHaveText('Thread: Fix greeting')
  expect(pageErrors).toEqual([])
})
