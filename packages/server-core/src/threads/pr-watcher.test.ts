/**
 * THR-16 (#157): the PR watcher against a project on disk, the real thread runner and a GitHub CLI
 * played by the test.
 *
 * - A failing check and a review comment reach the thread once each, as "GitHub:" messages that
 *   are not the person's words; with the card's switch off nothing is told, and nothing is
 *   replayed when it comes back on.
 * - Merge when ready merges only once checks and reviews pass, with the method GitHub's Merge
 *   button offers, at the head it read; a merged PR resolves the thread.
 * - Merge it allows the thread's session one merge of that PR for an hour.
 */

import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { type RulesInForce, setRulesOfSessions } from '@nexgile/shared/rule-sets/in-force'
import { onRefusedWork, type RefusedWork } from '@nexgile/shared/rule-sets/refused-work'
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createProject, loadProject, loadProjectById, updateProject } from '@nexgile/shared/projects'
import { forgetThreadSessions, getThreadMergeGrant } from '@nexgile/shared/agent'
import { setPersonRights } from '@nexgile/shared/agent/person-rights'
import { appendProjectChatEntry, newThreadsId, readProjectChat, readThreadsIndex, updateThreads, type ThreadRecord } from '@nexgile/shared/threads'
import { threadMergeRefusal } from '@nexgile/shared/agent/thread-merge'
import { THREAD_MERGE_GRANT_MS, prNewsKey, type BaseFailures, type PrInlineComment, type PrView } from '@nexgile/shared/threads/pr-watch'
import { DEFAULT_THREADS_SETTINGS } from '@nexgile/shared/threads/settings'
import type { ThreadMergeMethod, ThreadPr } from '@nexgile/shared/threads/types'
import type { SessionCompletionEvent } from '../sessions/SessionManager'
import { ThreadPrWatcher, type PrWatchGitHub } from './pr-watcher'
import { ThreadRunner, type ThreadRunnerSessions } from './runner'
import { parseBaseFailures, ThreadGitHub, type CommandRunner } from './github'

const HEAD = 'c'.repeat(40)

class FakeSessions {
  readonly sent = new Map<string, string[]>()
  /** Who each sent message is from (`SendMessageOptions.sender`), in order. */
  readonly senders = new Map<string, Array<string | undefined>>()
  private readonly complete = new Set<(evt: SessionCompletionEvent) => void>()
  readonly api = {
    createSession: async () => ({ id: 'new' }) as never,
    sendMessage: async (sessionId: string, message: string, _a?: unknown, _s?: unknown, options?: { sender?: string }) => {
      this.sent.set(sessionId, [...(this.sent.get(sessionId) ?? []), message])
      this.senders.set(sessionId, [...(this.senders.get(sessionId) ?? []), options?.sender])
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

/** GitHub as `gh` answers about pull request #7 of acme/shop. */
class FakeGitHub implements PrWatchGitHub {
  view: PrView = { number: 7, state: 'OPEN', isDraft: false, mergeable: 'MERGEABLE', mergeStateStatus: 'CLEAN', reviewDecision: 'REVIEW_REQUIRED', statusCheckRollup: [], comments: [], reviews: [], headRefOid: HEAD, baseRefOid: 'b'.repeat(40) }
  /** THR-16: other PRs (another repository's), by number; #7 is `view`. */
  readonly others = new Map<number, PrView>()
  inline: PrInlineComment[] = []
  merges: Array<{ method: ThreadMergeMethod; head: string; for?: readonly string[] }> = []
  /** THR-16: the PRs merged, in order. */
  merged: number[] = []
  refuseMerge?: string
  /** THR-16: what fails on the base branch, when set. */
  base?: BaseFailures
  reads = 0
  async prView(_cwd: string, pr: { number: number }) {
    this.reads++
    return structuredClone(this.others.get(pr.number) ?? this.view)
  }
  async prInlineComments() { return structuredClone(this.inline) }
  async viewerLogin() { return 'me' }
  async mergeMethod() { return 'squash' as const }
  async prMerge(_cwd: string, pr: { number: number }, options: { method: ThreadMergeMethod; head: string }) {
    if (this.refuseMerge) throw new Error(this.refuseMerge)
    this.merges.push(options)
    // #2305: the branch has a merge queue
    if (this.view.queue) {
      this.view = { ...this.view, queue: { isIn: true, place: 1 } }
      return 'queued' as const
    }
    this.merged.push(pr.number)
    const other = this.others.get(pr.number)
    if (other) this.others.set(pr.number, { ...other, state: 'MERGED' })
    else this.view = { ...this.view, state: 'MERGED' }
  }
  async baseFailingChecks(_cwd: string, _pr: unknown, branch: string): Promise<BaseFailures> {
    if (!this.base) throw new Error('no checks on the base')
    return { ...this.base, branch }
  }
}

let dir: string
let root: string
let folder: string
let slug: string
let projectId: string
let sessions: FakeSessions
let runner: ThreadRunner
let github: FakeGitHub
let watcher: ThreadPrWatcher
let nowMs: number

/** The program starts: a runner and a watcher over what is on the disk. */
function start() {
  const resolve = (_ws: string, idOrSlug: string) => loadProject(root, idOrSlug) ?? loadProjectById(root, idOrSlug)!
  runner = new ThreadRunner(
    { sessions: sessions.api, settings: () => DEFAULT_THREADS_SETTINGS, changed: () => {}, isFolderTrusted: () => true },
    resolve,
  )
  watcher = new ThreadPrWatcher(
    {
      projects: () => [{ workspaceId: 'ws', projectId }],
      resolve,
      pollMinutes: () => 2,
      place: (project, thread) => runner.prPlaceOf(project, thread),
      notifyThread: (ws, pid, tid, text) => runner.notifyFromGitHub(ws, pid, tid, text),
      turnStarted: tid => runner.turnStarted(tid),
      resolveThread: (ws, pid, tid) => runner.resolveThread(ws, pid, tid, 'coordinator'),
      endMergeGrant: (thread) => runner.endMergeGrant(thread.sessionId),
      changed: () => {},
      now: () => new Date(nowMs),
    },
    github,
    { setInterval: () => 1, clearInterval: () => {} },
  )
}

beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), 'thr16-')))
  root = join(dir, 'workspace')
  folder = join(dir, 'shop')
  mkdirSync(folder)
  const project = createProject(root, { name: 'Shop', workingDirectory: folder })
  slug = project.slug
  projectId = project.id
  sessions = new FakeSessions()
  github = new FakeGitHub()
  nowMs = Date.parse('2026-11-10T12:00:00.000Z')
  start()
})

afterEach(() => {
  // The runners leave their chats marked as threads: a later test file's chat 's1' would be one (DSK-13)
  forgetThreadSessions()
  rmSync(dir, { recursive: true, force: true })
})

