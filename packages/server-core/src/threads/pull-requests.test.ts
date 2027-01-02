/**
 * THR-15 (#156): how threads land their work and the PR card, against real git repositories and a
 * GitHub CLI played by the test.
 *
 * - With "Open a pull request", a thread that opens a PR from its branch gets the PR card.
 * - The card's buttons change with the PR's state, and a click on one the card no longer shows is
 *   refused.
 * - Create PR opens a PR from an idle thread's pushed branch; Review PR gives its address.
 */

import { afterEach, beforeEach, describe, expect, it, setDefaultTimeout } from 'bun:test'
import { getThreadMergeGrant, getThreadReportCallbacks, getThreadReviewRequest, forgetThreadSessions } from '@nexgile/shared/agent'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createProject, loadProject, loadProjectById, updateProject } from '@nexgile/shared/projects'
import { appendProjectChatEntry, newThreadsId, readProjectChat, readThreadsIndex, updateThreads, type ThreadRecord } from '@nexgile/shared/threads'
import { threadState } from '@nexgile/shared/threads/state'
import { READ_ONLY_COPY_REASON, threadPrButtons, type RequestsBy } from '@nexgile/shared/threads/pull-requests'
import { DEFAULT_THREADS_SETTINGS } from '@nexgile/shared/threads/settings'
import { threadLineMet } from '@nexgile/shared/threads/verify'
import type { CreateSessionOptions, SendMessageOptions } from '@nexgile/shared/protocol'
import type { SessionCompletionEvent } from '../sessions/SessionManager'
import { checksOf, ThreadGitHub, threadPrOf, type CommandRunner } from './github'
import type { ThreadGitHost } from './git-host'
import type { ThreadPr } from '@nexgile/shared/threads/types'
import { ThreadPrWatcher } from './pr-watcher'
import { ThreadRunner, type ThreadRunnerSessions } from './runner'
import { isHostedRemote, ThreadWorktrees } from './worktrees'

const REMOTE = 'https://github.com/acme/shop.git'

const sh = (cwd: string, args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim()

// A test here runs git dozens of times; each run takes ~60ms on Windows, a few ms elsewhere
if (process.platform === 'win32') setDefaultTimeout(30_000)

/** A pull request as the fake `gh` keeps it. */
interface FakePr {
  number: number
  headRefName: string
  baseRefName: string
  title: string
  body: string
  state: 'OPEN' | 'CLOSED' | 'MERGED'
  isDraft: boolean
  mergeable: 'MERGEABLE' | 'CONFLICTING' | 'UNKNOWN'
  reviewDecision: '' | 'APPROVED' | 'CHANGES_REQUESTED' | 'REVIEW_REQUIRED'
  author?: { is_bot: boolean }
  statusCheckRollup: Array<{ status?: string; conclusion?: string; state?: string }>
}

const HEAD_OF_PR = 'a'.repeat(40)

/** GitHub as `gh` answers for acme/shop; `git` runs for real. */
class FakeGitHub {
  readonly prs: FakePr[] = []
  readonly calls: string[][] = []
  /** #2305: what was put into the merge queue of `main`; absent: it has none. */
  queue?: unknown[]
  open(head: string, over: Partial<FakePr> = {}): FakePr {
    const pr: FakePr = { number: this.prs.length + 1, headRefName: head, baseRefName: 'main', title: head, body: '', state: 'OPEN', isDraft: false, mergeable: 'MERGEABLE', reviewDecision: '', statusCheckRollup: [], ...over }
    this.prs.push(pr)
    return pr
  }
  readonly run: CommandRunner = async (command, args, { cwd, input }) => {
    if (command === 'git') {
      const result = spawnSync('git', [...args], { cwd, encoding: 'utf8' })
      return { code: result.status, stdout: result.stdout, stderr: result.stderr }
    }
    this.calls.push([...args])
    const view = (pr: FakePr) => ({ ...pr, url: `https://github.com/acme/shop/pull/${pr.number}` })
    if (args[0] === 'pr' && args[1] === 'list') {
      const head = args[args.indexOf('--head') + 1]
      return { code: 0, stdout: JSON.stringify(this.prs.filter(pr => pr.headRefName === head).map(view)), stderr: '' }
    }
    if (args[0] === 'pr' && args[1] === 'create') {
      const at = (flag: string) => args[args.indexOf(flag) + 1]!
      const pr = this.open(at('--head'), { baseRefName: at('--base'), title: at('--title'), body: input ?? '' })
      return { code: 0, stdout: `${view(pr).url}\n`, stderr: '' }
    }
    if (this.queue && args[0] === 'pr' && args[1] === 'view') return { code: 0, stdout: JSON.stringify({ ...view(this.prs[Number(args[2]) - 1]!), mergeStateStatus: 'CLEAN', headRefOid: HEAD_OF_PR, comments: [], reviews: [] }), stderr: '' }
    if (this.queue && args[0] === 'repo') return { code: 0, stdout: JSON.stringify({ viewerDefaultMergeMethod: 'SQUASH', squashMergeAllowed: true }), stderr: '' }
    if (this.queue && args[1] === 'graphql' && input) this.queue.push((JSON.parse(input) as { variables: { input: unknown } }).variables.input)
    if (this.queue && args[1] === 'graphql') return { code: 0, stdout: JSON.stringify({ data: { repository: { pullRequest: { id: 'PR_1', baseRefName: 'main', isMergeQueueEnabled: true, isInMergeQueue: false } } } }), stderr: '' }
    return { code: 1, stdout: '', stderr: `unknown command: gh ${args.join(' ')}` }
  }
}

class FakeSessions {
  readonly created: Array<CreateSessionOptions & { id: string }> = []
  readonly sent = new Map<string, string[]>()
  /** What went with each of them, in the same order. */
  readonly options = new Map<string, Array<SendMessageOptions | undefined>>()
  private readonly complete = new Set<(evt: SessionCompletionEvent) => void>()
  readonly api = {
    createSession: async (_ws: string, options?: CreateSessionOptions) => {
      const id = `s${this.created.length + 1}`
      this.created.push({ ...options!, id })
      return { id } as never
    },
    sendMessage: async (sessionId: string, message: string, _attachments?: unknown, _files?: unknown, options?: SendMessageOptions) => {
      this.sent.set(sessionId, [...(this.sent.get(sessionId) ?? []), message])
      this.options.set(sessionId, [...(this.options.get(sessionId) ?? []), options])
    },
    onSessionComplete: (listener: (evt: SessionCompletionEvent) => void) => {
      this.complete.add(listener)
      return () => { this.complete.delete(listener) }
    },
    onSessionActivity: () => () => {},
    cancelProcessing: async () => {},
    isWaitingForPerson: () => false,
  } as unknown as ThreadRunnerSessions
  end(sessionId: string, finalText = 'Done.') {
    for (const l of [...this.complete]) l({ sessionId, workspaceId: 'ws', reason: 'complete', finalText })
  }
}

let dir: string
let repo: string
let root: string
let github: FakeGitHub
let sessions: FakeSessions
let runner: ThreadRunner
/** The threads the PR watcher was told to read. */
let toWatch: string[]

beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), 'thr15-')))
  const origin = join(dir, 'origin.git')
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', origin])
  repo = join(dir, 'shop')
  mkdirSync(repo)
  sh(repo, ['init', '-q', '-b', 'main'])
  sh(repo, ['config', 'user.email', 'dev@example.com'])
  sh(repo, ['config', 'user.name', 'Dev'])
  // Files come back byte for byte (Git for Windows checks out CRLF by default); worktrees share it
  sh(repo, ['config', 'core.autocrlf', 'false'])
  // origin names GitHub, as a real clone's does; git reaches the bare repository in its place.
  sh(repo, ['config', `url.${origin}.insteadOf`, REMOTE])
  writeFileSync(join(repo, 'app.ts'), 'export const a = 1\n')
  sh(repo, ['add', '.'])
  sh(repo, ['commit', '-qm', 'init'])
  sh(repo, ['remote', 'add', 'origin', REMOTE])
  sh(repo, ['push', '-q', '-u', 'origin', 'main'])
  sh(repo, ['remote', 'set-head', 'origin', 'main'])

  root = join(dir, 'workspace')
  toWatch = []
  github = new FakeGitHub()
  sessions = new FakeSessions()
  runner = new ThreadRunner(
    {
      sessions: sessions.api,
      settings: () => ({ ...DEFAULT_THREADS_SETTINGS, maxAtOnce: 3 }),
      changed: () => {},
      isFolderTrusted: () => true,
      worktrees: new ThreadWorktrees({ base: join(dir, 'home', 'worktrees'), hooksBase: join(dir, 'home', 'thread-hooks') }),
      github: new ThreadGitHub(github.run),
      prFound: (_ws, _project, threadId) => { toWatch.push(threadId) },
    },
    (_ws, idOrSlug) => loadProject(root, idOrSlug) ?? loadProjectById(root, idOrSlug)!,
  )
})

