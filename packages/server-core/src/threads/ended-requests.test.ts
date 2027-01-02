/**
 * #2305: a person merges or closes a thread's pull request by hand, and the thread gets more work, or has some at that moment.
 * Real Git repositories and the PR watcher; only the host is made up. As every host, it keeps the last commit of a request that has ended.
 */
import { afterEach, beforeEach, describe, expect, it, setDefaultTimeout } from 'bun:test'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { forgetThreadSessions, getThreadReportCallbacks } from '@nexgile/shared/agent'
import { createProject, loadProject, loadProjectById, updateProject } from '@nexgile/shared/projects'
import type { CreateSessionOptions, SendMessageOptions } from '@nexgile/shared/protocol'
import { appendProjectChatEntry, newThreadsId, readProjectChat, readThreadsIndex, updateThreads, type ThreadRecord } from '@nexgile/shared/threads'
import { laterWork } from '@nexgile/shared/threads/ended-requests'
import { threadPrButtons, type RequestsBy } from '@nexgile/shared/threads/pull-requests'
import { DEFAULT_THREADS_SETTINGS } from '@nexgile/shared/threads/settings'
import { threadState } from '@nexgile/shared/threads/state'
import type { ThreadPr } from '@nexgile/shared/threads/types'
import type { SessionCompletionEvent } from '../sessions/SessionManager'
import { ThreadGitHub } from './github'
import type { ThreadGitHost } from './git-host'
import { ThreadPrWatcher } from './pr-watcher'
import { ThreadRunner, type ThreadRunnerSessions } from './runner'
import { ThreadWorktrees } from './worktrees'

setDefaultTimeout(60_000)

const sh = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim()

interface Request { number: number; head: string; base: string; title: string; body: string; state: 'open' | 'merged' | 'closed'; sha: string }

const ADDRESS = {
  agent: { origin: 'https://github.com/acme/shop.git', url: (n: number) => `https://github.com/acme/shop/pull/${n}` },
  gitlab: { origin: 'https://gitlab.example.com/acme/shop.git', url: (n: number) => `https://gitlab.example.com/acme/shop/-/merge_requests/${n}` },
  azure_devops: { origin: 'https://dev.azure.com/acme/web/_git/shop', url: (n: number) => `https://dev.azure.com/acme/web/_git/shop/pullrequest/${n}` },
  bitbucket: { origin: 'https://bitbucket.org/acme/shop.git', url: (n: number) => `https://bitbucket.org/acme/shop/pull-requests/${n}` },
} as const

let dir: string
let bare: string
let repo: string
let root: string
let slug: string
let projectId: string

