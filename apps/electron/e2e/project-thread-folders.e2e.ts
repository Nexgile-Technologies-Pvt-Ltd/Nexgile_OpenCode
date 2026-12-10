/**
 * THR-13 (issue #154): a thread across several repositories, and a thread that asks for another
 * folder.
 *
 * - The coordinator gives a thread two repositories of the project's folder: it works in a
 *   worktree and branch in each, opens a pull request in each, and the two link each other.
 * - A thread asks for a folder outside its own: until the person answers it cannot read there,
 *   and it waits on them (Needs you) with Allow reading / Deny on its card; Allow reading lets it
 *   read the folder and it goes on.
 *
 * GitHub is played by a fake `gh` on the app's PATH, which keeps its pull requests (of acme/api and
 * acme/web, told apart by the folder's origin) in a JSON file. Each repository's `origin` names
 * GitHub; git reaches a bare repository in its place (`url.<bare>.insteadOf`).
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { delimiter, join } from 'node:path'
import type { ElectronApplication, Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { allMessagesText, lastMessageRole, lastUserText, offeredToolName, startFakeLlmServer, toolResultTexts, type FakeLlmServer, type FakeTurn } from './support/fake-llm-server'
import { completeOnboardingWithFakeLlm } from './support/setup'
import { installFakeCommand } from './support/fake-command'
import { startThreadsWithoutAsking } from './support/project-page'

let llm: FakeLlmServer

const git = (cwd: string, args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim()

/** A fake GitHub CLI for two repositories: `pr list`, `pr create`, `pr view --json body`, `pr edit`, `auth status`. */
const FAKE_GH = String.raw`
const fs = require('node:fs')
const { execFileSync } = require('node:child_process')
const file = process.env.FAKE_GH_STATE
const read = () => (fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : [])
const write = (prs) => fs.writeFileSync(file, JSON.stringify(prs, null, 2))
const args = process.argv.slice(2)
const at = (flag) => args[args.indexOf(flag) + 1]
const url = (pr) => 'https://github.com/' + pr.repo + '/pull/' + pr.number
const here = () => {
  const origin = execFileSync('git', ['config', '--get', 'remote.origin.url'], { encoding: 'utf8' }).trim()
  return (/github\.com\/(.+?)(?:\.git)?$/.exec(origin) || [])[1] || ''
}
const named = () => read().find((pr) => pr.repo === at('-R') && pr.number === Number(args[2]))
if (args[0] === 'auth') process.exit(0)
if (args[0] === 'pr' && args[1] === 'list') {
  const repo = here()
  const prs = read().filter((pr) => pr.repo === repo && pr.headRefName === at('--head')).map((pr) => ({ ...pr, url: url(pr) }))
  process.stdout.write(JSON.stringify(prs))
  process.exit(0)
}
if (args[0] === 'pr' && args[1] === 'create') {
  const prs = read()
  const repo = here()
  const body = at('--body-file') === '-' ? fs.readFileSync(0, 'utf8') : (at('--body') || '')
  const pr = { repo, number: prs.filter((p) => p.repo === repo).length + 1, headRefName: at('--head'), baseRefName: at('--base') || 'main', title: at('--title'), body, state: 'OPEN', isDraft: false, mergeable: 'MERGEABLE', reviewDecision: '', statusCheckRollup: [] }
  prs.push(pr)
  write(prs)
  process.stdout.write(url(pr) + '\n')
  process.exit(0)
}
if (args[0] === 'pr' && args[1] === 'view' && at('--json') === 'body') {
  const pr = named()
  if (!pr) { process.stderr.write('no such pull request\n'); process.exit(1) }
  process.stdout.write(JSON.stringify({ body: pr.body }))
  process.exit(0)
}
if (args[0] === 'pr' && args[1] === 'edit') {
  const prs = read()
  const pr = prs.find((p) => p.repo === at('-R') && p.number === Number(args[2]))
  if (!pr) { process.stderr.write('no such pull request\n'); process.exit(1) }
  pr.body = fs.readFileSync(0, 'utf8')
  write(prs)
  process.exit(0)
}
process.stderr.write('fake gh: unknown command ' + args.join(' ') + '\n')
process.exit(1)
`