afterEach(async () => {
  // The runners leave their chats marked as threads: a later test file's chat 's1' would be one (DSK-13)
  forgetThreadSessions()
  // On Windows a git the code started can hold a file for a moment after the test (EBUSY)
  for (let attempt = 0; ; attempt++) {
    try {
      rmSync(dir, { recursive: true, force: true })
      return
    } catch (error) {
      if (attempt >= 30) throw error
      await Bun.sleep(100)
    }
  }
})

const add = (slug: string, title: string, over: Partial<ThreadRecord> = {}): ThreadRecord => {
  const th: ThreadRecord = { id: newThreadsId('thr'), title, task: `Do ${title}`, createdAt: new Date().toISOString(), folder: repo, isolation: 'worktree', waitsFor: [], doneWhen: [], labels: [], ...over }
  updateThreads(root, slug, threads => { threads.push(th) })
  appendProjectChatEntry(root, slug, { id: newThreadsId('msg'), at: th.createdAt, kind: 'thread_card', threadId: th.id, title })
  return th
}
const get = (slug: string, id: string) => readThreadsIndex(root, slug).threads.find(t => t.id === id)!
const buttons = (th: ThreadRecord) => threadPrButtons({ state: threadState(th), pr: th.pr, branch: th.branch, pushed: th.pushed })

/** The thread commits a change in its worktree and pushes its branch, as its rules say. */
function commitAndPush(th: ThreadRecord, a = 2): void {
  writeFileSync(join(th.worktree!, 'app.ts'), `export const a = ${a}\n`)
  sh(th.worktree!, ['commit', '-qam', 'two'])
  sh(th.worktree!, ['push', '-q', '-u', 'origin', th.branch!])
}

describe('how threads land their work', () => {
  it('tells a thread the project\'s landing, the default first, as Project settings change it', async () => {
    const project = createProject(root, { name: 'Shop', workingDirectory: repo })
    add(project.slug, 'Fix login')
    await runner.schedule('ws', project.id)
    const first = sessions.sent.get('s1')![0]!
    expect(first).toContain('## Pull requests')
    expect(first).toContain('You may also open one on your own for a bug fix')
    expect(first.trim().split('\n').at(-1)).toContain('"Open a pull request"')

    updateProject(root, project.slug, { threadSettings: { landing: 'push_branch' } } as never)
    add(project.slug, 'Fix logout')
    await runner.schedule('ws', project.id)
    const second = sessions.sent.get('s2')![0]!
    expect(second).toContain('"Push the branch, no pull request"')
    expect(second.trim().split('\n').at(-1)).toContain('Push the branch, no pull request')
  })

  it("tells auto mode's reviewer the same, for the thread's own branch: it blocked the push as one nobody asked for", async () => {
    const project = createProject(root, { name: 'Shop', workingDirectory: repo })
    const first = add(project.slug, 'Fix login')
    await runner.schedule('ws', project.id)
    expect(getThreadReviewRequest('s1')?.landing).toBe(`a thread pushes its own branch \`${get(project.slug, first.id).branch}\` and opens a pull request from it into \`main\`, whose title and body it keeps up to date`)

    // A run without a pull request has no landing, so nothing is said of one.
    const without = add(project.slug, 'Try it')
    updateThreads(root, project.slug, threads => { threads.find(t => t.id === without.id)!.noPullRequest = true })
    await runner.schedule('ws', project.id)
    expect(getThreadReviewRequest('s2')).toMatchObject({ task: expect.any(String) })
    expect(getThreadReviewRequest('s2')?.landing).toBeUndefined()
  })
})