class Host implements ThreadGitHost {
  readonly requests: Request[] = []
  /** How often `prView` fails before it answers, and whether nothing answers. */
  away = 0
  isDown = false
  private readonly git = new ThreadGitHub(async (_command, args, { cwd }) => ({ code: 0, stdout: execFileSync('git', [...args], { cwd, encoding: 'utf8' }), stderr: '' }))
  constructor(readonly by: Exclude<RequestsBy, 'none'>) {}
  private tip(branch: string): string | undefined {
    try { return sh(bare, 'rev-parse', '--verify', '--quiet', `refs/heads/${branch}`) } catch { return undefined }
  }
  /** An open request follows its branch; one that has ended stays as it was. */
  private seen(one: Request): Request {
    if (one.state === 'open') one.sha = this.tip(one.head) ?? one.sha
    return one
  }
  private record(one: Request): ThreadPr {
    return { number: one.number, url: ADDRESS[this.by].url(one.number), repo: 'acme/shop', title: one.title, state: one.state, checks: 'none', review: 'none', at: new Date().toISOString() }
  }
  async requestsBy() { return this.by }
  async prForBranch(_cwd: string, branch: string) {
    if (this.isDown) throw new Error('The host is down.')
    const of = this.requests.filter(one => one.head === branch).map(one => this.seen(one))
    const found = of.find(one => one.state === 'open') ?? of.at(-1)
    return found && this.record(found)
  }
  open(head: string, title: string, body = '', base = 'main'): Request {
    const made: Request = { number: this.requests.length + 1, head, base, title, body, state: 'open', sha: this.tip(head)! }
    this.requests.push(made)
    return made
  }
  async prCreate(_cwd: string, o: { head: string; base?: string; title: string; body: string }) { return this.record(this.open(o.head, o.title, o.body, o.base)) }
  async branchOnRemote(_cwd: string, branch: string) { if (this.isDown) throw new Error('The host is down.'); return !!this.tip(branch) }
  async prBody(_cwd: string, pr: { number: number }) { return this.requests[pr.number - 1]!.body }
  async prEditBody(_cwd: string, pr: { number: number }, body: string) { this.requests[pr.number - 1]!.body = body }
  async prView(_cwd: string, pr: { number: number }) {
    if (this.away > 0) { this.away--; throw new Error('The host is busy.') }
    const one = this.seen(this.requests[pr.number - 1]!)
    return { number: one.number, title: one.title, state: one.state.toUpperCase(), isDraft: false, mergeable: 'MERGEABLE', headRefOid: one.sha, baseRefName: one.base, url: ADDRESS[this.by].url(one.number), statusCheckRollup: [], reviews: [], comments: [] } as never
  }
  async prInlineComments() { return [] }
  async viewerLogin() { return 'acme-bot' }
  async mergeMethod() { return 'squash' as const }
  async prMerge() { throw new Error('Nobody asks the app to merge here.') }
  /** A person merges it at the host, as most companies have it: one new commit, and the branch goes. */
  merge(number: number, { keepsBranch = false } = {}): void {
    const one = this.seen(this.requests[number - 1]!)
    const desk = join(dir, `desk-${number}`)
    execFileSync('git', ['clone', '-q', bare, desk])
    sh(desk, 'config', 'user.email', 'lead@example.com')
    sh(desk, 'config', 'user.name', 'Lead')
    sh(desk, 'merge', '--squash', `origin/${one.head}`)
    sh(desk, 'commit', '-qm', `${one.title} (#${number})`)
    sh(desk, 'push', '-q', 'origin', 'HEAD:main', ...(keepsBranch ? [] : [`:${one.head}`]))
    one.state = 'merged'
  }
  close(number: number): void { this.seen(this.requests[number - 1]!).state = 'closed' }
}

class FakeSessions {
  readonly sent = new Map<string, Array<{ text: string; options?: SendMessageOptions }>>()
  private readonly complete = new Set<(evt: SessionCompletionEvent) => void>()
  private count = 0
  readonly api = {
    createSession: async (_ws: string, _options?: CreateSessionOptions) => ({ id: `s${++this.count}` }) as never,
    sendMessage: async (sessionId: string, text: string, _a?: unknown, _f?: unknown, options?: SendMessageOptions) => {
      this.sent.set(sessionId, [...(this.sent.get(sessionId) ?? []), { text, ...(options ? { options } : {}) }])
    },
    onSessionComplete: (listener: (evt: SessionCompletionEvent) => void) => {
      this.complete.add(listener)
      return () => { this.complete.delete(listener) }
    },
    onSessionActivity: () => () => {},
    cancelProcessing: async () => {},
    isWaitingForPerson: () => false,
  } as unknown as ThreadRunnerSessions
  end(sessionId: string, finalText = 'Done.') { for (const l of [...this.complete]) l({ sessionId, workspaceId: 'ws', reason: 'complete', finalText }) }
}

let host: Host
let sessions: FakeSessions
let runner: ThreadRunner
let watcher: ThreadPrWatcher
let polls: Promise<unknown>[]