/** What the threads were told and what their tools answered, for the test to read. */
let firstBrief = ''
let readBeforeAllow = ''
let readAfterAllow = ''

function coordinator(body: any, startThread: string): FakeTurn | undefined {
  if (lastMessageRole(body) !== 'user') return { content: 'NO_REPLY' }
  const text = lastUserText(body)
  const at = text.lastIndexOf('<event source="person"')
  const event = at < 0 ? '' : text.slice(at)
  if (event.includes('API and the web app')) {
    return { toolCalls: [{ name: startThread, arguments: { title: 'Items end to end', task: 'Add items to the API and show them in the web app; open a pull request in each.', repositories: ['api', 'web'] } }] }
  }
  if (event.includes('shared money helpers')) {
    return { toolCalls: [{ name: startThread, arguments: { title: 'Use shared money', task: 'Format prices with the shared money helpers.' } }] }
  }
  return { content: 'NO_REPLY' }
}

/** The tool messages after the last user message. */
function toolsSinceUser(body: any): number {
  const messages = (body.messages ?? []) as any[]
  let n = 0
  for (let i = messages.length - 1; i >= 0 && messages[i]?.role !== 'user'; i--) if (messages[i]?.role === 'tool') n++
  return n
}

function itemsThread(body: any, report: string, bash: string | undefined): FakeTurn | undefined {
  const brief = lastUserText(body)
  const role = lastMessageRole(body)
  if (role === 'user' && bash) {
    firstBrief = brief
    const web = /: work in (\S+), on the branch/.exec(brief)?.[1]
    if (!web) return { content: 'No other repository was named.' }
    const open = (file: string, title: string) => [
      `printf 'export {}\\n' > ${file}`,
      `git add ${file}`,
      `git commit -qm '${title}'`,
      'git push -q -u origin HEAD',
      `printf '${title}.\\n' | gh pr create --base main --head "$(git branch --show-current)" --title '${title}' --body-file -`,
    ]
    return { toolCalls: [{ name: bash, arguments: { command: [...open('items.ts', 'Items API'), `cd '${web}'`, ...open('items-view.ts', 'Items page')].join(' && ') } }] }
  }
  if (role === 'tool' && toolsSinceUser(body) === 1) {
    return { toolCalls: [{ name: report, arguments: { outcome: 'finished', summary: 'Items in the API and on the page: one pull request in each repository.', did: 'Opened acme/api#1 and acme/web#1.' } }] }
  }
  return { content: 'Reported.' }
}

function moneyThread(body: any, report: string, requestFolder: string | undefined, readTool: string | undefined, lib: string): FakeTurn | undefined {
  const brief = lastUserText(body)
  const role = lastMessageRole(body)
  const tools = toolsSinceUser(body)
  if (!requestFolder || !readTool) return { content: 'No request_folder or read tool.' }
  if (brief.includes('allowed you to read')) {
    if (role === 'user') return { toolCalls: [{ name: readTool, arguments: { path: join(lib, 'money.ts') } }] }
    if (tools === 1) {
      readAfterAllow = toolResultTexts(body).at(-1) ?? ''
      return { toolCalls: [{ name: report, arguments: { outcome: 'finished', summary: 'Prices use formatMoney from the shared lib.', did: 'Read money.ts.' } }] }
    }
    return { content: 'Reported.' }
  }
  if (role === 'user') return { toolCalls: [{ name: requestFolder, arguments: { path: lib, reason: 'The shared money helpers live there; I need to read formatMoney.', access: 'read' } }] }
  if (tools === 1) return { toolCalls: [{ name: readTool, arguments: { path: join(lib, 'money.ts') } }] }
  if (tools === 2) {
    readBeforeAllow = toolResultTexts(body).at(-1) ?? ''
    return { content: 'Waiting for the shared lib.' }
  }
  return { content: 'Waiting.' }
}

let libFolder = ''
/** A folder as threads keep and show it: with `/` separators on every system (`normalFolder`). */
const asShown = (path: string) => path.split(String.fromCharCode(92)).join('/')
/** A repository folder as threads keep it: git's own (real) path, as above (on Windows a short name such as ADMINI~1 is spelt out). */
const repoShown = (path: string) => asShown(realpathSync.native(path))