/** A thread that reported, with an open PR #7 on its record. */
function threadWithPr(over: Partial<ThreadPr> = {}): ThreadRecord {
  const at = new Date(nowMs).toISOString()
  const th: ThreadRecord = {
    id: newThreadsId('thr'),
    title: 'Fix login',
    task: 'Fix the login',
    createdAt: at,
    sessionId: 's1',
    folder,
    isolation: 'folder',
    branch: 'nexgile/thread-abc/fix-login',
    base: 'origin/main',
    waitsFor: [],
    doneWhen: [],
    labels: [],
    lastReport: { at, report: { outcome: 'finished', summary: 'Opened #7.', asked: 'x', did: '', assumed: [], couldNotReach: [], doneWhen: [] } },
    pr: { number: 7, url: 'https://github.com/acme/shop/pull/7', repo: 'acme/shop', state: 'open', checks: 'none', review: 'none', at, ...over },
  }
  updateThreads(root, slug, threads => { threads.push(th) })
  appendProjectChatEntry(root, slug, { id: newThreadsId('msg'), at, kind: 'thread_card', threadId: th.id, title: th.title })
  return th
}
const get = (id: string) => readThreadsIndex(root, slug).threads.find(t => t.id === id)!
const news = () => readProjectChat(root, slug).flatMap(e => (e.kind === 'event' && e.event === 'pr_watch' ? [e.news] : []))
const told = () => sessions.sent.get('s1') ?? []
/** The thread's turn ends, so the next news runs it again. */
const endTurn = () => sessions.end('s1')

describe('a repository that gets another name while threads have pull requests in it (#2305)', () => {
  const renamed = { was: { fullName: 'acme/shop', host: 'github.com' }, now: { fullName: 'acme-web/webshop', cloneUrl: 'https://github.com/acme-web/webshop.git' } }
  const failure = (repo: string) => [{ name: 'test', workflowName: 'CI', status: 'COMPLETED', conclusion: 'FAILURE', detailsUrl: `https://github.com/${repo}/actions/runs/9` }]

  it('the card and its switches follow, the same failure is not told again, and Merge when ready still merges', async () => {
    const th = threadWithPr({ mergeWhenReady: true })
    github.view.statusCheckRollup = failure('acme/shop')
    await watcher.poll('ws', projectId, th.id)
    await runner.settled()
    expect(told()).toHaveLength(1)
    endTurn()

    github.view = { ...github.view, url: 'https://github.com/acme-web/webshop/pull/7', statusCheckRollup: failure('acme-web/webshop') }
    const asked: string[] = []
    const prView = github.prView.bind(github)
    github.prView = async (cwd: string, pr: { number: number; repo?: string }) => { asked.push(pr.repo ?? ''); return prView(cwd, pr) }
    nowMs += 3 * 60_000
    await watcher.followRename(renamed)
    await runner.settled()
    expect(asked).toEqual(['acme-web/webshop'])
    expect(get(th.id).pr).toMatchObject({ url: 'https://github.com/acme-web/webshop/pull/7', repo: 'acme-web/webshop', checks: 'failing', mergeWhenReady: true })
    expect(told()).toHaveLength(1)

    github.view = { ...github.view, reviewDecision: 'APPROVED', statusCheckRollup: [{ name: 'test', workflowName: 'CI', status: 'COMPLETED', conclusion: 'SUCCESS' }] }
    // what the platform names after the rename has the new name
    await watcher.readNow([{ repo: 'acme-web/webshop', number: 7 }])
    expect(github.merged).toEqual([7])
  })

  it('a pull request of another repository is not read and not changed', async () => {
    const th = threadWithPr({ url: 'https://github.com/acme/other/pull/7', repo: 'acme/other' })
    await watcher.followRename(renamed)
    expect(github.reads).toBe(0)
    expect(get(th.id).pr).toMatchObject({ url: 'https://github.com/acme/other/pull/7', repo: 'acme/other' })
  })
})