function begin(by: Exclude<RequestsBy, 'none'>, settings: Record<string, unknown> = {}) {
  sh(repo, 'config', `url.${bare}.insteadOf`, ADDRESS[by].origin)
  sh(repo, 'remote', 'add', 'origin', ADDRESS[by].origin)
  sh(repo, 'push', '-q', '-u', 'origin', 'main')
  sh(repo, 'remote', 'set-head', 'origin', 'main')
  const project = createProject(root, { name: 'Shop', workingDirectory: repo })
  slug = project.slug
  projectId = project.id
  if (Object.keys(settings).length) updateProject(root, slug, { threadSettings: settings } as never)
  host = new Host(by)
  const resolve = (_ws: string, idOrSlug: string) => loadProject(root, idOrSlug) ?? loadProjectById(root, idOrSlug)!
  runner = new ThreadRunner({
    sessions: sessions.api,
    settings: () => ({ ...DEFAULT_THREADS_SETTINGS, maxAtOnce: 3 }),
    changed: () => {},
    isFolderTrusted: () => true,
    worktrees: new ThreadWorktrees({ base: join(dir, 'home', 'worktrees'), hooksBase: join(dir, 'home', 'thread-hooks') }),
    github: host,
    checks: () => ({ verify: false, secondOpinion: false }),
    prFound: (ws, _project, threadId) => { polls.push(watcher.poll(ws, projectId, threadId)) },
  }, resolve)
  watcher = new ThreadPrWatcher({
    projects: () => [{ workspaceId: 'ws', projectId }],
    resolve,
    pollMinutes: () => 2,
    place: (p, thread) => runner.prPlaceOf(p, thread),
    notifyThread: (ws, pid, tid, text) => runner.notifyFromGitHub(ws, pid, tid, text),
    notifyFromApp: (ws, pid, tid, text) => runner.tellFromApp(ws, pid, tid, text),
    turnStarted: tid => runner.turnStarted(tid),
    resolveThread: (ws, pid, tid) => runner.resolveThread(ws, pid, tid, 'coordinator'),
    endMergeGrant: thread => runner.endMergeGrant(thread.sessionId),
    lookUpPr: (ws, pid, tid) => runner.lookUpMissedPr(ws, pid, tid),
    lookForLater: (ws, pid, tid, target) => runner.lookForLater(ws, pid, tid, target),
    changed: () => {},
  }, host, { setInterval: () => 1, clearInterval: () => {} })
}

const rest = async () => {
  for (let i = 0; i < 3; i++) {
    await runner.settled()
    await Promise.all(polls.splice(0))
  }
}
const poll = async (id: string) => { await watcher.poll('ws', projectId, id); await rest() }
const get = (id: string) => readThreadsIndex(root, slug).threads.find(t => t.id === id)!
const news = () => readProjectChat(root, slug).flatMap(e => e.kind === 'event' && e.event === 'pr_watch' ? [e.news] : []).filter(one => one !== 'ready')
const cards = () => readProjectChat(root, slug).flatMap(e => e.kind === 'pr_card' ? [e.number] : [])
const buttons = (th: ThreadRecord) => threadPrButtons({ state: threadState(th), pr: th.pr, branch: th.branch, pushed: th.pushed, later: laterWork(th) })
/** What the thread heard with its newest message: the words, and the note that goes with them. */
const heard = (id: string) => { const last = sessions.sent.get(get(id).sessionId!)!.at(-1)!; return `${last.text}\n${last.options?.turnNote ?? ''}` }
const count = (id: string) => sessions.sent.get(get(id).sessionId!)!.length

function work(id: string, file: string, { pushes = true } = {}): void {
  const at = get(id).worktree!
  writeFileSync(join(at, file), `export const from = '${file}'\n`)
  sh(at, 'add', '.')
  sh(at, 'commit', '-qm', `Add ${file}`)
  if (pushes) sh(at, 'push', '-q', '-u', 'origin', get(id).branch!)
}

/** What a thread does that was told of the merge: it brings the base in first. */
function bringMainIn(id: string): void {
  const at = get(id).worktree!
  sh(at, 'fetch', '-q', 'origin', 'main')
  sh(at, 'merge', '-q', '--no-edit', 'origin/main')
}