test.beforeEach(async () => {
  firstBrief = ''
  readBeforeAllow = ''
  readAfterAllow = ''
  llm = await startFakeLlmServer({
    reply: 'ok',
    respond: (body) => {
      const startThread = offeredToolName(body, /start_thread$/)
      if (startThread) return coordinator(body, startThread)
      const report = offeredToolName(body, /report_to_project$/)
      if (!report) return undefined
      const text = allMessagesText(body)
      if (text.includes('"Items end to end"')) return itemsThread(body, report, offeredToolName(body, /^bash$/i))
      if (text.includes('"Use shared money"')) return moneyThread(body, report, offeredToolName(body, /request_folder$/), offeredToolName(body, /^read$/i), libFolder)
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

const reports = (window: Page) => window.locator('[data-chat-kind="thread-report"]')

/** A repository with one commit at `path`; with `name`, its origin is github.com/acme/<name> (a bare repository underneath). */
function makeRepo(home: string, path: string, name?: string): void {
  mkdirSync(path, { recursive: true })
  git(path, ['init', '-q', '-b', 'main'])
  git(path, ['config', 'user.email', 'dev@example.com'])
  git(path, ['config', 'user.name', 'Dev'])
  writeFileSync(join(path, 'README.md'), `# ${name ?? 'repo'}\n`)
  git(path, ['add', '.'])
  git(path, ['commit', '-qm', 'init'])
  if (!name) return
  const bare = join(home, `acme-${name}.git`)
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', bare])
  const remote = `https://github.com/acme/${name}.git`
  git(path, ['config', `url.${bare}.insteadOf`, remote])
  git(path, ['remote', 'add', 'origin', remote])
  git(path, ['push', '-q', '-u', 'origin', 'main'])
  git(path, ['remote', 'set-head', 'origin', 'main'])
}

async function setUp(launch: any, profile: { home: string }) {
  const bin = join(profile.home, 'fake-bin')
  mkdirSync(bin, { recursive: true })
  const state = join(profile.home, 'fake-gh-prs.json')
  installFakeCommand(bin, 'gh', FAKE_GH)
  const { app, window, pageErrors } = await launch({ env: { PATH: `${bin}${delimiter}${process.env.PATH ?? ''}`, FAKE_GH_STATE: state } })
  await completeOnboardingWithFakeLlm(window, llm)
  await window.evaluate(async () => {
    const api = (window as unknown as { electronAPI: any }).electronAPI
    await api.threads.setSettings({ exploreOnFirstOpen: false, maxAtOnce: 3 })
    const [workspace] = await api.getWorkspaces()
    await api.updateWorkspaceSetting(workspace.id, 'permissionMode', 'allow-all')
  })
  return { app: app as ElectronApplication, window: window as Page, pageErrors: pageErrors as string[], prs: () => JSON.parse(readFileSync(state, 'utf8')) as any[] }
}

async function newProject(app: ElectronApplication, window: Page, folder: string, slug: string): Promise<void> {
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
  // Threads run as the workspace's Execute mode says (not auto mode), so they push without asking.
  await window.evaluate(async (projectSlug) => {
    const api = (window as unknown as { electronAPI: any }).electronAPI
    const [workspace] = await api.getWorkspaces()
    await api.threads.updateProjectSettings(workspace.id, projectSlug, { landing: 'pr', approvals: { autoMode: false } })
  }, slug)
}

test('a thread over two repositories works in a worktree in each and opens two linked pull requests (THR-13)', async ({ launch, profile }) => {
  test.setTimeout(240_000)
  const { app, window, pageErrors, prs } = await setUp(launch, profile)

  // A project folder holding two repositories, acme/api and acme/web.
  const store = join(profile.home, 'code', 'store')
  makeRepo(profile.home, join(store, 'api'), 'api')
  makeRepo(profile.home, join(store, 'web'), 'web')
  await newProject(app, window, store, 'store')

  const input = window.getByTestId('project-chat-input')
  await input.fill('Add items to the API and the web app, with a PR in each.')
  await input.press('Enter')
  await expect(window.locator('[data-chat-kind="thread-card"]')).toHaveCount(1)
  await expect(reports(window).first()).toHaveAttribute('data-outcome', 'finished', { timeout: 60_000 })

  // It was told about its worktree in the other repository; its card names it.
  expect(firstBrief).toContain('## Your other repositories')
  expect(firstBrief).toContain(`- ${repoShown(join(store, 'web'))}: work in `)
  await expect(window.getByTestId('thread-repo')).toHaveAttribute('data-folder', repoShown(join(store, 'web')))

  // Two pull requests, one in each repository, each from the thread's branch there.
  const cards = window.locator('[data-chat-kind="pr-card"]')
  await expect(cards).toHaveCount(2, { timeout: 30_000 })
  await expect(cards.nth(1)).toHaveAttribute('data-pr-repo', repoShown(join(store, 'web')))
  await expect(cards.nth(0)).toContainText('In acme/api')
  await expect(cards.nth(1)).toContainText('In acme/web')
  const opened = prs()
  expect(opened.map(pr => [pr.repo, pr.number])).toEqual([['acme/api', 1], ['acme/web', 1]])
  for (const pr of opened) expect(pr.headRefName).toMatch(/^nexgile\/thread-[0-9a-f]{8}\/items-end-to-end$/)

  // And they link each other: each body names the other pull request.
  await expect.poll(() => prs().find(pr => pr.repo === 'acme/api')?.body ?? '', { timeout: 30_000 }).toContain('- acme/web#1: https://github.com/acme/web/pull/1')
  await expect.poll(() => prs().find(pr => pr.repo === 'acme/web')?.body ?? '', { timeout: 30_000 }).toContain('- acme/api#1: https://github.com/acme/api/pull/1')
  expect(prs().find(pr => pr.repo === 'acme/api')!.body).toContain('Items API.')
  await screenshot(window, 'thr13-1-two-linked-prs')
  expect(pageErrors).toEqual([])
})

test('a folder request waits for the person, and the thread cannot read the folder before Allow (THR-13)', async ({ launch, profile }) => {
  test.setTimeout(240_000)
  const { app, window, pageErrors } = await setUp(launch, profile)

  const shop = join(profile.home, 'code', 'shop')
  makeRepo(profile.home, shop)
  libFolder = join(profile.home, 'code', 'shared-lib')
  mkdirSync(libFolder, { recursive: true })
  writeFileSync(join(libFolder, 'money.ts'), 'export const formatMoney = (cents: number) => `$${(cents / 100).toFixed(2)}`\n')
  await newProject(app, window, shop, 'shop')

  const input = window.getByTestId('project-chat-input')
  await input.fill('Format prices with the shared money helpers.')
  await input.press('Enter')

  // It asks for the folder and waits on the person: Needs you, with the request on its card.
  const request = window.getByTestId('thread-folder-request')
  await expect(request).toBeVisible({ timeout: 60_000 })
  await expect(request).toHaveAttribute('data-path', asShown(libFolder))
  await expect(request).toContainText(`Asks to read ${asShown(libFolder)}`)
  await expect(request).toContainText('The shared money helpers live there')
  await expect(window.locator('[data-chat-kind="thread-card"] [data-thread-state]').first()).toHaveAttribute('data-thread-state', 'needs_you', { timeout: 30_000 })
  await expect(request.getByTestId('thread-folder-allow-change')).toHaveCount(0)
  // Before Allow, reading there was refused.
  expect(readBeforeAllow).toContain('the person has not allowed it')
  expect(readBeforeAllow).not.toContain('formatMoney')
  await expect(reports(window)).toHaveCount(0)
  await screenshot(window, 'thr13-2-folder-request')

  // Allow reading: it reads the folder and finishes.
  await request.getByTestId('thread-folder-allow-read').click()
  await expect(reports(window).first()).toHaveAttribute('data-outcome', 'finished', { timeout: 60_000 })
  expect(readAfterAllow).toContain('formatMoney')
  await expect(window.getByTestId('thread-folder-request')).toHaveCount(0)
  await expect(window.locator('[data-chat-kind="folder-answer"]')).toHaveAttribute('data-access', 'read')
  await expect(window.locator('[data-chat-kind="folder-answer"]')).toContainText(`You allowed reading ${asShown(libFolder)}`)
  await expect(window.getByTestId('thread-read-folder')).toHaveAttribute('data-folder', asShown(libFolder))
  await screenshot(window, 'thr13-3-folder-allowed')
  expect(pageErrors).toEqual([])
})