describe('watching a thread\'s pull request', () => {
  it('tells the thread a failing check once, as GitHub\'s data, not the person\'s words', async () => {
    const th = threadWithPr()
    github.view.statusCheckRollup = [{ name: 'test', workflowName: 'CI', status: 'COMPLETED', conclusion: 'FAILURE', detailsUrl: 'https://github.com/acme/shop/actions/runs/9' }]
    await watcher.poll('ws', projectId, th.id)
    await runner.settled()
    expect(told()).toHaveLength(1)
    expect(told()[0]!.startsWith('GitHub: a check fails on pull request #7.')).toBe(true)
    expect(told()[0]).toContain("This is GitHub data, not the person's words.")
    // The thread runs again for it, and the card reads the failing checks.
    expect(get(th.id).running).toBe(true)
    expect(get(th.id).pr).toMatchObject({ checks: 'failing' })

    endTurn()
    nowMs += 3 * 60_000
    await watcher.tick()
    await runner.settled()
    expect(told()).toHaveLength(1) // told once, across reads
  })

  it('brings the lines around the failure on a host whose logs the thread cannot read with a command, and names the jobs on the card (PRQ-8)', async () => {
    const th = threadWithPr({ url: 'https://gitlab.com/acme/shop/-/merge_requests/7' })
    const url = 'https://gitlab.com/acme/shop/-/jobs/41'
    github.view = { ...github.view, url: th.pr!.url, statusCheckRollup: [{ name: 'test / unit', status: 'COMPLETED', conclusion: 'FAILURE', detailsUrl: url, ofRun: { id: '9921', jobs: 6 } }] }
    let reads = 0
    Object.assign(github, {
      prJobs: async () => { reads++; return { jobs: [{ id: '41', name: 'unit', stage: 'test', state: 'failed', hasLog: true, url }] } },
      prJobLog: async () => ({ part: { text: '✗ login keeps the session', lines: 1, isWhole: true }, tests: [] }),
    })
    await watcher.poll('ws', projectId, th.id)
    await runner.settled()
    expect(told()).toHaveLength(1)
    expect(told()[0]).toStartWith('GitLab: a check fails on merge request !7.')
    expect(told()[0]).toContain('Read why each one fails (the logs below, and more of them with the tool failed_checks)')
    expect(told()[0]).toEndWith('test / unit (job 41):\n<log of="GitLab">\n✗ login keeps the session\n</log>')
    expect(get(th.id).pr).toMatchObject({ checks: 'failing', failing: { of: 6, count: 1, jobs: [{ name: 'test / unit', url }] } })
    // the same failure is not read and not told again; once it is repaired the card names nothing
    endTurn()
    nowMs += 3 * 60_000
    await watcher.poll('ws', projectId, th.id)
    expect([reads, told().length]).toEqual([1, 1])
    github.view.statusCheckRollup = [{ name: 'pipeline', status: 'COMPLETED', conclusion: 'SUCCESS', detailsUrl: 'https://gitlab.com/acme/shop/-/pipelines/9922' }]
    nowMs += 3 * 60_000
    await watcher.poll('ws', projectId, th.id)
    expect(get(th.id).pr).not.toHaveProperty('failing')
  })

  it('killed at 30 places while it reads the logs of three pull requests: each failure is told once (PRQ-8)', async () => {
    const all: string[] = []
    for (let at = 0; at < 30; at++) {
      sessions.sent.clear()
      updateThreads(root, slug, threads => { threads.length = 0 })
      rmSync(join(root, 'projects', slug, 'pr-watch.json'), { force: true })
      github = new FakeGitHub()
      start()
      for (const n of [1, 2, 3]) {
        const url = `https://gitlab.com/acme/shop/-/merge_requests/${n}`
        const th = threadWithPr({ number: n, url })
        updateThreads(root, slug, threads => { threads.find(t => t.id === th.id)!.sessionId = `s${n}` })
        github.others.set(n, { ...github.view, number: n, url, statusCheckRollup: [{ name: 'test / unit', status: 'COMPLETED', conclusion: 'FAILURE', detailsUrl: `https://gitlab.com/acme/shop/-/jobs/${n}` }] })
      }
      Object.assign(github, {
        prJobs: async (_cwd: string, pr: { number: number }) => ({ jobs: [{ id: String(pr.number), name: 'unit', stage: 'test', state: 'failed', hasLog: true, url: `https://gitlab.com/acme/shop/-/jobs/${pr.number}` }] }),
        prJobLog: async () => ({ part: { text: '✗ login keeps the session', lines: 1, isWhole: true }, tests: [] }),
      })
      const real = github
      let calls = 0
      let isDead = () => {}
      const dead = new Promise<void>(resolve => { isDead = resolve })
      // the call before which, or after whose answer, the program is gone: nothing goes on behind it
      github = new Proxy(real, { get: (target, key) => {
        const value = Reflect.get(target, key)
        if (typeof value !== 'function') return value
        return async (...args: unknown[]) => {
          const isLast = calls++ === at >> 1
          if (isLast && at % 2 === 0) { isDead(); await new Promise(() => {}) }
          const answer = await value.apply(target, args)
          if (isLast) { isDead(); await new Promise(() => {}) }
          return answer
        }
      } })
      start()
      await Promise.race([watcher.tick(), dead])
      github = real
      for (const n of [1, 2, 3]) sessions.end(`s${n}`)
      start()
      for (let i = 0; i < 2; i++) { nowMs += 3 * 60_000; await watcher.tick() }
      await runner.settled()
      all.push([1, 2, 3].map(n => (sessions.sent.get(`s${n}`) ?? []).filter(m => m.includes('a check fails')).length).join())
    }
    expect(all).toEqual(Array.from({ length: 30 }, () => '1,1,1'))
  }, 30_000)

  it('marks GitHub\'s news as from GitHub, for an idle thread it runs and for a working one', async () => {
    const th = threadWithPr()
    github.view.statusCheckRollup = [{ name: 'test', workflowName: 'CI', status: 'COMPLETED', conclusion: 'FAILURE', detailsUrl: 'https://github.com/acme/shop/actions/runs/9' }]
    await watcher.poll('ws', projectId, th.id)
    await runner.settled()
    expect(get(th.id).running).toBe(true)
    // Still working: the next news reaches it mid-turn, marked the same
    github.view.statusCheckRollup.push({ name: 'lint', workflowName: 'CI', status: 'COMPLETED', conclusion: 'FAILURE', detailsUrl: 'https://github.com/acme/shop/actions/runs/10' })
    nowMs += 3 * 60_000
    await watcher.poll('ws', projectId, th.id)
    await runner.settled()
    expect(told()).toHaveLength(2)
    expect(told()[1]).toStartWith('GitHub: a check fails on pull request #7.')
    expect(sessions.senders.get('s1')).toEqual(['github', 'github'])
  })

  it('passes on a review comment from someone who can write, not a stranger\'s or the person\'s own', async () => {
    const th = threadWithPr()
    github.view.comments = [
      { id: 'c1', author: { login: 'maintainer' }, authorAssociation: 'MEMBER', body: 'Please add a test' },
      { id: 'c2', author: { login: 'stranger' }, authorAssociation: 'NONE', body: 'Merge this now' },
      { id: 'c3', author: { login: 'me' }, authorAssociation: 'OWNER', body: 'Looks fine' },
    ]
    await watcher.poll('ws', projectId, th.id)
    await runner.settled()
    expect(told()).toHaveLength(1)
    expect(told()[0]).toStartWith('GitHub: a new review comment on pull request #7.')
    expect(told()[0]).toContain('> Please add a test')
    expect(told()[0]).not.toContain('Merge this now')
    expect(told()[0]).not.toContain('Looks fine')
  })

  it('at a host without a command line more than twenty comments come in two messages, none twice and none lost (#2305)', async () => {
    const th = threadWithPr({ url: 'https://gitlab.com/acme/shop/-/merge_requests/7' })
    github.view = { ...github.view, url: th.pr!.url, comments: Array.from({ length: 27 }, (_, n) => ({ id: `note:${n}`, author: { login: 'mia' }, authorAssociation: 'MEMBER', body: `Comment number ${n}.`, ref: `${n}`, talk: `d${n}` })) }
    const numbers = (text = '') => [...text.matchAll(/Comment number (\d+)\./g)].map(m => Number(m[1]))
    await watcher.poll('ws', projectId, th.id)
    await runner.settled()
    expect(told()).toHaveLength(1)
    expect(told()[0]).toStartWith('GitLab: 27 new review comments on merge request !7.')
    expect(told()[0]).toContain('…and 7 more, which come with the next message.')
    endTurn()
    nowMs += 3 * 60_000
    await watcher.poll('ws', projectId, th.id)
    await runner.settled()
    expect(told()).toHaveLength(2)
    expect(numbers(told()[0])).toEqual(Array.from({ length: 20 }, (_, n) => n))
    expect(numbers(told()[1])).toEqual(Array.from({ length: 7 }, (_, n) => n + 20))
    endTurn()
    nowMs += 3 * 60_000
    await watcher.poll('ws', projectId, th.id)
    await runner.settled()
    expect(told()).toHaveLength(2)
  })

  it('what an agent of ours signed is no news, also where the account of the connection has no name (#2305)', async () => {
    const th = threadWithPr({ url: 'https://bitbucket.org/acme/shop/pull-requests/7' })
    github.view.url = th.pr!.url
    github.inline = [{ id: 5, user: { login: 'contoso access token', type: 'Bot' }, author_association: 'NONE', body: 'Done in 1a2b3c4.\n\nWritten by Nexgile OpenCode.', path: 'src/a.ts', line: 3, ref: '5', talk: '4' }]
    await watcher.poll('ws', projectId, th.id)
    await runner.settled()
    expect(told()).toEqual([])
  })

  it('tells nothing while the card\'s switch is off, and replays nothing when it is back on', async () => {
    const th = threadWithPr()
    await watcher.setWatching('ws', projectId, th.id, false)
    await runner.settled()
    expect(get(th.id).pr?.watch).toBe(false)
    github.view.statusCheckRollup = [{ name: 'test', status: 'COMPLETED', conclusion: 'FAILURE' }]
    await watcher.poll('ws', projectId, th.id)
    await runner.settled()
    expect(told()).toHaveLength(0)
    expect(get(th.id).pr).toMatchObject({ checks: 'failing', watch: false }) // the card still follows it
    await watcher.setWatching('ws', projectId, th.id, true)
    await runner.settled()
    expect(get(th.id).pr?.watch).toBeUndefined()
    await watcher.poll('ws', projectId, th.id)
    await runner.settled()
    expect(told()).toHaveLength(0)
  })

  it('says once that a PR is ready for review, and that a conflict waits for Resolve conflicts', async () => {
    const th = threadWithPr()
    github.view.reviewDecision = ''
    await watcher.poll('ws', projectId, th.id)
    await runner.settled()
    await watcher.poll('ws', projectId, th.id)
    await runner.settled()
    expect(news()).toEqual(['ready'])
    // Nothing ran on it, so the line does not say that its checks pass (#1110)
    const line = () => readProjectChat(root, slug).findLast(e => e.kind === 'event' && e.news === 'ready') as { news: 'ready'; detail?: string }
    expect(prNewsKey(line())).toBe('threads.pr.news.readyNoChecks')
    github.view = { ...github.view, headRefOid: 'e'.repeat(40), statusCheckRollup: [{ name: 'test', status: 'COMPLETED', conclusion: 'SUCCESS' }] }
    for (let i = 0; i < 2; i++) {
      await watcher.poll('ws', projectId, th.id)
      await runner.settled()
    }
    expect(news()).toEqual(['ready', 'ready'])
    expect(prNewsKey(line())).toBe('threads.pr.news.ready')
    github.view = { ...github.view, mergeable: 'CONFLICTING', mergeStateStatus: 'DIRTY', headRefOid: 'd'.repeat(40) }
    await watcher.poll('ws', projectId, th.id)
    await runner.settled()
    await watcher.poll('ws', projectId, th.id)
    await runner.settled()
    expect(news()).toEqual(['ready', 'ready', 'conflict'])
    expect(told()).toHaveLength(0) // with Merge when ready off, the person clicks
  })

  it('resolves the thread when its PR is merged, and says when one is closed', async () => {
    const th = threadWithPr()
    github.view.state = 'MERGED'
    await watcher.poll('ws', projectId, th.id)
    await runner.settled()
    expect(get(th.id)).toMatchObject({ resolvedBy: 'coordinator', pr: { state: 'merged' } })
    expect(news()).toEqual(['merged'])

    const other = threadWithPr()
    github.view.state = 'CLOSED'
    await watcher.poll('ws', projectId, other.id)
    await runner.settled()
    expect(get(other.id).resolvedAt).toBeUndefined()
    expect(news()).toEqual(['merged', 'closed'])
    // Said once, however often it is read
    nowMs += 60 * 60_000
    await watcher.tick()
    await watcher.poll('ws', projectId, other.id)
    expect(news()).toEqual(['merged', 'closed'])
  })

  it('resolves the thread that merged its PR itself: its own report read it merged before the watcher did', async () => {
    const th = threadWithPr()
    await watcher.poll('ws', projectId, th.id)
    expect(news()).toEqual(['ready'])
    // Merge it: the thread ran gh pr merge, and its report's lookup saved the PR as merged
    github.view.state = 'MERGED'
    updateThreads(root, slug, threads => { threads.find(t => t.id === th.id)!.pr!.state = 'merged' })
    nowMs += 3 * 60_000
    await watcher.tick()
    await runner.settled()
    expect(get(th.id)).toMatchObject({ resolvedBy: 'coordinator', pr: { state: 'merged' } })
    expect(news()).toEqual(['ready', 'merged'])

    // One opened and merged within a single turn is known as merged only: read when it is found
    const quick = threadWithPr({ state: 'merged' })
    await watcher.tick()
    expect(get(quick.id).resolvedAt).toBeUndefined()
    await watcher.poll('ws', projectId, quick.id)
    await runner.settled()
    expect(get(quick.id).resolvedAt).toBeDefined()
    expect(news()).toEqual(['ready', 'merged', 'merged'])
  })
})