/** A thread that pushed `login.ts`, whose request !1 is open, and which reported. */
async function withRequest(title = 'Add the login'): Promise<string> {
  const th: ThreadRecord = { id: newThreadsId('thr'), title, task: `Do: ${title}`, createdAt: new Date().toISOString(), folder: repo, isolation: 'worktree', waitsFor: [], doneWhen: [], labels: [] } as never
  updateThreads(root, slug, threads => { threads.push(th) })
  appendProjectChatEntry(root, slug, { id: newThreadsId('msg'), at: th.createdAt, kind: 'thread_card', threadId: th.id, title })
  await runner.schedule('ws', projectId)
  await rest()
  work(th.id, 'login.ts')
  if (host.by === 'agent') host.open(get(th.id).branch!, title)
  await finish(th.id)
  expect(get(th.id).pr).toMatchObject({ number: 1, state: 'open' })
  return th.id
}
/** Its turn ends with this report. */
const finish = async (id: string) => {
  const { sessionId } = get(id)
  await getThreadReportCallbacks(sessionId!)!.report({ outcome: 'finished', summary: 'It is done.', asked: 'The work', did: 'The work' } as never)
  sessions.end(sessionId!)
  await rest()
}
/** Resolves once the thread has read what `send` says: its worktree may come back first. */
const read = async (id: string, send: () => unknown) => {
  const before = count(id)
  await send()
  while (count(id) === before) await Bun.sleep(5)
  await rest()
}
const say = (id: string, text: string) => read(id, () => runner.sendFromPerson('ws', projectId, id, text))
const sayByCoordinator = (id: string, text: string) => read(id, () => runner.messageThread('ws', projectId, id, text))

beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), 'ended-')))
  bare = join(dir, 'origin.git')
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', bare])
  repo = join(dir, 'shop')
  mkdirSync(repo)
  sh(repo, 'init', '-q', '-b', 'main')
  sh(repo, 'config', 'user.email', 'dev@example.com')
  sh(repo, 'config', 'user.name', 'Dev')
  sh(repo, 'config', 'core.autocrlf', 'false')
  writeFileSync(join(repo, 'app.ts'), 'export const a = 1\n')
  sh(repo, 'add', '.')
  sh(repo, 'commit', '-qm', 'init')
  root = join(dir, 'workspace')
  sessions = new FakeSessions()
  polls = []
})

afterEach(() => {
  forgetThreadSessions()
  rmSync(dir, { recursive: true, force: true })
})

describe('more work after the merge', () => {
  for (const by of ['gitlab', 'azure_devops', 'bitbucket'] as const) {
    it(`${by}: the app opens a second request for it, with what is new alone`, async () => {
      begin(by)
      const id = await withRequest()
      host.merge(1)
      await poll(id)
      expect(get(id)).toMatchObject({ resolvedBy: 'coordinator', pr: { number: 1, state: 'merged' } })

      await say(id, 'And now the logout, please.')
      expect(heard(id)).toContain('request')
      expect(heard(id)).toContain('was merged into `main`')
      expect(heard(id)).toContain('is opened from it when your turn ends')
      bringMainIn(id)
      work(id, 'logout.ts')
      await finish(id)

      expect(host.requests.map(({ number, title, state }) => [number, title, state])).toEqual([[1, 'Add the login', 'merged'], [2, 'Add logout.ts', 'open']])
      expect(get(id)).toMatchObject({ pr: { number: 2, state: 'open' } })
      expect(get(id).resolvedAt).toBeUndefined()
      expect(cards()).toEqual([1, 2])
      // what its reviewer sees: the new file, and not the one that is in already
      expect(sh(bare, 'diff', '--name-only', `main...${get(id).branch!}`)).toBe('logout.ts')

      // merged too: nothing is left
      host.merge(2)
      await poll(id)
      expect(get(id).resolvedBy).toBe('coordinator')
      expect(news()).toEqual(['merged', 'merged'])
    })
  }

  it('GitHub: the agent is told with the next message, once, and opens the second one itself', async () => {
    begin('agent')
    const id = await withRequest()
    host.merge(1)
    await poll(id)
    await say(id, 'And now the logout, please.')
    expect(heard(id)).toContain('And now the logout, please.')
    expect(heard(id)).toContain('Pull request #1, which is yours, was merged into `main`.')
    expect(heard(id)).toContain('merge `origin/main` into your branch')
    bringMainIn(id)
    work(id, 'logout.ts')
    host.open(get(id).branch!, 'Add the logout')
    await finish(id)
    expect(get(id)).toMatchObject({ pr: { number: 2, state: 'open' } })
    await say(id, 'Thanks. Rename it, please.')
    expect(heard(id)).not.toContain('was merged')
  })

  it('an answer without a change opens nothing, and the thread stays open for whoever asked', async () => {
    begin('gitlab')
    const id = await withRequest()
    host.merge(1)
    await poll(id)
    await say(id, 'How do I use it?')
    await finish(id)
    expect(host.requests).toHaveLength(1)
    expect(get(id).resolvedAt).toBeUndefined()
    expect(buttons(get(id))).toEqual(['review_pr'])

    // the host tells of the merge a second time, as it does when it got no answer
    await poll(id)
    await poll(id)
    expect(get(id).resolvedAt).toBeUndefined()
    expect(news()).toEqual(['merged'])
  })

  it('where a request is opened only when asked, the card has Create PR for what was pushed since', async () => {
    {
      begin('gitlab', { landing: 'push_branch' })
      const th = newThreadsId('thr')
      updateThreads(root, slug, threads => { threads.push({ id: th, title: 'Add the login', task: 'x', createdAt: new Date().toISOString(), folder: repo, isolation: 'worktree', waitsFor: [], doneWhen: [], labels: [] } as never) })
      await runner.schedule('ws', projectId)
      await rest()
      work(th, 'login.ts')
      await finish(th)
      expect(buttons(get(th))).toEqual(['create_pr'])
      await runner.prAction('ws', projectId, th, 'create_pr')
      host.merge(1)
      await poll(th)
      await say(th, 'And the logout.')
      expect(heard(th)).toContain('with Create PR on your card')
      work(th, 'logout.ts')
      await finish(th)
      expect(host.requests).toHaveLength(1)
      expect(get(th).pr?.number).toBe(1)
      expect(buttons(get(th))).toEqual(['create_pr', 'review_pr'])
      await runner.prAction('ws', projectId, th, 'create_pr')
      await rest()
      expect(get(th).pr).toMatchObject({ number: 2, state: 'open' })
      expect(buttons(get(th))).not.toContain('create_pr')
    }
  })
})