describe('a repository without a commit', () => {
  /** A clone of an empty repository, as the cloud runner makes it. */
  const emptyClone = () => {
    const bare = join(dir, 'new.git')
    execFileSync('git', ['init', '-q', '--bare', '-b', 'main', bare])
    const fresh = join(dir, 'new')
    mkdirSync(fresh)
    sh(fresh, ['init', '-q', '-b', 'main'])
    sh(fresh, ['config', 'user.email', 'dev@example.com'])
    sh(fresh, ['config', 'user.name', 'Dev'])
    sh(fresh, ['config', `url.${bare}.insteadOf`, REMOTE])
    sh(fresh, ['remote', 'add', 'origin', REMOTE])
    return { fresh, bare }
  }

  it('its first thread works in the folder, is told how to make the first commit and its branch, and its PR is found', async () => {
    const { fresh, bare } = emptyClone()
    const project = createProject(root, { name: 'New', workingDirectory: fresh })
    const th = add(project.slug, 'Scaffold the service', { folder: fresh })
    await runner.schedule('ws', project.id)
    const started = get(project.slug, th.id)
    expect(started.worktree).toBeUndefined()
    expect(sessions.created[0]!.workingDirectory).toBe(fresh)
    expect(started.base).toBe('main')
    expect(started.branch).toMatch(/^nexgile\/thread-.*\/scaffold-the-service$/)
    const told = sessions.sent.get('s1')![0]!
    expect(told).toContain('The repository has no commit yet')
    expect(told).toContain(`Your work lands through a pull request from \`${started.branch}\` into \`main\``)

    // the commands of the rules, one after another, make what a pull request needs
    const rules = told.slice(told.indexOf('The repository has no commit yet'), told.indexOf('## Pull requests'))
    const commands = [...rules.matchAll(/`git ([^`]+)`/g)].map(m => m[1]!)
    const run = (command: string) => sh(fresh, [...command.matchAll(/"([^"]*)"|(\S+)/g)].map(m => m[1] ?? m[2]!))
    expect(commands).toEqual(['symbolic-ref HEAD refs/heads/main', 'commit --allow-empty -m "Initial commit"', `switch -c ${started.branch}`, 'push -u origin main'])
    for (const command of commands.slice(0, 3)) run(command)
    writeFileSync(join(fresh, 'app.ts'), 'export const a = 1\n')
    sh(fresh, ['add', '.'])
    sh(fresh, ['commit', '-qm', 'Scaffold'])
    run(commands[3]!)
    sh(fresh, ['push', '-q', '-u', 'origin', started.branch!])
    expect(sh(bare, ['ls-tree', '--name-only', 'main'])).toBe('')
    expect(sh(bare, ['diff', '--name-only', 'main', started.branch!])).toBe('app.ts')

    github.open(started.branch!, { title: 'Scaffold the service' })
    sessions.end('s1', 'Opened PR #1.')
    await runner.settled()
    expect(get(project.slug, th.id)).toMatchObject({ pushed: true, pr: { number: 1, state: 'open' } })
    expect(readProjectChat(root, project.slug).filter(e => e.kind === 'pr_card')).toHaveLength(1)

    // the next thread has a branch to start from, so it gets a worktree
    const next = add(project.slug, 'Enter a change', { folder: fresh })
    await runner.schedule('ws', project.id)
    expect(get(project.slug, next.id)).toMatchObject({ worktree: expect.any(String), base: 'origin/main' })
  })

  it('starts from the base branch that was chosen, and one that opens no pull request is told nothing of it', async () => {
    const { fresh } = emptyClone()
    const project = createProject(root, { name: 'New', workingDirectory: fresh })
    const chosen = add(project.slug, 'Scaffold', { folder: fresh, baseBranch: 'develop' })
    const without = add(project.slug, 'Try it', { folder: fresh, noPullRequest: true })
    await runner.schedule('ws', project.id)
    expect(get(project.slug, chosen.id).base).toBe('develop')
    const first = [...sessions.sent.values()].map(messages => messages[0]!)
    expect(first.filter(text => text.includes('refs/heads/develop'))).toHaveLength(1)
    expect(get(project.slug, without.id).branch).toBeUndefined()
    expect(first.filter(text => text.includes('has no commit yet'))).toHaveLength(1)
  })
})

describe('the PR card', () => {
  it('says whose name the pull request has, also for one that Create PR opened (PRQ-6)', async () => {
    const asked: unknown[] = []
    ;(sessions.api as { pullRequestName?: ThreadRunnerSessions['pullRequestName'] }).pullRequestName = (by, pull) => {
      asked.push([by, pull])
      return 'personId' in by ? { as: 'person', name: 'Eddie Editor' } : pull.isBots ? { as: 'bot', why: 'schedule' } : undefined
    }
    const project = createProject(root, { name: 'Shop', workingDirectory: repo })
    const names = () => readProjectChat(root, project.slug).flatMap(e => (e.kind === 'pr_card' ? [e.name] : []))
    const urls = [1, 2, 3].map(number => `https://github.com/acme/shop/pull/${number}`)
    for (const [index, title] of ['Nightly', 'By hand', 'Button'].entries()) {
      const th = add(project.slug, title)
      await runner.schedule('ws', project.id)
      const started = get(project.slug, th.id)
      commitAndPush(started)
      if (title !== 'Button') github.open(started.branch!, title === 'Nightly' ? { author: { is_bot: true } } : {})
      sessions.end(started.sessionId!, 'Done.')
      await runner.settled()
      if (title === 'Button') await runner.prAction('ws', project.id, th.id, 'create_pr', 'user-eddie')
      expect(asked).toEqual([[title === 'Button' ? { personId: 'user-eddie' } : { sessionId: started.sessionId! }, { url: urls[index]!, head: started.branch!, ...(title === 'Nightly' ? { isBots: true } : {}) }]])
      asked.length = 0
      // read again, it is not asked again
      await runner.refreshPr('ws', project.id, th.id)
      expect(asked).toEqual([])
    }
    expect(names()).toEqual([{ as: 'bot', why: 'schedule' }, undefined, { as: 'person', name: 'Eddie Editor' }])
  })

  it('appears when the thread opens a PR from its branch, and its buttons follow the PR\'s state', async () => {
    const project = createProject(root, { name: 'Shop', workingDirectory: repo })
    const th = add(project.slug, 'Fix login')
    await runner.schedule('ws', project.id)
    const started = get(project.slug, th.id)
    commitAndPush(started)
    github.open(started.branch!, { title: 'Fix the login form' })
    sessions.end('s1', 'Opened PR #1.')
    await runner.settled()

    let rec = get(project.slug, th.id)
    expect(rec.pr).toMatchObject({ number: 1, url: 'https://github.com/acme/shop/pull/1', repo: 'acme/shop', state: 'open', title: 'Fix the login form', checks: 'none' })
    expect(rec.pushed).toBe(true)
    const cards = readProjectChat(root, project.slug).filter(e => e.kind === 'pr_card')
    expect(cards).toEqual([expect.objectContaining({ kind: 'pr_card', threadId: th.id, number: 1 })])
    expect(github.calls[0]).toEqual(['pr', 'list', '--head', started.branch!, '--state', 'all', '--limit', '20', '--json', expect.any(String)])
    expect(buttons(rec)).toEqual(['merge_it', 'review_pr'])

    // Checks fail and it conflicts: Fix CI and Resolve conflicts; Merge it is gone.
    github.prs[0]!.statusCheckRollup = [{ status: 'COMPLETED', conclusion: 'FAILURE' }]
    github.prs[0]!.mergeable = 'CONFLICTING'
    await expect(runner.prAction('ws', project.id, th.id, 'fix_ci')).rejects.toThrow('no longer on the thread\'s card')
    const olivia = { id: 'user-olivia', name: 'Olivia Owner' }
    expect(await runner.prAction('ws', project.id, th.id, 'merge_it', olivia.id, olivia)).toEqual({ asked: true })
    expect(sessions.sent.get('s1')!.at(-1)).toContain('Merge pull request #1 now with `gh pr merge 1`')
    // whoever presses has said it: their rights hold for the merge, not those of the person before them
    expect(sessions.options.get('s1')!.at(-1)).toEqual({ author: olivia })
    expect(threadState(get(project.slug, th.id))).toBe('working')
    sessions.end('s1', 'It conflicts with main, so I did not merge it.')
    await runner.settled()
    rec = get(project.slug, th.id)
    expect(rec.pr).toMatchObject({ checks: 'failing', mergeable: 'conflicting' })
    expect(buttons(rec)).toEqual(['resolve_conflicts', 'fix_ci', 'review_pr'])
    // The card is posted once, however often its PR is read.
    expect(readProjectChat(root, project.slug).filter(e => e.kind === 'pr_card')).toHaveLength(1)

    await runner.prAction('ws', project.id, th.id, 'fix_ci')
    expect(sessions.sent.get('s1')!.at(-1)).toContain('Fix the failing checks on pull request #1')
    github.prs[0]!.statusCheckRollup = [{ status: 'COMPLETED', conclusion: 'SUCCESS' }]
    github.prs[0]!.mergeable = 'MERGEABLE'
    github.prs[0]!.reviewDecision = 'CHANGES_REQUESTED'
    sessions.end('s1', 'Fixed.')
    await runner.settled()
    expect(buttons(get(project.slug, th.id))).toEqual(['address_comments', 'merge_it', 'review_pr'])

    // Merged: only Review PR, which gives its address.
    github.prs[0]!.state = 'MERGED'
    await runner.refreshPr('ws', project.id, th.id)
    rec = get(project.slug, th.id)
    expect(rec.pr?.state).toBe('merged')
    expect(buttons(rec)).toEqual(['review_pr'])
    expect(await runner.prAction('ws', project.id, th.id, 'review_pr')).toEqual({ openUrl: 'https://github.com/acme/shop/pull/1' })
  })

  it('#2305: where the branch has a merge queue, Merge it puts the PR in by itself, at the commit that it reads, and the card keeps its place', async () => {
    const project = createProject(root, { name: 'Shop', workingDirectory: repo })
    const th = add(project.slug, 'Fix login')
    await runner.schedule('ws', project.id)
    const started = get(project.slug, th.id)
    commitAndPush(started)
    github.open(started.branch!)
    github.queue = []
    sessions.end('s1', 'Opened PR #1.')
    await runner.settled()
    const before = sessions.sent.get('s1')!.length
    expect(await runner.prAction('ws', project.id, th.id, 'merge_it', 'user-olivia')).toEqual({})
    expect(github.queue).toEqual([{ pullRequestId: 'PR_1', expectedHeadOid: HEAD_OF_PR }])
    // the thread has nothing to run, and may merge nothing
    expect(sessions.sent.get('s1')).toHaveLength(before)
    expect(getThreadMergeGrant('s1')).toBeUndefined()
    expect(toWatch.at(-1)).toBe(th.id)

    // what the watcher read stays when the end of a turn reads the list, which has no queue
    updateThreads(root, project.slug, threads => { threads[0]!.pr!.queue = { place: 2 } })
    await runner.refreshPr('ws', project.id, th.id)
    expect(get(project.slug, th.id).pr).toMatchObject({ state: 'open', queue: { place: 2 } })
    expect(buttons(get(project.slug, th.id))).toEqual(['review_pr'])
    github.prs[0]!.state = 'MERGED'
    await runner.refreshPr('ws', project.id, th.id)
    expect(get(project.slug, th.id).pr).not.toHaveProperty('queue')
  })

  it('THR-07: with Offer insights on, a review asking for changes offers What went wrong? once', async () => {
    const project = createProject(root, { name: 'Shop', workingDirectory: repo })
    updateProject(root, project.slug, { threadSettings: { offerInsights: true } } as never)
    const th = add(project.slug, 'Fix login')
    await runner.schedule('ws', project.id)
    const started = get(project.slug, th.id)
    commitAndPush(started)
    github.open(started.branch!)
    await getThreadReportCallbacks('s1')!.report({ outcome: 'finished', summary: 'Opened PR #1.', did: '' })
    sessions.end('s1', 'Opened PR #1.')
    await runner.settled()
    const offers = () => readProjectChat(root, project.slug).filter(e => e.kind === 'event' && e.event === 'insights_offer')
    expect(offers()).toEqual([])
    github.prs[0]!.reviewDecision = 'CHANGES_REQUESTED'
    await runner.refreshPr('ws', project.id, th.id)
    await runner.refreshPr('ws', project.id, th.id)
    expect(offers()).toEqual([expect.objectContaining({ threadId: th.id, reason: 'changes_requested' })])
  })

  it('stays done after it merged its pull request: its lines stay met, and no "changed no file"', async () => {
    const project = createProject(root, { name: 'Shop', workingDirectory: repo })
    const th = add(project.slug, 'Fix logout', { doneWhen: ['app.ts exports 2', 'A pull request is open'] })
    await runner.schedule('ws', project.id)
    const started = get(project.slug, th.id)
    commitAndPush(started)
    github.open(started.branch!)
    await getThreadReportCallbacks('s1')!.report({
      outcome: 'finished', summary: 'Opened PR #1.', did: '',
      done_when: [{ line: 'app.ts exports 2', met: true, how: 'read it' }, { line: 'A pull request is open', met: true, how: '#1' }],
    })
    sessions.end('s1', 'Opened PR #1.')
    await runner.settled()
    expect(get(project.slug, th.id).pr?.number).toBe(1)

    // The person presses Merge it: the base holds the change now, and the report speaks of the merge only
    await runner.prAction('ws', project.id, th.id, 'merge_it')
    sh(repo, ['merge', '-q', '--ff-only', started.branch!])
    sh(repo, ['push', '-q', 'origin', 'main'])
    sh(repo, ['fetch', '-q', 'origin'])
    github.prs[0]!.state = 'MERGED'
    await getThreadReportCallbacks('s1')!.report({
      outcome: 'finished', summary: 'Merged PR #1.', did: '',
      done_when: [{ line: 'Pull request #1 is merged', met: true, how: 'gh pr merge 1' }],
    })
    sessions.end('s1', 'Merged PR #1.')
    await runner.settled()
    const rec = get(project.slug, th.id)
    // The watcher is told at once (first of the new PR, then of its end): it says so and resolves the thread
    expect(toWatch).toEqual([th.id, th.id])
    expect(rec.lastReport?.report.summary).toBe('Merged PR #1.')
    expect(rec.lastReport?.report.appChecks).toBeUndefined()
    expect(rec.lastReport?.report.doneWhen.map(line => line.met)).toEqual([true, true, true])
    expect(rec.doneWhen.map((_, index) => threadLineMet(rec, index))).toEqual([true, true])
  })

  it('offers Create PR for a pushed branch with no PR, and opens it with the last report as the body', async () => {
    const project = createProject(root, { name: 'Shop', workingDirectory: repo })
    const th = add(project.slug, 'Fix logout')
    await runner.schedule('ws', project.id)
    const started = get(project.slug, th.id)
    // It commits in its turn: a thread that finishes with no change is resolved by itself at once
    // (committing after its turn only won a race against that, which slow git on Windows lost)
    writeFileSync(join(started.worktree!, 'app.ts'), 'export const a = 2\n')
    sh(started.worktree!, ['commit', '-qam', 'two'])
    sessions.end('s1', 'Logout works.')
    await runner.settled()
    expect(get(project.slug, th.id).pushed).toBeUndefined()
    expect(buttons(get(project.slug, th.id))).toEqual([])

    sh(started.worktree!, ['push', '-q', '-u', 'origin', started.branch!])
    await runner.refreshPr('ws', project.id, th.id)
    let rec = get(project.slug, th.id)
    expect(rec.pushed).toBe(true)
    expect(buttons(rec)).toEqual(['create_pr'])

    const { pr } = await runner.prAction('ws', project.id, th.id, 'create_pr')
    expect(pr).toMatchObject({ number: 1, state: 'open' })
    expect(github.prs[0]).toMatchObject({ headRefName: started.branch, baseRefName: 'main', title: 'Fix logout' })
    expect(github.prs[0]!.body).toBe('Logout works.\n\nOpened by Nexgile OpenCode from the thread "Fix logout".')
    rec = get(project.slug, th.id)
    expect(rec.pr?.number).toBe(1)
    expect(readProjectChat(root, project.slug).filter(e => e.kind === 'pr_card')).toEqual([expect.objectContaining({ number: 1, by: 'person' })])
    expect(buttons(rec)).toEqual(['merge_it', 'review_pr'])
  })

  it('asks gh nothing for a repository whose origin is a folder', async () => {
    sh(repo, ['remote', 'set-url', 'origin', join(dir, 'origin.git')])
    const project = createProject(root, { name: 'Shop', workingDirectory: repo })
    const th = add(project.slug, 'Local only')
    await runner.schedule('ws', project.id)
    sessions.end('s1')
    await runner.settled()
    expect(github.calls).toEqual([])
    expect(get(project.slug, th.id).pr).toBeUndefined()
  })
})

