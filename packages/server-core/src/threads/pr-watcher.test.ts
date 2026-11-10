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
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createProject, loadProject, loadProjectById } from '@nexgile/shared/projects'
import { getThreadMergeGrant, setThreadMergeGrant } from '@nexgile/shared/agent'
import { appendProjectChatEntry, newThreadsId, readProjectChat, readThreadsIndex, updateThreads, type ThreadRecord } from '@nexgile/shared/threads'
import { THREAD_MERGE_GRANT_MS, threadMergeRefusal, type PrInlineComment, type PrView } from '@nexgile/shared/threads/pr-watch'
import { DEFAULT_THREADS_SETTINGS } from '@nexgile/shared/threads/settings'
import type { ThreadMergeMethod, ThreadPr } from '@nexgile/shared/threads/types'
import type { SessionCompletionEvent } from '../sessions/SessionManager'
import { ThreadPrWatcher, type PrWatchGitHub } from './pr-watcher'
import { ThreadRunner, type ThreadRunnerSessions } from './runner'
import { ThreadGitHub, type CommandRunner } from './github'

const HEAD = 'c'.repeat(40)

class FakeSessions {
  readonly sent = new Map<string, string[]>()
  private readonly complete = new Set<(evt: SessionCompletionEvent) => void>()
  readonly api = {
    createSession: async () => ({ id: 'new' }) as never,
    sendMessage: async (sessionId: string, message: string) => { this.sent.set(sessionId, [...(this.sent.get(sessionId) ?? []), message]) },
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
  inline: PrInlineComment[] = []
  merges: Array<{ method: ThreadMergeMethod; head: string }> = []
  refuseMerge?: string
  async prView() { return structuredClone(this.view) }
  async prInlineComments() { return structuredClone(this.inline) }
  async viewerLogin() { return 'me' }
  async mergeMethod() { return 'squash' as const }
  async prMerge(_cwd: string, _pr: unknown, options: { method: ThreadMergeMethod; head: string }) {
    if (this.refuseMerge) throw new Error(this.refuseMerge)
    this.merges.push(options)
    this.view = { ...this.view, state: 'MERGED' }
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

beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), 'thr16-')))
  root = join(dir, 'workspace')
  folder = join(dir, 'shop')
  mkdirSync(folder)
  const project = createProject(root, { name: 'Shop', workingDirectory: folder })
  slug = project.slug
  projectId = project.id
  sessions = new FakeSessions()
  const resolve = (_ws: string, idOrSlug: string) => loadProject(root, idOrSlug) ?? loadProjectById(root, idOrSlug)!
  runner = new ThreadRunner(
    { sessions: sessions.api, settings: () => DEFAULT_THREADS_SETTINGS, changed: () => {}, isFolderTrusted: () => true },
    resolve,
  )
  github = new FakeGitHub()
  nowMs = Date.parse('2026-11-10T12:00:00.000Z')
  watcher = new ThreadPrWatcher(
    {
      projects: () => [{ workspaceId: 'ws', projectId }],
      resolve,
      pollMinutes: () => 2,
      place: (project, thread) => runner.prPlaceOf(project, thread),
      notifyThread: (ws, pid, tid, text) => runner.notifyFromGitHub(ws, pid, tid, text),
      resolveThread: (ws, pid, tid) => runner.resolveThread(ws, pid, tid, 'coordinator'),
      endMergeGrant: (thread) => runner.endMergeGrant(thread.sessionId),
      changed: () => {},
      now: () => new Date(nowMs),
    },
    github,
    { setInterval: () => 1, clearInterval: () => {} },
  )
})

afterEach(() => {
  setThreadMergeGrant('s1', undefined)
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
    github.view = { ...github.view, mergeable: 'CONFLICTING', mergeStateStatus: 'DIRTY', headRefOid: 'd'.repeat(40) }
    await watcher.poll('ws', projectId, th.id)
    await runner.settled()
    await watcher.poll('ws', projectId, th.id)
    await runner.settled()
    expect(news()).toEqual(['ready', 'conflict'])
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

  it('says once when GitHub refuses the merge, and tries again when the PR changes', async () => {
    const th = threadWithPr({ mergeWhenReady: true })
    github.view.reviewDecision = 'APPROVED'
    github.refuseMerge = 'Required status check "deploy" is expected.'
    await watcher.poll('ws', projectId, th.id)
    await runner.settled()
    await watcher.poll('ws', projectId, th.id)
    await runner.settled()
    expect(news().filter(n => n === 'merge_failed')).toHaveLength(1)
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
