/**
 * Threads with real Git repositories and a made-up host for their pull requests: GitHub, GitLab, Azure DevOps or Bitbucket. As every host, it keeps the last commit of a
 * request that has ended. `setUp` and `tearDown` stand around each test.
 */
import { expect } from 'bun:test'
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
import type { SessionCompletionEvent } from '../../sessions/SessionManager'
import type { SessionActivityEvent } from '../../handlers/session-manager-interface'
import { ThreadGitHub } from '../github'
import type { ThreadGitHost } from '../git-host'
import { ThreadPrWatcher } from '../pr-watcher'
import { ThreadRunner, type ThreadRunnerSessions } from '../runner'
import { ThreadWorktrees } from '../worktrees'

export const sh = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim()

interface Request { number: number; head: string; base: string; title: string; body: string; state: 'open' | 'merged' | 'closed'; sha: string }

const ADDRESS = {
  agent: { origin: 'https://github.com/acme/shop.git', url: (n: number) => `https://github.com/acme/shop/pull/${n}` },
  gitlab: { origin: 'https://gitlab.example.com/acme/shop.git', url: (n: number) => `https://gitlab.example.com/acme/shop/-/merge_requests/${n}` },
  azure_devops: { origin: 'https://dev.azure.com/acme/web/_git/shop', url: (n: number) => `https://dev.azure.com/acme/web/_git/shop/pullrequest/${n}` },
  bitbucket: { origin: 'https://bitbucket.org/acme/shop.git', url: (n: number) => `https://bitbucket.org/acme/shop/pull-requests/${n}` },
} as const

export let dir: string
export let bare: string
export let repo: string
export let root: string
export let slug: string
export let projectId: string

export class Host implements ThreadGitHost {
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

export class FakeSessions {
  readonly sent = new Map<string, Array<{ text: string; options?: SendMessageOptions }>>()
  private readonly complete = new Set<(evt: SessionCompletionEvent) => void>()
  private readonly acts = new Map<string, (event?: SessionActivityEvent) => void>()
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
    onSessionActivity: (sessionId: string, listener: (event?: SessionActivityEvent) => void) => {
      this.acts.set(sessionId, listener)
      return () => {}
    },
    cancelProcessing: async () => {},
    isWaitingForPerson: () => false,
  } as unknown as ThreadRunnerSessions
  /** A command of the agent, from its start to what it printed. */
  ran(sessionId: string, command: string, result = '') {
    for (const event of [{ type: 'tool_start', toolUseId: 't', toolName: 'Bash', input: { command } }, { type: 'tool_result', toolUseId: 't', toolName: 'Bash', result }]) this.acts.get(sessionId)?.(event as never)
  }
  end(sessionId: string, finalText = 'Done.') { for (const l of [...this.complete]) l({ sessionId, workspaceId: 'ws', reason: 'complete', finalText }) }
}

export let host: Host
export let sessions: FakeSessions
export let runner: ThreadRunner
export let watcher: ThreadPrWatcher
export let polls: Promise<unknown>[]

export function begin(by: Exclude<RequestsBy, 'none'>, settings: Record<string, unknown> = {}) {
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

export const rest = async () => {
  for (let i = 0; i < 3; i++) {
    await runner.settled()
    await Promise.all(polls.splice(0))
  }
}
export const poll = async (id: string) => { await watcher.poll('ws', projectId, id); await rest() }
export const get = (id: string) => readThreadsIndex(root, slug).threads.find(t => t.id === id)!
export const news = () => readProjectChat(root, slug).flatMap(e => e.kind === 'event' && e.event === 'pr_watch' ? [e.news] : []).filter(one => one !== 'ready')
export const cards = () => readProjectChat(root, slug).flatMap(e => e.kind === 'pr_card' ? [e.number] : [])
export const buttons = (th: ThreadRecord) => threadPrButtons({ state: threadState(th), pr: th.pr, branch: th.branch, pushed: th.pushed, later: laterWork(th) })
/** What the thread heard with its newest message: the words, and the note that goes with them. */
export const heard = (id: string) => { const last = sessions.sent.get(get(id).sessionId!)!.at(-1)!; return `${last.text}\n${last.options?.turnNote ?? ''}` }
export const count = (id: string) => sessions.sent.get(get(id).sessionId!)!.length

export function work(id: string, file: string, { pushes = true } = {}): void {
  const at = get(id).worktree!
  writeFileSync(join(at, file), `export const from = '${file}'\n`)
  sh(at, 'add', '.')
  sh(at, 'commit', '-qm', `Add ${file}`)
  if (pushes) sh(at, 'push', '-q', '-u', 'origin', get(id).branch!)
}

/** What a thread does that was told of the merge: it brings the base in first. */
export function bringMainIn(id: string): void {
  const at = get(id).worktree!
  sh(at, 'fetch', '-q', 'origin', 'main')
  sh(at, 'merge', '-q', '--no-edit', 'origin/main')
}

/** A thread that pushed `login.ts`, whose request !1 is open, and which reported. */
export async function withRequest(title = 'Add the login'): Promise<string> {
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
export const finish = async (id: string) => {
  const { sessionId } = get(id)
  await getThreadReportCallbacks(sessionId!)!.report({ outcome: 'finished', summary: 'It is done.', asked: 'The work', did: 'The work' } as never)
  sessions.end(sessionId!)
  await rest()
}
/** Resolves once the thread has read what `send` says: its worktree may come back first. */
export const read = async (id: string, send: () => unknown) => {
  const before = count(id)
  await send()
  while (count(id) === before) await Bun.sleep(5)
  await rest()
}
export const say = (id: string, text: string) => read(id, () => runner.sendFromPerson('ws', projectId, id, text))
export const sayByCoordinator = (id: string, text: string) => read(id, () => runner.messageThread('ws', projectId, id, text))

export function setUp(): void {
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
}

export function tearDown(): void {
  forgetThreadSessions()
  rmSync(dir, { recursive: true, force: true })
}