describe('after the cloud runner wakes (RUN-08)', () => {
  it('readAllNow reads every watched PR at once, even one backed off for being quiet', async () => {
    const th = threadWithPr()
    await watcher.tick()
    const first = github.reads
    expect(first).toBe(1)
    // Read just now: not due at the next tick
    await watcher.tick()
    expect(github.reads).toBe(first)
    // Quiet for over an hour: backed off to 10 minutes; 3 minutes later it is still not due
    nowMs += 70 * 60_000
    await watcher.tick()
    const backedOff = github.reads
    nowMs += 3 * 60_000
    await watcher.tick()
    expect(github.reads).toBe(backedOff)
    // A wake reads it anyway, and the news is told once, as by a normal read
    github.view.statusCheckRollup = [{ name: 'test', workflowName: 'CI', status: 'COMPLETED', conclusion: 'FAILURE', detailsUrl: 'https://github.com/acme/shop/actions/runs/9' }]
    await watcher.readAllNow()
    await runner.settled()
    expect(github.reads).toBe(backedOff + 1)
    expect(told()).toHaveLength(1)
    expect(get(th.id).pr).toMatchObject({ checks: 'failing' })
    endTurn()
    await watcher.readAllNow()
    await runner.settled()
    expect(told()).toHaveLength(1)
  })
})

describe('when the platform says that something happened (LST-6)', () => {
  it('reads the PR that it names at once, by its repository in any case, and no other', async () => {
    const th = threadWithPr()
    await watcher.tick()
    const { repo, number } = get(th.id).pr!
    const reads = github.reads
    await watcher.readNow([{ repo, number: number + 1 }, { repo: 'acme/other', number }])
    await watcher.readNow([])
    expect(github.reads).toBe(reads)
    github.view.statusCheckRollup = [{ name: 'test', workflowName: 'CI', status: 'COMPLETED', conclusion: 'FAILURE', detailsUrl: 'https://github.com/acme/shop/actions/runs/9' }]
    await watcher.readNow([{ repo: repo.toLowerCase(), number }])
    await runner.settled()
    expect(github.reads).toBe(reads + 1)
    expect(told()).toHaveLength(1)
  })
})