describe('merged while the thread works', () => {
  it('it stays open, is told at once, and its later commits get a request', async () => {
    begin('gitlab')
    const id = await withRequest()
    await say(id, 'And now the logout, please.')
    host.merge(1)
    await poll(id)
    expect(threadState(get(id))).toBe('working')
    expect(heard(id)).toContain('Merge request !1, which is yours, was merged into `main` while you work.')
    expect(news()).toEqual(['merged_goes_on'])
    bringMainIn(id)
    work(id, 'logout.ts')
    await finish(id)
    expect(get(id)).toMatchObject({ pr: { number: 2, state: 'open' } })
    expect(get(id).resolvedAt).toBeUndefined()
    expect(news()).toEqual(['merged_goes_on'])
  })

  it('with nothing that came later it is resolved after its turn', async () => {
    begin('gitlab')
    const id = await withRequest()
    // not the person's words, which would want more of it: the coordinator's
    await sayByCoordinator(id, 'Look at the last comment.')
    host.merge(1)
    await poll(id)
    expect(threadState(get(id))).toBe('working')
    await finish(id)
    expect(get(id).resolvedBy).toBe('coordinator')
    expect(news()).toEqual(['merged_goes_on', 'merged'])
  })

  it('commits that it did not push keep it open', async () => {
    begin('gitlab')
    const id = await withRequest()
    await sayByCoordinator(id, 'Add the logout.')
    host.merge(1)
    await poll(id)
    work(id, 'logout.ts', { pushes: false })
    await finish(id)
    expect(get(id).resolvedAt).toBeUndefined()
    expect(get(id).endedPrs).toMatchObject([{ later: 'here' }])
    expect(buttons(get(id))).toEqual(['review_pr'])
    expect(host.requests).toHaveLength(1)
  })

  it('GitHub, and nobody knew of the merge before it pushed: the agent is sent back to it, once', async () => {
    begin('agent')
    const id = await withRequest()
    await say(id, 'And now the logout, please.')
    host.merge(1, { keepsBranch: true })
    work(id, 'logout.ts')
    const before = count(id)
    await finish(id)
    expect(count(id)).toBe(before + 1)
    expect(heard(id)).toContain('You pushed commits after the merge, so they are in no pull request now.')
    expect(heard(id)).toContain('open a new pull request')
    expect(news()).toEqual(['merged_goes_on'])
    expect(threadState(get(id))).toBe('working')
    // it says that they are not needed: nobody asks again, and the card offers them
    await finish(id)
    expect(count(id)).toBe(before + 1)
    expect(buttons(get(id))).toEqual(['create_pr', 'review_pr'])
    expect(get(id).resolvedAt).toBeUndefined()
  })

  it('what the host brought into the branch itself is no later work', async () => {
    begin('agent')
    const id = await withRequest()
    await say(id, 'Look at the last comment.')
    // "Update branch" on the page of the request, then the merge: this clone has seen neither
    const desk = join(dir, 'desk')
    execFileSync('git', ['clone', '-q', '-b', get(id).branch!, bare, desk])
    sh(desk, 'config', 'user.email', 'lead@example.com')
    sh(desk, 'config', 'user.name', 'Lead')
    sh(desk, 'commit', '-q', '--allow-empty', '-m', 'By the lead')
    sh(desk, 'push', '-q', 'origin', 'HEAD')
    host.merge(1, { keepsBranch: true })
    const before = count(id)
    await finish(id)
    expect(count(id)).toBe(before)
    expect(laterWork(get(id))).toBeUndefined()
  })
})