describe('ThreadGitHub', () => {
  it('reads the open PR of a branch, else the newest', async () => {
    const fake = new FakeGitHub()
    fake.open('b', { state: 'CLOSED' })
    fake.open('b', { state: 'MERGED' })
    const gh = new ThreadGitHub(fake.run)
    expect((await gh.prForBranch(dir, 'b'))?.number).toBe(2)
    fake.open('b')
    expect((await gh.prForBranch(dir, 'b'))?.number).toBe(3)
    expect(await gh.prForBranch(dir, 'none')).toBeUndefined()
    await expect(gh.prForBranch(dir, '--evil')).rejects.toThrow('not a branch name')
  })

  it('returns the open PR a branch has instead of opening a second', async () => {
    const fake = new FakeGitHub()
    fake.open('b')
    const pr = await new ThreadGitHub(fake.run).prCreate(dir, { head: 'b', base: 'main', title: 't', body: 'x' })
    expect(pr.number).toBe(1)
    expect(fake.prs).toHaveLength(1)
  })

  it('says what failed when gh is missing or refuses', async () => {
    const missing = new ThreadGitHub(async () => ({ code: null, stdout: '', stderr: 'spawn gh ENOENT', missing: true }))
    await expect(missing.prForBranch(dir, 'b')).rejects.toThrow('GitHub CLI (gh) is not installed')
    const refused = new ThreadGitHub(async () => ({ code: 1, stdout: '', stderr: 'HTTP 401: Bad credentials' }))
    await expect(refused.prForBranch(dir, 'b')).rejects.toThrow('HTTP 401')
  })

  it('maps checks, review and mergeability', () => {
    expect(checksOf([])).toBe('none')
    expect(checksOf([{ status: 'COMPLETED', conclusion: 'SUCCESS' }, { state: 'SUCCESS' }])).toBe('passing')
    expect(checksOf([{ status: 'IN_PROGRESS' }, { status: 'COMPLETED', conclusion: 'SUCCESS' }])).toBe('pending')
    expect(checksOf([{ status: 'IN_PROGRESS' }, { state: 'ERROR' }])).toBe('failing')
    // a check that was run again counts as it last ran
    const run = (conclusion: string, startedAt: string) => ({ name: 'drift', status: 'COMPLETED', conclusion, startedAt })
    expect(checksOf([run('FAILURE', '2026-11-10T10:00:00Z'), run('SUCCESS', '2026-11-10T11:00:00Z')])).toBe('passing')
    expect(checksOf([run('SUCCESS', '2026-11-10T10:00:00Z'), run('FAILURE', '2026-11-10T11:00:00Z')])).toBe('failing')
    expect(threadPrOf({ number: 3, url: 'https://github.com/a/b/pull/3', state: 'OPEN', isDraft: true, reviewDecision: 'APPROVED', mergeable: 'CONFLICTING', statusCheckRollup: null }, 'now'))
      .toEqual({ number: 3, url: 'https://github.com/a/b/pull/3', repo: 'a/b', state: 'draft', checks: 'none', review: 'approved', mergeable: 'conflicting', at: 'now' })
  })

  it('tells a hosted remote from a folder', () => {
    expect(isHostedRemote('https://github.com/a/b.git')).toBe(true)
    expect(isHostedRemote('git@github.com:a/b.git')).toBe(true)
    expect(isHostedRemote('github.com:a/b.git')).toBe(true)
    expect(isHostedRemote('ssh://git@ghe.example.com/a/b')).toBe(true)
    expect(isHostedRemote('/tmp/origin.git')).toBe(false)
    expect(isHostedRemote('file:///tmp/origin.git')).toBe(false)
    expect(isHostedRemote('C:\\repos\\origin.git')).toBe(false)
    expect(isHostedRemote('../origin.git')).toBe(false)
    expect(isHostedRemote('')).toBe(false)
  })
})