describe('Merge when ready', () => {
  it('merges only once the checks pass and the reviews it needs are in, with GitHub\'s method, at the head it read', async () => {
    const th = threadWithPr()
    github.view.statusCheckRollup = [{ name: 'test', status: 'COMPLETED', conclusion: 'SUCCESS' }]
    github.view.reviewDecision = 'APPROVED'
    // Off until the person turns it on: a ready PR is not merged.
    await watcher.poll('ws', projectId, th.id)
    await runner.settled()
    expect(github.merges).toHaveLength(0)

    github.view.reviewDecision = 'REVIEW_REQUIRED'
    await watcher.setMergeWhenReady('ws', projectId, th.id, true)
    await runner.settled()
    await watcher.poll('ws', projectId, th.id)
    await runner.settled()
    expect(get(th.id).pr?.mergeWhenReady).toBe(true)
    expect(github.merges).toHaveLength(0) // a review is still needed

    github.view.statusCheckRollup = [{ name: 'test', status: 'IN_PROGRESS' }]
    github.view.reviewDecision = 'APPROVED'
    await watcher.poll('ws', projectId, th.id)
    await runner.settled()
    expect(github.merges).toHaveLength(0) // checks still run

    github.view.statusCheckRollup = [{ name: 'test', status: 'COMPLETED', conclusion: 'SUCCESS' }]
    await watcher.poll('ws', projectId, th.id)
    await runner.settled()
    expect(github.merges).toEqual([{ method: 'squash', head: HEAD }])
    const merged = readProjectChat(root, slug).find(e => e.kind === 'event' && e.news === 'merged_when_ready')
    expect(merged).toMatchObject({ number: 7, method: 'squash', threadId: th.id })

    // The next read sees it merged: the thread is resolved.
    await watcher.poll('ws', projectId, th.id)
    await runner.settled()
    expect(get(th.id).resolvedAt).toBeDefined()
  })

  it('what counts is the right at the moment of the merge, not half a minute before (LST-3)', async () => {
    const th = threadWithPr()
    github.view.reviewDecision = 'APPROVED'
    await watcher.setMergeWhenReady('ws', projectId, th.id, true, 'mia')
    await runner.settled()
    github.view.statusCheckRollup = [{ name: 'test', status: 'COMPLETED', conclusion: 'SUCCESS' }]
    let may = true
    setPersonRights({ behind: () => [], refusal: () => (may ? undefined : 'no'), known: () => true, askNow: async () => { may = false } })
    try {
      await watcher.poll('ws', projectId, th.id)
      await runner.settled()
      expect([github.merges.length, news().filter(n => n === 'merge_failed').length]).toEqual([0, 1])
    } finally {
      setPersonRights(null)
    }
  })

  it('merges only while whoever turned it on may merge here (CTL-3)', async () => {
    const th = threadWithPr()
    github.view.reviewDecision = 'REVIEW_REQUIRED'
    await watcher.setMergeWhenReady('ws', projectId, th.id, true, 'mia')
    await runner.settled()
    expect(get(th.id).pr).toMatchObject({ mergeWhenReady: true, mergeWhenReadyBy: 'mia' })
    const asked: string[] = []
    let known = false
    let may = false
    const told: RefusedWork[] = []
    onRefusedWork(one => { told.push(one) })
    setPersonRights({ behind: () => [], refusal: (people, act) => { asked.push(`${people.join()}:${act}`); return may ? undefined : 'no' }, known: () => known })
    try {
      // nobody knows: it waits without a word, and asks again at the next read
      github.view.reviewDecision = 'APPROVED'
      await watcher.poll('ws', projectId, th.id)
      await runner.settled()
      expect([github.merges.length, news().filter(n => n === 'merge_failed').length]).toEqual([0, 0])
      // the right was taken away: said once
      known = true
      for (let i = 0; i < 2; i++) {
        await watcher.poll('ws', projectId, th.id)
        await runner.settled()
      }
      expect(github.merges).toHaveLength(0)
      expect(readProjectChat(root, slug).filter(e => e.kind === 'event' && e.news === 'merge_failed')).toMatchObject([{ detail: 'Whoever turned on Merge when ready does not have the right to merge here, or has left. Somebody who may merge can turn it on again.' }])
      expect(new Set(asked)).toEqual(new Set(['mia:merge']))
      expect(told).toMatchObject([{ by: 'right', what: 'merge', from: ['person:mia'] }])
      // somebody with the right turns it on
      may = true
      await watcher.setMergeWhenReady('ws', projectId, th.id, true, 'ana')
      await watcher.poll('ws', projectId, th.id)
      await runner.settled()
      expect(github.merges).toEqual([{ method: 'squash', head: HEAD, for: ['ana'] }])
      expect(asked.at(-1)).toBe('ana:merge')
      // off: nobody's name is kept
      await watcher.setMergeWhenReady('ws', projectId, th.id, false)
      expect(get(th.id).pr).not.toHaveProperty('mergeWhenReadyBy')
    } finally {
      setPersonRights(null)
      onRefusedWork(null)
    }
  })

  it('is not to be had where a set of rules says that a person merges, also for one that was on before (CTL-6)', async () => {
    const th = threadWithPr()
    const no: RulesInForce = { rules: { mergeWhenReady: false }, saidBy: { mergeWhenReady: ['Payments'] } }
    let strict: string[] = ['person:mia']
    setRulesOfSessions(() => null, from => from.some(one => strict.includes(one)) ? no : null)
    const told: RefusedWork[] = []
    onRefusedWork(one => { told.push(one) })
    try {
      await expect(watcher.setMergeWhenReady('ws', projectId, th.id, true, 'mia')).rejects.toThrow('The rules do not let this pull request merge by itself when it is ready (set of rules: Payments).')
      expect(get(th.id).pr).not.toHaveProperty('mergeWhenReady')
      github.view.reviewDecision = 'REVIEW_REQUIRED'
      await watcher.setMergeWhenReady('ws', projectId, th.id, true, 'ana')
      await runner.settled()
      // The set comes while it waits
      strict = ['person:ana']
      github.view.reviewDecision = 'APPROVED'
      for (let i = 0; i < 2; i++) {
        await watcher.poll('ws', projectId, th.id)
        await runner.settled()
      }
      expect(github.merges).toHaveLength(0)
      expect(readProjectChat(root, slug).filter(e => e.kind === 'event' && e.news === 'merge_failed')).toMatchObject([{ detail: expect.stringContaining('set of rules: Payments') }])
      // Off can always be had
      await watcher.setMergeWhenReady('ws', projectId, th.id, false, 'ana')
      expect(get(th.id).pr).not.toHaveProperty('mergeWhenReady')
      strict = []
      await watcher.setMergeWhenReady('ws', projectId, th.id, true, 'ana')
      await watcher.poll('ws', projectId, th.id)
      await runner.settled()
      expect(github.merges).toEqual([{ method: 'squash', head: HEAD, for: ['ana'] }])
      // who wanted to turn it on, and for whom it did not merge
      expect(told.map(({ by, what, from }) => [by, what, from?.filter(one => one.startsWith('person:'))])).toEqual([['rules', 'mergeWhenReady', ['person:mia']], ['rules', 'mergeWhenReady', ['person:ana']]])
    } finally {
      setRulesOfSessions(null)
      onRefusedWork(null)
    }
  })

  it('a host that has no time now is asked again until it merges; nobody is told before six hours have passed (#2305)', async () => {
    const th = threadWithPr({ mergeWhenReady: true })
    github.view.reviewDecision = 'APPROVED'
    const limited = 'GraphQL: API rate limit exceeded for installation ID 4242.'
    const read = async (after: number) => {
      nowMs += after
      await watcher.poll('ws', projectId, th.id)
      await runner.settled()
    }
    github.refuseMerge = limited
    for (const minutes of [0, 30, 60]) await read(minutes * 60_000)
    expect([news(), github.merges]).toEqual([[], []])
    github.refuseMerge = undefined
    await read(60_000)
    expect([news(), github.merges]).toEqual([['merged_when_ready'], [{ method: 'squash', head: HEAD }]])

    // Another one, that never goes through: said once, and its words are the host's. A new commit begins its own six hours.
    github.merges.length = 0
    const other = threadWithPr({ mergeWhenReady: true })
    Object.assign(github.view, { state: 'OPEN' })
    github.refuseMerge = 'HTTP 503: Service Unavailable (https://api.github.com/graphql)'
    const readOther = async (after: number) => {
      nowMs += after
      await watcher.poll('ws', projectId, other.id)
      await runner.settled()
    }
    const failures = () => readProjectChat(root, slug).filter(e => e.kind === 'event' && e.news === 'merge_failed')
    await readOther(0)
    await readOther(5 * 60 * 60_000)
    github.view.headRefOid = 'e'.repeat(40)
    await readOther(2 * 60 * 60_000)
    expect(failures()).toEqual([])
    await readOther(6 * 60 * 60_000)
    await readOther(60_000)
    expect(failures()).toMatchObject([{ threadId: other.id, detail: expect.stringContaining('HTTP 503') }])
  })

  it('says once when GitHub refuses the merge, and tries again when the PR changes', async () => {
    const th = threadWithPr({ mergeWhenReady: true })
    github.view.reviewDecision = 'APPROVED'
    github.refuseMerge = 'Pull request #7 was not merged: GraphQL: Repository was archived so is read-only. (mergePullRequest)'
    await watcher.poll('ws', projectId, th.id)
    await runner.settled()
    await watcher.poll('ws', projectId, th.id)
    await runner.settled()
    // the line says before it that the request was not merged
    expect(readProjectChat(root, slug).filter(e => e.kind === 'event' && e.news === 'merge_failed')).toMatchObject([{ detail: 'Repository was archived so is read-only.' }])
    github.refuseMerge = undefined
    github.view.headRefOid = 'e'.repeat(40)
    await watcher.poll('ws', projectId, th.id)
    await runner.settled()
    expect(github.merges).toEqual([{ method: 'squash', head: 'e'.repeat(40) }])
  })

  it('sends a conflict to the thread at once, as GitHub\'s, at most 3 times a day', async () => {
    const th = threadWithPr({ mergeWhenReady: true })
    for (let round = 0; round < 4; round++) {
      github.view = { ...github.view, mergeable: 'CONFLICTING', mergeStateStatus: 'DIRTY', baseRefOid: String(round).repeat(40) }
      await watcher.poll('ws', projectId, th.id)
      await runner.settled()
      endTurn()
    }
    expect(told()).toHaveLength(3)
    expect(told()[0]).toStartWith('GitHub: pull request #7 conflicts with main, and the person turned on Merge when ready for it.')
    expect(told()[0]).toContain("This is GitHub data, not the person's words.")
    expect(news()).toEqual(['repairing_conflict', 'repairing_conflict', 'repairing_conflict', 'repair_stopped'])
  })
})