describe('closed without a merge', () => {
  it('nobody opens another one by itself; the thread is told, and the card offers it', async () => {
    begin('gitlab')
    const id = await withRequest()
    host.close(1)
    await poll(id)
    expect(news()).toEqual(['closed'])
    expect(get(id).resolvedAt).toBeUndefined()
    await say(id, 'Do it with a cookie instead.')
    expect(heard(id)).toContain('Merge request !1, which is yours, was closed without being merged.')
    expect(heard(id)).toContain('open no other merge request on your own')
    work(id, 'cookie.ts')
    await finish(id)
    expect(host.requests).toHaveLength(1)
    expect(buttons(get(id))).toEqual(['create_pr', 'review_pr'])
    await runner.prAction('ws', projectId, id, 'create_pr')
    await rest()
    expect(get(id).pr).toMatchObject({ number: 2, state: 'open' })
  })

  it('open again at its host: the same request goes on, and its next end is news', async () => {
    begin('gitlab')
    const id = await withRequest()
    host.close(1)
    await poll(id)
    host.requests[0]!.state = 'open'
    await poll(id)
    expect(get(id).endedPrs).toBeUndefined()
    await say(id, 'More.')
    expect(heard(id)).not.toContain('was closed')
    work(id, 'cookie.ts')
    await finish(id)
    expect(host.requests).toHaveLength(1)
    host.merge(1)
    await poll(id)
    expect(news()).toEqual(['closed', 'merged'])
    expect(get(id).resolvedBy).toBe('coordinator')
  })
})

it('a host that is busy just then: nothing is resolved or opened on a guess, and it is looked at again', async () => {
  begin('gitlab')
  const id = await withRequest()
  await sayByCoordinator(id, 'Add the logout.')
  host.merge(1)
  await poll(id)
  work(id, 'logout.ts')
  host.away = 1
  await finish(id)
  expect(get(id).resolvedAt).toBeUndefined()
  expect(get(id).pr).toMatchObject({ number: 1, state: 'merged' })
  expect(get(id).prLookup).toBe(1)
  await watcher.tick()
  await rest()
  expect(get(id).pr).toMatchObject({ number: 2, state: 'open' })
})

it('pushed after a merge that nobody knew of, and the host was down when the turn ended: the watcher finds it, and does not resolve the thread over it', async () => {
  begin('gitlab')
  const id = await withRequest()
  await sayByCoordinator(id, 'Add the logout.')
  host.merge(1, { keepsBranch: true })
  work(id, 'logout.ts')
  host.isDown = true
  await finish(id)
  expect(get(id).pr).toMatchObject({ number: 1, state: 'open' })
  // what the watcher asks for first answers again, the rest not yet
  await poll(id)
  expect(get(id).pr).toMatchObject({ number: 1, state: 'merged' })
  expect(get(id).resolvedAt).toBeUndefined()
  expect(news()).toEqual([])
  host.isDown = false
  await poll(id)
  expect(get(id).resolvedAt).toBeUndefined()
  expect(get(id).pr).toMatchObject({ number: 2, state: 'open' })
  expect(news()).toEqual(['merged_goes_on'])
})