/**
 * RUN-19: a repository whose merge requests the host opens and merges (GitLab on the cloud runner): the thread only
 * pushes; its turn ending with the branch pushed opens the merge request; Merge it merges it in the app at the head it
 * reads then, and the thread is never asked to.
 */
describe('RUN-19: a host that opens the merge requests', () => {
  const MR_URL = (n: number) => `https://gitlab.example.com/acme/shop/-/merge_requests/${n}`

  /** GitLab as the runner's `ThreadGitLab` answers it, kept in memory; `git` runs for real. */
  class FakeHost implements ThreadGitHost {
    readonly mrs: Array<{ number: number; head: string; base?: string; title: string; body: string; state: 'open' | 'merged'; sha: string }> = []
    readonly calls: string[] = []
    readonly merged: Array<{ number: number; method: string; head: string; for?: readonly string[] }> = []
    squash = false
    private readonly gh = new ThreadGitHub(github.run)
    private record(n: (typeof this.mrs)[number]): ThreadPr {
      return { number: n.number, url: this.urlOf(n.number), repo: 'acme/shop', title: n.title, state: n.state, checks: 'none', review: 'none', at: new Date().toISOString() }
    }
    by: Exclude<RequestsBy, 'agent'> = 'gitlab'
    urlOf = MR_URL
    async requestsBy() {
      return this.by
    }
    async prForBranch(_cwd: string, branch: string) {
      this.calls.push(`prForBranch ${branch}`)
      const found = this.mrs.findLast(m => m.head === branch)
      return found && this.record(found)
    }
    async prCreate(_cwd: string, o: { head: string; base?: string; title: string; body: string }) {
      this.calls.push(`prCreate ${o.head}`)
      const made = { number: this.mrs.length + 1, head: o.head, base: o.base, title: o.title, body: o.body, state: 'open' as const, sha: sh(repo, ['rev-parse', `refs/remotes/origin/${o.head}`]) }
      this.mrs.push(made)
      return this.record(made)
    }
    branchOnRemote(cwd: string, branch: string) {
      return this.gh.branchOnRemote(cwd, branch)
    }
    async prBody(_cwd: string, pr: { number: number }) { return this.mrs[pr.number - 1]!.body }
    async prEditBody(_cwd: string, pr: { number: number }, body: string) {
      this.calls.push(`prEditBody ${pr.number}`)
      this.mrs[pr.number - 1]!.body = body
    }
    async prView(_cwd: string, pr: { number: number }) {
      this.calls.push(`prView ${pr.number}`)
      const m = this.mrs[pr.number - 1]!
      return { number: m.number, state: m.state === 'merged' ? 'MERGED' : 'OPEN', headRefOid: m.sha, url: this.urlOf(m.number) } as never
    }
    async prInlineComments() { return [] }
    async viewerLogin() { return 'group_10_bot' }
    async mergeMethod() {
      return this.squash ? 'squash' as const : 'merge' as const
    }
    async prMerge(_cwd: string, pr: { number: number }, o: { method: string; head: string }) {
      this.calls.push(`prMerge ${pr.number}`)
      const m = this.mrs[pr.number - 1]!
      if (o.head !== m.sha) throw new Error(`Merge request !${pr.number} was not merged: its branch changed after it was read, so it was left for the next read`)
      this.merged.push({ number: pr.number, ...o })
      m.state = 'merged'
    }
  }

  let host: FakeHost
  let hostRunner: ThreadRunner
  const found: string[] = []
  /** Each report as it was passed on (`onReport`): its outcome and the merge request the thread had by then. */
  const told: string[] = []
  /** What the check of a finished thread was asked, which says yes here; off unless a test turns it on. */
  let asked = ''
  const checks = { verify: false, secondOpinion: false }

  beforeEach(() => {
    sh(repo, ['remote', 'set-url', 'origin', 'https://gitlab.example.com/acme/shop.git'])
    sh(repo, ['config', `url.${join(dir, 'origin.git')}.insteadOf`, 'https://gitlab.example.com/acme/shop.git'])
    host = new FakeHost()
    found.length = 0
    told.length = 0
    checks.verify = false
    hostRunner = new ThreadRunner(
      {
        sessions: sessions.api,
        settings: () => ({ ...DEFAULT_THREADS_SETTINGS, maxAtOnce: 3 }),
        changed: () => {},
        isFolderTrusted: () => true,
        worktrees: new ThreadWorktrees({ base: join(dir, 'home', 'worktrees'), hooksBase: join(dir, 'home', 'thread-hooks') }),
        github: host,
        prFound: (_ws, _project, threadId) => { found.push(threadId) },
        checks: () => checks,
        ask: () => async ({ prompt }) => { asked = prompt; return '{"tool": "verdict", "ok": true}' },
        onReport: (_ws, _project, thread, report) => { told.push(`${report.outcome} with ${thread.pr ? `!${thread.pr.number}` : 'none'}`) },
      },
      (_ws, idOrSlug) => loadProject(root, idOrSlug) ?? loadProjectById(root, idOrSlug)!,
    )
  })

  it('passes the report on once the merge request is on the thread, so nobody asks the thread for one it cannot open', async () => {
    const project = createProject(root, { name: 'Shop', workingDirectory: repo })
    const th = add(project.slug, 'Fix login')
    await hostRunner.schedule('ws', project.id)
    commitAndPush(get(project.slug, th.id))
    const create = host.prCreate.bind(host)
    let open = () => {}
    const answered = new Promise<void>(resolve => { open = resolve })
    host.prCreate = async (cwd, o) => { await answered; return create(cwd, o) }
    await getThreadReportCallbacks('s1')!.report({ outcome: 'finished', summary: 'Login works again.', did: '' })
    sessions.end('s1', 'Login works again.')
    while (!host.calls.some(c => c.startsWith('prForBranch'))) await new Promise(resolve => setTimeout(resolve, 5))
    // The thread's own card says at once that it is done; who acts on the report hears of it with the merge request
    expect(get(project.slug, th.id).lastReport?.report.outcome).toBe('finished')
    expect(told).toEqual([])
    open()
    await hostRunner.settled()
    expect(told).toEqual(['finished with !1'])
  })

  /** The PR watcher of a program that has just started, over what is on the disk. */
  function restarted(project: { id: string }) {
    const resolve = (_ws: string, idOrSlug: string) => loadProject(root, idOrSlug) ?? loadProjectById(root, idOrSlug)!
    const next = new ThreadRunner({ sessions: sessions.api, settings: () => DEFAULT_THREADS_SETTINGS, changed: () => {}, isFolderTrusted: () => true, worktrees: new ThreadWorktrees({ base: join(dir, 'home', 'worktrees'), hooksBase: join(dir, 'home', 'thread-hooks') }), github: host }, resolve)
    return new ThreadPrWatcher({
      projects: () => [{ workspaceId: 'ws', projectId: project.id }], resolve, pollMinutes: () => 2,
      place: (p, thread) => next.prPlaceOf(p, thread), notifyThread: () => true, resolveThread: async () => {}, changed: () => {},
      lookUpPr: (ws, projectId, threadId) => next.lookUpMissedPr(ws, projectId, threadId),
    }, host, { setInterval: () => 1, clearInterval: () => {} })
  }
  async function reported(): Promise<{ project: ReturnType<typeof createProject>; id: string }> {
    const project = createProject(root, { name: 'Shop', workingDirectory: repo })
    const th = add(project.slug, 'Fix login')
    await hostRunner.schedule('ws', project.id)
    commitAndPush(get(project.slug, th.id))
    await getThreadReportCallbacks('s1')!.report({ outcome: 'finished', summary: 'Login works again.', did: '' })
    sessions.end('s1', 'Login works again.')
    return { project, id: th.id }
  }

  describe('what was done after the request was opened', () => {
    const OPENED = 'Opened by Nexgile OpenCode from the thread "Fix login".'
    /** The thread works once more: it pushes, or not, and reports. */
    async function works(slug: string, id: string, { a, says, outcome = 'finished' }: { a?: number; says: string; outcome?: string }): Promise<void> {
      hostRunner.tellFromApp('ws', slug, id, 'Somebody wrote something.')
      if (a !== undefined) commitAndPush(get(slug, id), a)
      await getThreadReportCallbacks('s1')!.report({ outcome, summary: says, did: '' } as never)
      sessions.end('s1', says)
      await hostRunner.settled()
      expect(get(slug, id).lastReport?.report.summary).toBe(says)
    }
    const edits = () => host.calls.filter(c => c.startsWith('prEditBody')).length

    it('stands in its description once it is pushed and reported, in its order, and each thing once', async () => {
      const { project, id } = await reported()
      await hostRunner.settled()
      expect(host.mrs[0]!.body).toBe(`Login works again.\n\n${OPENED}`)

      // a report about something that changed no code
      await works(project.slug, id, { says: 'The red check is not from this change.' })
      expect(edits()).toBe(0)
      // work that is not done yet
      await works(project.slug, id, { a: 3, says: 'It is pushed, and I cannot see it.', outcome: 'failed' })
      expect(edits()).toBe(0)
      await works(project.slug, id, { says: 'The button says "Sign in" now.' })
      expect(host.mrs[0]!.body).toBe(`Login works again.\n\nThe button says "Sign in" now.\n\n${OPENED}`)
      // somebody looks again
      await hostRunner.refreshPr('ws', project.id, id)
      expect(edits()).toBe(1)

      await works(project.slug, id, { a: 4, says: 'It is green, too.' })
      expect(host.mrs[0]!.body).toBe(`Login works again.\n\nThe button says "Sign in" now.\n\nIt is green, too.\n\n${OPENED}`)
    })

    it('comes again after a host that was away, and never where people wrote the description anew or the request has an end', async () => {
      const { project, id } = await reported()
      await hostRunner.settled()
      const edit = host.prEditBody.bind(host)
      host.prEditBody = async () => { throw new Error('HTTP 502') }
      await works(project.slug, id, { a: 3, says: 'The button says "Sign in" now.' })
      host.prEditBody = edit
      await hostRunner.refreshPr('ws', project.id, id)
      expect(host.mrs[0]!.body).toContain('\n\nThe button says "Sign in" now.\n\n')

      host.mrs[0]!.body = 'Please look at app.ts only.'
      await works(project.slug, id, { a: 4, says: 'It is green, too.' })
      expect(host.mrs[0]!.body).toBe('Please look at app.ts only.')

      host.mrs[0]!.body = `It is green, too.\n\n${OPENED}`
      host.mrs[0]!.state = 'merged'
      await works(project.slug, id, { a: 5, says: 'One more thing.' })
      expect(host.mrs[0]!.body).not.toContain('One more thing')
    })

    it('stands there too when a person opened it with Create PR, and for an installation that learns this with a request already open', async () => {
      const project = createProject(root, { name: 'Shop', workingDirectory: repo })
      updateProject(root, project.slug, { threadSettings: { landing: 'push_branch' } } as never)
      const th = add(project.slug, 'Fix login')
      await hostRunner.schedule('ws', project.id)
      commitAndPush(get(project.slug, th.id))
      await getThreadReportCallbacks('s1')!.report({ outcome: 'finished', summary: 'Login works again.', did: '' })
      sessions.end('s1', 'Login works again.')
      await hostRunner.settled()
      expect(host.mrs).toEqual([])
      await hostRunner.prAction('ws', project.id, th.id, 'create_pr')
      await works(project.slug, th.id, { a: 3, says: 'The button says "Sign in" now.' })
      expect(host.mrs[0]!.body).toBe(`Login works again.\n\nThe button says "Sign in" now.\n\n${OPENED}`)

      // nobody knows which work it speaks of: what comes from now on is added
      updateThreads(root, project.slug, threads => { threads.find(t => t.id === th.id)!.described = undefined })
      await hostRunner.refreshPr('ws', project.id, th.id)
      await works(project.slug, th.id, { a: 4, says: 'It is green, too.' })
      expect(host.mrs[0]!.body).toEndWith(`now.\n\nIt is green, too.\n\n${OPENED}`)
    })
  })

  for (const at of ['before it looked', 'while it looked', 'before the request was opened', 'after it was opened'] as const) {
    it(`killed after the report, ${at}: the next start finds or opens the request, once (PRQ-11)`, async () => {
      const real = { prForBranch: host.prForBranch.bind(host), branchOnRemote: host.branchOnRemote.bind(host), prCreate: host.prCreate.bind(host) }
      let isThere = () => {}
      const reached = new Promise<void>(resolve => { isThere = resolve })
      const never = () => { isThere(); return new Promise<never>(() => {}) }
      if (at === 'before it looked') host.prForBranch = never
      if (at === 'while it looked') host.branchOnRemote = never
      if (at === 'before the request was opened') host.prCreate = never
      if (at === 'after it was opened') host.prCreate = async (cwd, o) => { await real.prCreate(cwd, o); return never() }
      const { project, id } = await reported()
      await reached
      expect(get(project.slug, id)).toMatchObject({ prLookup: 0 })
      expect(get(project.slug, id).pr).toBeUndefined()

      Object.assign(host, real)
      const watcher = restarted(project)
      await watcher.tick()
      expect(get(project.slug, id).pr?.number).toBe(1)
      expect(get(project.slug, id).prLookup).toBeUndefined()
      const looked = host.calls.filter(c => c.startsWith('prForBranch')).length
      await watcher.tick()
      expect(host.calls.filter(c => c.startsWith('prForBranch'))).toHaveLength(looked)
      expect(host.mrs).toHaveLength(1)
      expect(readProjectChat(root, project.slug).filter(e => e.kind === 'pr_card')).toHaveLength(1)
    })
  }

  it('a host that is away when the thread reports is asked again, and not for ever (PRQ-11)', async () => {
    const find = host.prForBranch.bind(host)
    let asked = 0
    host.prForBranch = async () => { asked++; throw new Error('HTTP 502') }
    const { project, id } = await reported()
    await hostRunner.settled()
    expect(get(project.slug, id).prLookup).toBe(1)
    const watcher = restarted(project)
    await watcher.tick()
    expect(get(project.slug, id).prLookup).toBe(2)
    host.prForBranch = find
    await watcher.tick()
    expect(get(project.slug, id).pr?.number).toBe(1)
    expect(get(project.slug, id).prLookup).toBeUndefined()

    updateThreads(root, project.slug, threads => { const th = threads.find(t => t.id === id)!; th.pr = undefined; th.prLookup = 0 })
    host.prForBranch = async () => { asked++; throw new Error('HTTP 502') }
    asked = 0
    for (let i = 0; i < 30; i++) await watcher.tick()
    expect(asked).toBe(20)
  })

  it('shows what a request says, with the template it follows, for the requests of the thread alone (PRQ-11)', async () => {
    const project = createProject(root, { name: 'Shop', workingDirectory: repo })
    const th = add(project.slug, 'Fix login')
    await hostRunner.schedule('ws', project.id)
    commitAndPush(get(project.slug, th.id))
    await getThreadReportCallbacks('s1')!.report({ outcome: 'finished', summary: 'Login works again.', did: '' })
    sessions.end('s1', 'Login works again.')
    await hostRunner.settled()
    const read: string[] = []
    Object.assign(host, {
      prBody: async (_cwd: string, pr: { number: number }) => { read.push(`!${pr.number}`); return '## Summary\n\nOff once.' },
      prTemplate: async (_cwd: string, change: { title: string; head?: string }) => { read.push(`${change.title} of ${change.head}`); return { text: '## Summary\n', from: 'Default.md' } },
    })
    expect(await hostRunner.prText('ws', project.id, th.id, { number: 1 })).toEqual({ text: '## Summary\n\nOff once.', template: 'Default.md' })
    expect(read).toEqual(['!1', `Fix login of ${get(project.slug, th.id).branch}`])
    await expect(hostRunner.prText('ws', project.id, th.id, { number: 2 })).rejects.toThrow('no longer on this card')
    await expect(hostRunner.prText('ws', project.id, th.id, { number: 1, folder: '/elsewhere' })).rejects.toThrow('no longer on this card')
    await expect(hostRunner.prText('ws', project.id, 'th_none', { number: 1 })).rejects.toThrow()
    expect(read).toHaveLength(2)
  })

  it('Fix CI brings the lines around each failure for that turn, once, and the card and the tool show them (PRQ-8)', async () => {
    const project = createProject(root, { name: 'Shop', workingDirectory: repo })
    const th = add(project.slug, 'Fix login')
    await hostRunner.schedule('ws', project.id)
    commitAndPush(get(project.slug, th.id))
    await getThreadReportCallbacks('s1')!.report({ outcome: 'finished', summary: 'Login works again.', did: '' })
    sessions.end('s1', 'Login works again.')
    await hostRunner.settled()
    const url = 'https://gitlab.example.com/acme/shop/-/jobs/41'
    updateThreads(root, project.slug, threads => { threads.find(x => x.id === th.id)!.pr!.checks = 'failing' })
    let reads = 0
    Object.assign(host, {
      prJobs: async () => {
        reads++
        await new Promise(resolve => setTimeout(resolve, 20))
        return { jobs: [{ id: '41', name: 'unit', stage: 'test', state: 'failed', hasLog: true, url }, { id: '42', name: 'lint', state: 'passed', hasLog: true }] }
      },
      prJobLog: async () => ({ part: { text: '✗ login keeps the session', lines: 1, isWhole: true }, tests: [] }),
    })

    expect(await hostRunner.prJobLog('ws', project.id, th.id, { number: 1, name: 'test / unit', url })).toMatchObject({ text: '✗ login keeps the session', failures: [0] })
    await expect(hostRunner.prJobLog('ws', project.id, th.id, { number: 2, name: 'test / unit', url })).rejects.toThrow('no longer on this card')
    await expect(hostRunner.prJobLog('ws', project.id, th.id, { number: 1, name: 'test / unit', url, folder: '/elsewhere' })).rejects.toThrow('no longer on this card')
    expect((await getThreadReportCallbacks('s1')!.failedChecks!({ job: '41' })).message).toContain('✗ login keeps the session')

    const before = sessions.sent.get('s1')!.length
    await Promise.all([hostRunner.prAction('ws', project.id, th.id, 'fix_ci'), hostRunner.prAction('ws', project.id, th.id, 'fix_ci')])
    expect(sessions.sent.get('s1')!.slice(before)).toEqual(['Fix the failing pipeline of merge request !1: read why each job failed (the tool `failed_checks`), fix the cause, run what failed again here where you can, and push.'])
    const note = sessions.options.get('s1')!.at(-1)!.turnNote!
    expect(note).toContain('test / unit (job 41):\n<log of="GitLab">\n✗ login keeps the session\n</log>')
    expect(reads).toBeGreaterThan(2)
  })

  it('tells the check of a finished thread that the app opens the merge request after it, once the branch is pushed', async () => {
    asked = ''
    checks.verify = true
    const project = createProject(root, { name: 'Shop', workingDirectory: repo })
    const th = add(project.slug, 'Fix login', { doneWhen: ['A merge request is open for the branch'] })
    await hostRunner.schedule('ws', project.id)
    commitAndPush(get(project.slug, th.id))
    await getThreadReportCallbacks('s1')!.report({ outcome: 'finished', summary: 'Login works again.', did: '' })
    sessions.end('s1', 'Login works again.')
    while (told.length === 0) await new Promise(resolve => setTimeout(resolve, 5))
    expect(asked).toContain('the app opens the pull request (or merge request) from the pushed branch right after this check')
    expect(told).toEqual(['finished with !1'])
  })

  it('a report of a thread that did not finish, or that pushed nothing, is passed on without a merge request', async () => {
    const project = createProject(root, { name: 'Shop', workingDirectory: repo })
    add(project.slug, 'Look at the login')
    await hostRunner.schedule('ws', project.id)
    await getThreadReportCallbacks('s1')!.report({ outcome: 'blocked', summary: 'No access.', did: '' })
    sessions.end('s1', 'No access.')
    expect(told).toEqual(['blocked with none'])
    await hostRunner.settled()
    sessions.end('s1', 'Nothing to change.')
    await hostRunner.settled()
    expect(told).toHaveLength(2)
    expect(told[1]).toMatch(/ with none$/)
    expect(host.mrs).toEqual([])
  })

  it('tells the thread to push only; its turn ending pushed opens the merge request once, titled after the task with its report', async () => {
    const project = createProject(root, { name: 'Shop', workingDirectory: repo })
    const th = add(project.slug, 'Fix login')
    await hostRunner.schedule('ws', project.id)
    const first = sessions.sent.get('s1')![0]!
    expect(first).toContain('You do not open, edit or merge it yourself: there is no `gh` or `glab` for it here')
    expect(first).toContain('the merge request is opened from it, titled after your task')
    expect(first).not.toContain('gh pr create')
    const started = get(project.slug, th.id)
    commitAndPush(started)
    await getThreadReportCallbacks('s1')!.report({ outcome: 'finished', summary: 'Login works again.', did: '' })
    sessions.end('s1', 'Login works again.')
    await hostRunner.settled()

    const rec = get(project.slug, th.id)
    expect(host.mrs).toEqual([expect.objectContaining({ number: 1, head: started.branch, title: 'Fix login', state: 'open' })])
    expect(host.mrs[0]!.body).toContain('Login works again.')
    expect(rec.pr).toMatchObject({ number: 1, url: MR_URL(1), state: 'open' })
    expect(readProjectChat(root, project.slug).filter(e => e.kind === 'pr_card')).toEqual([expect.objectContaining({ number: 1, url: MR_URL(1) })])
    expect(buttons(rec)).toEqual(['merge_it', 'review_pr'])
    // Read again: the open one is found, none opened twice
    await hostRunner.refreshPr('ws', project.id, th.id)
    expect(host.calls.filter(c => c.startsWith('prCreate'))).toHaveLength(1)
  })

  it('a branch not pushed opens nothing; a landing other than "Open a pull request" waits for Create PR', async () => {
    const project = createProject(root, { name: 'Shop', workingDirectory: repo })
    updateProject(root, project.slug, { threadSettings: { landing: 'push_branch' } } as never)
    const th = add(project.slug, 'Fix logout')
    await hostRunner.schedule('ws', project.id)
    expect(sessions.sent.get('s1')![0]!).toContain('The person opens a merge request from it with Create PR on your card.')
    const started = get(project.slug, th.id)
    writeFileSync(join(started.worktree!, 'app.ts'), 'export const a = 3\n')
    sh(started.worktree!, ['commit', '-qam', 'three'])
    sessions.end('s1', 'Done.')
    await hostRunner.settled()
    expect(host.mrs).toEqual([])
    sh(started.worktree!, ['push', '-q', '-u', 'origin', started.branch!])
    await hostRunner.refreshPr('ws', project.id, th.id)
    expect(host.mrs).toEqual([])
    expect(buttons(get(project.slug, th.id))).toEqual(['create_pr'])
    await hostRunner.prAction('ws', project.id, th.id, 'create_pr')
    expect(host.mrs).toEqual([expect.objectContaining({ number: 1, head: started.branch, base: 'main' })])
  })

  it('a run started with "Open a pull request when done" gets it, also where the project waits for Create PR', async () => {
    const project = createProject(root, { name: 'Shop', workingDirectory: repo })
    updateProject(root, project.slug, { threadSettings: { landing: 'push_branch' } } as never)
    const th = add(project.slug, 'Fix logout', { opensPullRequest: true })
    await hostRunner.schedule('ws', project.id)
    commitAndPush(get(project.slug, th.id))
    sessions.end('s1', 'Logout works.')
    await hostRunner.settled()
    expect(host.mrs).toEqual([expect.objectContaining({ number: 1, head: get(project.slug, th.id).branch, state: 'open' })])
  })

  it('Merge it merges in the app at the head read then, with the project\'s method; the thread is not asked', async () => {
    const project = createProject(root, { name: 'Shop', workingDirectory: repo })
    const th = add(project.slug, 'Fix search')
    await hostRunner.schedule('ws', project.id)
    commitAndPush(get(project.slug, th.id))
    sessions.end('s1', 'Search works.')
    await hostRunner.settled()
    const sentBefore = sessions.sent.get('s1')!.length
    host.squash = true

    expect(await hostRunner.prAction('ws', project.id, th.id, 'merge_it')).toEqual({})
    expect(host.merged).toEqual([{ number: 1, method: 'squash', head: host.mrs[0]!.sha }])
    expect(sessions.sent.get('s1')!.length).toBe(sentBefore)
    expect(get(project.slug, th.id).pr?.state).toBe('merged')
    expect(found).toContain(th.id)
  })

  it('RPO-3.3: pull requests of Azure DevOps the same way, in its words', async () => {
    host.by = 'azure_devops'
    host.urlOf = n => `https://dev.azure.com/contoso/Order%20shop/_git/web/pullrequest/${n}`
    const project = createProject(root, { name: 'Shop', workingDirectory: repo })
    const th = add(project.slug, 'Fix returns')
    await hostRunner.schedule('ws', project.id)
    const first = sessions.sent.get('s1')![0]!
    expect(first).toContain('the pull request is opened from it, titled after your task')
    expect(first).toContain('there is no `gh` or `az` for it here')
    expect(first).not.toMatch(/merge request|GitLab/)
    commitAndPush(get(project.slug, th.id))
    sessions.end('s1', 'Returns work.')
    await hostRunner.settled()
    expect(get(project.slug, th.id).pr).toMatchObject({ number: 1, url: host.urlOf(1), state: 'open' })
    const sha = host.mrs[0]!.sha
    host.mrs[0]!.sha = ''
    await expect(hostRunner.prAction('ws', project.id, th.id, 'merge_it')).rejects.toThrow('Pull request !1 could not be read, so it was not merged.')
    host.mrs[0]!.sha = sha
    await hostRunner.prAction('ws', project.id, th.id, 'merge_it', 'mia')
    // whoever pressed it goes along: where people do only what they may at the Git host, the host is asked about them (CTL-5)
    expect(host.merged).toEqual([{ number: 1, method: 'merge', head: sha, for: ['mia'] }])
  })

  it('RPO-4: pull requests of Bitbucket the same way, in its words', async () => {
    host.by = 'bitbucket'
    host.urlOf = n => `https://bitbucket.org/contoso/shop/pull-requests/${n}`
    const project = createProject(root, { name: 'Shop', workingDirectory: repo })
    const th = add(project.slug, 'Fix returns')
    await hostRunner.schedule('ws', project.id)
    const first = sessions.sent.get('s1')![0]!
    expect(first).toContain("on this repository's Bitbucket")
    expect(first).not.toMatch(/merge request|GitLab|Azure/)
    commitAndPush(get(project.slug, th.id))
    sessions.end('s1', 'Returns work.')
    await hostRunner.settled()
    expect(get(project.slug, th.id).pr).toMatchObject({ number: 1, url: host.urlOf(1), state: 'open' })
    const sha = host.mrs[0]!.sha
    host.mrs[0]!.sha = ''
    await expect(hostRunner.prAction('ws', project.id, th.id, 'merge_it')).rejects.toThrow('Pull request #1 could not be read, so it was not merged.')
    host.mrs[0]!.sha = sha
    await hostRunner.prAction('ws', project.id, th.id, 'merge_it')
    expect(host.merged).toEqual([{ number: 1, method: 'merge', head: sha }])
  })

  it('RPO-17: in a read-only copy the thread is told that it cannot push and why; its commits stay in the workspace, and nothing is opened', async () => {
    host.by = 'none'
    host.branchOnRemote = async () => false
    const project = createProject(root, { name: 'Shop', workingDirectory: repo })
    const th = add(project.slug, 'Fix returns')
    await hostRunner.schedule('ws', project.id)
    const first = sessions.sent.get('s1')![0]!
    expect(first).toContain(READ_ONLY_COPY_REASON)
    expect(first).toContain('Do not run `git push`')
    expect(first).toContain(`git format-patch --stdout <the commit you started from>..${get(project.slug, th.id).branch}`)
    expect(first.trimEnd().split('\n').at(-1)).toContain(READ_ONLY_COPY_REASON)
    expect(first).not.toMatch(/gh pr create|merge request|Create PR/)
    const started = get(project.slug, th.id)
    writeFileSync(join(started.worktree!, 'app.ts'), 'export const a = 3\n')
    sh(started.worktree!, ['commit', '-qam', 'three'])
    await getThreadReportCallbacks('s1')!.report({ outcome: 'finished', summary: 'Returns work.', did: '' })
    sessions.end('s1', 'Returns work.')
    await hostRunner.settled()
    await hostRunner.refreshPr('ws', project.id, th.id)
    const rec = get(project.slug, th.id)
    expect([rec.pr, host.mrs, buttons(rec)]).toEqual([undefined, [], []])
    expect(readProjectChat(root, project.slug).filter(e => e.kind === 'pr_card')).toEqual([])
    expect(host.calls.filter(c => c.startsWith('prCreate'))).toEqual([])
  })

  it('a push after the read: the merge is refused with the reason, nothing is merged', async () => {
    const project = createProject(root, { name: 'Shop', workingDirectory: repo })
    const th = add(project.slug, 'Fix cart')
    await hostRunner.schedule('ws', project.id)
    commitAndPush(get(project.slug, th.id))
    sessions.end('s1', 'Cart works.')
    await hostRunner.settled()
    // Someone pushes after the view is read: the fake's head moves between prView and prMerge
    const view = host.prView.bind(host)
    host.prView = async (cwd, pr) => {
      const v = await view(cwd, pr)
      host.mrs[0]!.sha = 'f'.repeat(40)
      return v
    }
    await expect(hostRunner.prAction('ws', project.id, th.id, 'merge_it')).rejects.toThrow('Merge request !1 was not merged: its branch changed after it was read')
    expect(host.merged).toEqual([])
    expect(get(project.slug, th.id).pr?.state).toBe('open')
  })

  it('the other buttons ask the thread in merge request words, never with gh', async () => {
    const project = createProject(root, { name: 'Shop', workingDirectory: repo })
    const th = add(project.slug, 'Fix filters')
    await hostRunner.schedule('ws', project.id)
    commitAndPush(get(project.slug, th.id))
    sessions.end('s1', 'Filters work.')
    await hostRunner.settled()
    // Fix CI is shown only for failing checks: the record says so
    updateThreads(root, project.slug, threads => {
      const t = threads.find(x => x.id === th.id)!
      t.pr = { ...t.pr!, checks: 'failing' }
    })
    await hostRunner.prAction('ws', project.id, th.id, 'fix_ci')
    const last = sessions.sent.get('s1')!.at(-1)!
    expect(last).toContain('merge request !1')
    expect(last).not.toContain('gh ')
  })
})