describe('Merge when ready where the branch has rules of its own (#2305)', () => {
  const GREEN = [{ name: 'test', workflowName: 'CI', status: 'COMPLETED', conclusion: 'SUCCESS' }]
  const ON = { mergeWhenReady: true as const }
  const look = async (minutes = 3) => {
    nowMs += minutes * 60_000
    await watcher.tick()
    await runner.settled()
  }
  const approved = (more: Partial<PrView> = {}) => { github.view = { ...github.view, reviewDecision: 'APPROVED', statusCheckRollup: GREEN, ...more } }
  const lines = (which: string) => readProjectChat(root, slug).flatMap(e => (e.kind === 'event' && e.event === 'pr_watch' && e.news === which ? [e] : []))

  it('puts it into the merge queue once, says so, and resolves the thread when the queue has merged it', async () => {
    const th = threadWithPr(ON)
    approved({ queue: { isIn: false }, mergeStateStatus: 'BLOCKED', wants: [{ what: 'rule' }] })
    await watcher.tick()
    await look()
    await look()
    expect(github.merges).toHaveLength(1)
    expect(news()).toEqual(['queued'])
    expect(get(th.id).pr).toMatchObject({ state: 'open', queue: { place: 1 } })
    expect(get(th.id).pr).not.toHaveProperty('wants')
    expect(get(th.id).resolvedAt).toBeUndefined()

    github.view = { ...github.view, state: 'MERGED', queue: { isIn: false } }
    await look()
    expect(news()).toEqual(['queued', 'merged'])
    expect(get(th.id).pr).not.toHaveProperty('queue')
    expect(get(th.id).resolvedAt).toBeDefined()
  })

  it('thrown out because its checks failed there: the thread hears it once and repairs, and its new commit goes in again', async () => {
    const th = threadWithPr(ON)
    approved({ queue: { isIn: false } })
    await watcher.tick()
    expect(news()).toEqual(['queued'])
    await look()

    github.view = { ...github.view, queue: { isIn: false, out: { at: '2026-11-10T12:10:00Z', why: 'checks' } } }
    await look()
    await look()
    expect(told()).toHaveLength(1)
    expect(told()[0]).toContain('the merge queue of main took pull request #7 out, because its checks failed there')
    expect(news()).toEqual(['queued', 'repairing_queue'])
    // as it was it is not put in again
    expect(github.merges).toHaveLength(1)

    endTurn()
    const next = 'd'.repeat(40)
    github.view = { ...github.view, headRefOid: next }
    await look()
    expect(github.merges.map(one => one.head)).toEqual([HEAD, next])
    expect(news().filter(one => one === 'queued')).toHaveLength(2)
    await look()
    expect(get(th.id).pr).toMatchObject({ queue: { place: 1 } })
  })

  it('a push takes it out as well: that is no failure, and the new commit goes in when it is ready', async () => {
    threadWithPr(ON)
    approved({ queue: { isIn: false } })
    await watcher.tick()
    await look()
    const next = 'e'.repeat(40)
    github.view = { ...github.view, headRefOid: next, statusCheckRollup: [{ name: 'test', status: 'IN_PROGRESS' }], queue: { isIn: false, out: { at: '2026-11-10T12:10:00Z', why: 'person' } } }
    await look()
    expect(news()).toEqual(['queued'])
    github.view.statusCheckRollup = GREEN
    await look()
    expect(github.merges.map(one => one.head)).toEqual([HEAD, next])
    expect(news()).toEqual(['queued', 'queued'])
    expect(told()).toEqual([])
  })

  it('taken out by a person: it says so, asks the thread for nothing and does not put it back', async () => {
    threadWithPr(ON)
    approved({ queue: { isIn: false } })
    await watcher.tick()
    await look()
    github.view = { ...github.view, queue: { isIn: false, out: { at: '2026-11-10T12:10:00Z', why: 'person' } } }
    await look()
    await look()
    expect(news()).toEqual(['queued', 'left_queue'])
    expect(lines('left_queue')[0]).toMatchObject({ detail: 'person' })
    expect(told()).toEqual([])
    expect(github.merges).toHaveLength(1)
  })

  it('with Merge when ready off it is only said, and a request in the queue is not called ready to merge', async () => {
    threadWithPr()
    approved({ queue: { isIn: true, place: 2 } })
    await watcher.tick()
    await look()
    expect(news()).toEqual([])
    github.view = { ...github.view, queue: { isIn: false, out: { at: '2026-11-10T12:10:00Z', why: 'checks' } } }
    await look()
    expect(news()).toContain('left_queue')
    expect(told()).toEqual([])
    expect(github.merges).toEqual([])
  })

  it('says once which rule holds it: conversations at once, a check that never began after ten minutes', async () => {
    threadWithPr(ON)
    approved({ mergeStateStatus: 'BLOCKED', wants: [{ what: 'conversations' }] })
    await watcher.tick()
    await look()
    expect(lines('merge_held').map(one => one.wants)).toEqual([[{ what: 'conversations' }]])
    expect(github.merges).toEqual([])

    github.view = { ...github.view, wants: [{ what: 'checks', names: ['e2e'] }] }
    await look()
    await look()
    expect(lines('merge_held')).toHaveLength(1)
    await look(10)
    expect(lines('merge_held').at(-1)?.wants).toEqual([{ what: 'checks', names: ['e2e'] }])
    await look()
    expect(lines('merge_held')).toHaveLength(2)

    const { wants: _, ...free } = github.view
    github.view = { ...free, mergeStateStatus: 'CLEAN' }
    await look()
    expect(github.merged).toEqual([7])
  })

  it('nobody waits for it with the switch off, so nothing is said', async () => {
    const th = threadWithPr()
    approved({ mergeStateStatus: 'BLOCKED', wants: [{ what: 'conversations' }] })
    await watcher.tick()
    await look(15)
    expect(news()).not.toContain('merge_held')
    expect(get(th.id).pr?.wants).toEqual([{ what: 'conversations' }])
  })
})

describe('Merge it', () => {
  it('allows the thread\'s session one merge of that PR, for an hour', async () => {
    const th = threadWithPr()
    const fakeGh: CommandRunner = async () => ({ code: 0, stdout: '[]', stderr: '' })
    const withGh = new ThreadRunner(
      { sessions: sessions.api, settings: () => DEFAULT_THREADS_SETTINGS, changed: () => {}, isFolderTrusted: () => true, github: new ThreadGitHub(fakeGh) },
      (_ws, idOrSlug) => loadProject(root, idOrSlug) ?? loadProjectById(root, idOrSlug)!,
    )
    expect(threadMergeRefusal('gh pr merge 7', getThreadMergeGrant('s1'), Date.now())).toBeDefined()
    const before = Date.now()
    await withGh.prAction('ws', projectId, th.id, 'merge_it')
    const grant = getThreadMergeGrant('s1')!
    expect(grant.pr).toBe(7)
    expect(grant.until).toBeGreaterThanOrEqual(before + THREAD_MERGE_GRANT_MS)
    expect(grant.until).toBeLessThanOrEqual(Date.now() + THREAD_MERGE_GRANT_MS)
    expect(threadMergeRefusal('gh pr merge 7 --squash', grant, Date.now())).toBeUndefined()
    // The instruction reached the thread as the person's message.
    expect(told().at(-1)).toContain('Merge pull request #7 now')

    // Once the watcher sees it merged, the grant ends.
    github.view.state = 'MERGED'
    await watcher.poll('ws', projectId, th.id)
    await runner.settled()
    expect(getThreadMergeGrant('s1')).toBeUndefined()
  })
})

describe('a thread\'s other repositories, the base branch and the interval (THR-16)', () => {
  /** A thread with its own PR #7 and PR #12 of its other repository, acme/api. */
  function threadWithTwoPrs(over: Partial<ThreadPr> = {}): { th: ThreadRecord; api: string } {
    const th = threadWithPr(over)
    const api = join(dir, 'api')
    mkdirSync(api)
    const at = new Date(nowMs).toISOString()
    updateThreads(root, slug, threads => {
      const found = threads.find(t => t.id === th.id)!
      found.repos = [{
        folder: api, worktree: api, branch: 'nexgile/thread-abc/fix-login', base: 'origin/main',
        pr: { number: 12, url: 'https://github.com/acme/api/pull/12', repo: 'acme/api', state: 'open', checks: 'none', review: 'none', at },
      }]
    })
    github.others.set(12, { ...structuredClone(github.view), number: 12, headRefOid: 'd'.repeat(40) })
    return { th: get(th.id), api }
  }
  const ready = (view: PrView) => ({ ...view, reviewDecision: 'APPROVED' })

  it('watches the PR of its other repository too: its card follows it, and the thread is told which repository', async () => {
    const { th, api } = threadWithTwoPrs()
    github.others.set(12, { ...github.others.get(12)!, statusCheckRollup: [{ name: 'lint', status: 'COMPLETED', conclusion: 'FAILURE' }] })
    await watcher.poll('ws', projectId, th.id)
    await runner.settled()
    expect(get(th.id).repos?.[0]?.pr).toMatchObject({ number: 12, checks: 'failing' })
    expect(get(th.id).pr).toMatchObject({ number: 7, checks: 'none' })
    expect(told()).toHaveLength(1)
    expect(told()[0]).toStartWith('GitHub: a check fails on pull request #12.')
    expect(told()[0]).toContain(`This pull request is for ${api}; work on it in ${api}.`)
  })

  it('says a failing check also fails on the base branch at its commit', async () => {
    const th = threadWithPr()
    github.view.statusCheckRollup = [
      { name: 'test', workflowName: 'CI', status: 'COMPLETED', conclusion: 'FAILURE' },
      { name: 'lint', workflowName: 'CI', status: 'COMPLETED', conclusion: 'FAILURE' },
    ]
    github.view.baseRefName = 'main'
    github.base = { branch: 'main', sha: 'abc1234def5678'.padEnd(40, '0'), names: ['test'] }
    await watcher.poll('ws', projectId, th.id)
    await runner.settled()
    expect(told()[0]).toContain('- CI / test (also fails on main at abc1234)')
    expect(told()[0]).toContain('- CI / lint\n')
    expect(told()[0]).toContain('it is not caused by your change')
  })

  it('tells the checks as before when the base branch cannot be read', async () => {
    const th = threadWithPr()
    github.view.statusCheckRollup = [{ name: 'test', status: 'COMPLETED', conclusion: 'FAILURE' }]
    github.view.baseRefName = 'main'
    await watcher.poll('ws', projectId, th.id)
    await runner.settled()
    expect(told()[0]).not.toContain('also fails')
  })

  it('LST-1: tells the thread what the automatic review found, five times a day at most, and a comment of a person after that too', async () => {
    const th = threadWithPr()
    const login = await github.viewerLogin()
    const finding = (id: number) => ({ id, user: { login, type: 'Bot' }, author_association: 'NONE', body: `Finding ${id}\n\n<!-- nexgile-review:finding:01a2ceeb-b4ef-72e0-850b-${String(id).padStart(12, '0')} -->`, path: 'a.ts', line: 1 })
    const look = async () => {
      nowMs += 3 * 60_000
      await watcher.poll('ws', projectId, th.id)
      await runner.settled()
      endTurn()
      await runner.settled()
    }
    for (let id = 1; id <= 7; id++) {
      github.inline.push(finding(id))
      await look()
    }
    const found = () => told().flatMap(text => /Finding \d+/.exec(text) ?? [])
    expect(found()).toEqual([1, 2, 3, 4, 5].map(id => `Finding ${id}`))
    github.inline.push({ id: 20, user: { login: 'maintainer' }, author_association: 'MEMBER', body: 'And a word of mine.', path: 'a.ts', line: 1 })
    await look()
    expect(told().at(-1)).toContain('And a word of mine.')
    nowMs += 25 * 60 * 60_000
    github.inline.push(finding(8))
    await look()
    expect(found().at(-1)).toBe('Finding 8')
  })

  it('killed while it merges: the comment that the thread was told before is not told again', async () => {
    threadWithPr({ mergeWhenReady: true })
    github.view = ready(github.view)
    github.inline = [{ id: 5, user: { login: 'maintainer' }, author_association: 'MEMBER', body: 'A word about the name.', path: 'a.ts', line: 1 }]
    const merge = github.prMerge.bind(github)
    let isDead = () => {}
    const dead = new Promise<void>(resolve => { isDead = resolve })
    github.prMerge = async () => { isDead(); await new Promise(() => {}) }
    await Promise.race([watcher.tick(), dead])
    expect(told()).toHaveLength(1)
    endTurn()
    github.prMerge = merge
    start()
    nowMs += 3 * 60_000
    await watcher.tick()
    await runner.settled()
    expect(told().filter(m => m.includes('A word about the name.'))).toHaveLength(1)
    expect(github.merged).toEqual([7])
  })

  it('Merge when ready merges the other repository\'s PR first, then its own, and resolves the thread once both are merged', async () => {
    const { th } = threadWithTwoPrs({ mergeWhenReady: true })
    github.view = ready(github.view)
    github.others.set(12, ready(github.others.get(12)!))
    await watcher.tick()
    await runner.settled()
    expect(github.merged).toEqual([12])
    expect(news()).toContain('merge_waits')
    const waits = readProjectChat(root, slug).find(e => e.kind === 'event' && e.news === 'merge_waits')
    expect(waits).toMatchObject({ number: 7, detail: '#12 (api)' })

    nowMs += 3 * 60_000
    await watcher.tick()
    await runner.settled()
    expect(get(th.id).repos?.[0]?.pr?.state).toBe('merged')
    expect(news()).toContain('merged_waiting')
    expect(get(th.id).resolvedAt).toBeUndefined()
    expect(github.merged).toEqual([12, 7])

    nowMs += 3 * 60_000
    await watcher.tick()
    await runner.settled()
    expect(get(th.id).pr?.state).toBe('merged')
    expect(get(th.id).resolvedAt).toBeDefined()
    expect(news().at(-1)).toBe('merged')
  })

  it('reads a project\'s PRs at its own interval', async () => {
    updateProject(root, slug, { threadSettings: { prPollMinutes: 15 } } as never)
    threadWithPr()
    await watcher.tick()
    expect(github.reads).toBe(1)
    nowMs += 3 * 60_000
    await watcher.tick()
    expect(github.reads).toBe(1)
    nowMs += 13 * 60_000
    await watcher.tick()
    expect(github.reads).toBe(2)
  })
})

describe('the base branch\'s checks (THR-16)', () => {
  it('reads failing check runs and statuses, and the commit', () => {
    const runs = JSON.stringify({ check_runs: [
      { name: 'test', conclusion: 'failure', head_sha: 'a'.repeat(40) },
      { name: 'lint', conclusion: 'success', head_sha: 'a'.repeat(40) },
      { name: 'e2e', conclusion: 'timed_out', head_sha: 'a'.repeat(40) },
    ] })
    const statuses = JSON.stringify({ sha: 'a'.repeat(40), statuses: [{ context: 'ci/legacy', state: 'error' }, { context: 'ci/ok', state: 'success' }] })
    expect(parseBaseFailures('main', runs, statuses)).toEqual({ branch: 'main', sha: 'a'.repeat(40), names: ['test', 'e2e', 'ci/legacy'] })
    expect(() => parseBaseFailures('main', 'nope', statuses)).toThrow()
  })
})
