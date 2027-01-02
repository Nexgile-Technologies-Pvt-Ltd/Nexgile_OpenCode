/**
 * THR-24 (#165): Threads' limits, Pause / Resume, and chats brought into projects.
 *
 * - Daily cap: a start over it is refused with the reason (new threads of every workspace's
 *   projects count), and the project chat says so once.
 * - Cost limit: no Queued thread starts while the project's spend is at its limit.
 * - A failed request is tried again by itself up to three times (Retrying automatically (n/3)),
 *   a provider limit waits for its reset; then the thread is Failed.
 * - A thread run again after an hour idle: the project chat says how long, and about how many tokens.
 * - Pause stops working threads (Stopped: the project is paused), starts nothing, refuses the
 *   chat's messages and holds messages for idle threads; Resume starts what waited.
 * - Continue This Chat as a Project makes a project named after the chat with its folder, and
 *   its coordinator reads the chat; Move This Chat to a Thread moves the chat, with its folder's
 *   changes, into a worktree of a thread.
 */

import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { getThreadReportCallbacks, forgetThreadSessions, parseError } from '@nexgile/shared/agent'
import { addTrustedFolder, removeTrustedFolder } from '@nexgile/shared/config'
import { createProject, loadWorkspaceProjects, updateProject } from '@nexgile/shared/projects'
import { appendProjectChatEntry, newThreadsId, readProjectChat, readThreadsIndex, updateThreads, type ThreadRecord } from '@nexgile/shared/threads'
import { endOfLocalDay } from '@nexgile/shared/threads/limits'
import { threadState } from '@nexgile/shared/threads/state'
import { DEFAULT_THREADS_SETTINGS, type ThreadsSettings } from '@nexgile/shared/threads/settings'
import type { CreateSessionOptions } from '@nexgile/shared/protocol'
import type { SessionCompletionEvent } from '../sessions/SessionManager'
import { ThreadsService } from './service'
import { ThreadWorktrees } from './worktrees'

interface Sent { sessionId: string; text: string; hidden?: boolean; sender?: string }

class FakeSessions {
  readonly created: Array<CreateSessionOptions & { id: string }> = []
  readonly sent: Sent[] = []
  readonly cancelled: string[] = []
  readonly chats = new Map<string, { name: string; workingDirectory?: string; isProcessing?: boolean; projectId?: string; parentSessionId?: string; messages: Array<{ role: string; content: string }> }>()
  usage: { spentUsd: number; limitUsd?: number; reached: boolean } | null = null
  contextTokens = 0
  private readonly complete = new Set<(evt: SessionCompletionEvent) => void>()
  private readonly turns = new Map<string, () => void>()
  private readonly activity = new Map<string, (event?: { type: string; parentToolUseId?: string }) => void>()

  readonly api = {
    createSession: async (_ws: string, options?: CreateSessionOptions) => {
      const id = `s${this.created.length + 1}`
      this.created.push({ ...options!, id })
      return { id } as never
    },
    sendMessage: (sessionId: string, text: string, _a?: unknown, _b?: unknown, options?: { hidden?: boolean; sender?: string }) => {
      this.sent.push({ sessionId, text, ...(options?.hidden ? { hidden: true } : {}), ...(options?.sender ? { sender: options.sender } : {}) })
      return new Promise<void>(resolve => { this.turns.set(sessionId, resolve) })
    },
    onSessionComplete: (listener: (evt: SessionCompletionEvent) => void) => {
      this.complete.add(listener)
      return () => { this.complete.delete(listener) }
    },
    onSessionActivity: (sessionId: string, listener: (event?: { type: string; parentToolUseId?: string }) => void) => {
      this.activity.set(sessionId, listener)
      return () => { this.activity.delete(sessionId) }
    },
    cancelProcessing: async (sessionId: string) => {
      this.cancelled.push(sessionId)
      this.end(sessionId, 'interrupted')
    },
    isWaitingForPerson: () => false,
    getSession: async (sessionId: string) => {
      const chat = this.chats.get(sessionId)
      return chat ? { id: sessionId, isProcessing: false, ...chat } as never : null
    },
    getSessionSnapshot: (sessionId: string) => (this.chats.has(sessionId) || sessionId ? { id: sessionId, tokenUsage: { inputTokens: 0, outputTokens: 0, totalTokens: 0, contextTokens: this.contextTokens, costUsd: 0 } } as never : null),
    getProjectUsage: async () => this.usage as never,
    updateWorkingDirectory: (sessionId: string, path: string) => {
      const chat = this.chats.get(sessionId)
      if (chat) chat.workingDirectory = path
    },
    setSessionProjectId: async (sessionId: string, projectId: string | null) => {
      const chat = this.chats.get(sessionId)
      if (chat) chat.projectId = projectId ?? undefined
    },
    setSessionThinkingLevel: () => {},
  }

  end(sessionId: string, reason: SessionCompletionEvent['reason'] = 'complete', finalText?: string, errorText?: string, errorCode?: string) {
    for (const l of [...this.complete]) l({ sessionId, workspaceId: 'ws', reason, finalText, ...(errorText ? { errorText } : {}), ...(errorCode ? { errorCode } : {}) })
    this.turns.get(sessionId)?.()
  }

  /** The session's agent did something: it wrote (`text_delta`) or called a tool. */
  step(sessionId: string, type = 'tool_start') { this.activity.get(sessionId)?.({ type }) }

  sentTo(sessionId: string): Sent[] { return this.sent.filter(s => s.sessionId === sessionId) }
}

let dir: string
let root: string
let otherRoot: string
let folder: string
let sessions: FakeSessions
let settings: ThreadsSettings
let service: ThreadsService

const git = (cwd: string, args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8', env: { ...process.env, GIT_CONFIG_NOSYSTEM: '1' } }).trim()

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'thr24-'))
  root = join(dir, 'workspace')
  otherRoot = join(dir, 'other-workspace')
  folder = join(dir, 'shop')
  mkdirSync(folder, { recursive: true })
  sessions = new FakeSessions()
  settings = { ...DEFAULT_THREADS_SETTINGS, maxAtOnce: 3, defaultIsolation: 'folder' }
  service = new ThreadsService({
    resolveWorkspaceRoot: () => root,
    workspaceRoots: () => [root, otherRoot],
    sessions: sessions.api as never,
    settings: () => settings,
    onChanged: () => {},
    worktrees: new ThreadWorktrees({ base: join(dir, 'worktrees'), hooksBase: join(dir, 'hooks') }),
  })
  // Every folder here is trusted.
  addTrustedFolder(folder)
})

afterEach(() => {
  // The runners leave their chats marked as threads: a later test file's chat 's1' would be one (DSK-13)
  forgetThreadSessions()
  removeTrustedFolder(folder)
  rmSync(dir, { recursive: true, force: true })
})

function addThread(workspaceRoot: string, slug: string, over: Partial<ThreadRecord> = {}): ThreadRecord {
  const thread: ThreadRecord = {
    id: newThreadsId('thr'), title: over.title ?? 'Fix it', task: 'Fix it', createdAt: new Date().toISOString(),
    folder, isolation: 'folder', waitsFor: [], doneWhen: [], labels: [], ...over,
  }
  updateThreads(workspaceRoot, slug, threads => { threads.push(thread) })
  appendProjectChatEntry(workspaceRoot, slug, { id: newThreadsId('msg'), at: thread.createdAt, kind: 'thread_card', threadId: thread.id, title: thread.title })
  return thread
}

const record = (slug: string, id: string) => readThreadsIndex(root, slug).threads.find(th => th.id === id)!
const events = (slug: string) => readProjectChat(root, slug).flatMap(e => (e.kind === 'event' ? [e] : []))
const until = async (check: () => boolean, ms = 3000) => {
  const end = Date.now() + ms
  while (!check()) {
    if (Date.now() > end) throw new Error('timed out')
    await new Promise(r => setTimeout(r, 5))
  }
}

describe('Daily cap', () => {
  it('refuses a new thread once every project together started the cap today, with the reason, said once in the chat', async () => {
    settings = { ...settings, dailyCap: 2 }
    const other = createProject(otherRoot, { name: 'Other' })
    addThread(otherRoot, other.slug, { title: 'Today 1' })
    addThread(otherRoot, other.slug, { title: 'Yesterday', createdAt: new Date(Date.now() - 2 * 86_400_000).toISOString() })
    const project = createProject(root, { name: 'Shop' })
    updateProject(root, project.slug, { threadSettings: { startPolicy: 'start' } })
    addThread(root, project.slug, { title: 'Today 2' })
    expect(service.threadsMadeToday()).toBe(2)

    service.coordinator.postMessage('ws', project.id, 'Add a health check')
    await until(() => sessions.sent.length > 0)
    const tools = service.coordinator.toolCallbacksFor(sessions.sent[0]!.sessionId)!
    await expect(tools.startThread({ title: 'Health check', task: 'Add GET /health' })).rejects.toThrow('The daily cap is reached: 2 new threads a day')
    await expect(tools.startThread({ title: 'Health check', task: 'Add GET /health' })).rejects.toThrow('daily cap')
    expect(readThreadsIndex(root, project.slug).threads.map(th => th.title)).toEqual(['Today 2'])
    const [said, ...more] = events(project.slug).filter(e => e.event === 'daily_cap')
    expect(more).toEqual([])
    expect(said).toMatchObject({ count: 2, until: new Date(endOfLocalDay(Date.now())).toISOString() })

    // Raised: it starts.
    settings = { ...settings, dailyCap: 3 }
    const started = await tools.startThread({ title: 'Health check', task: 'Add GET /health' })
    expect(started.threadId).toBeTruthy()
  })
})

describe('Cost limit', () => {
  it('starts no Queued thread while the spend is at the limit, and says so once', async () => {
    const project = createProject(root, { name: 'Shop', workingDirectory: folder })
    const queued = addThread(root, project.slug)
    sessions.usage = { spentUsd: 5, limitUsd: 5, reached: true }
    await service.runner.schedule('ws', project.id)
    await service.runner.schedule('ws', project.id)
    expect(threadState(record(project.slug, queued.id))).toBe('queued')
    expect(events(project.slug).filter(e => e.event === 'cost_limit')).toHaveLength(1)

    sessions.usage = { spentUsd: 5, limitUsd: 10, reached: false }
    await service.runner.schedule('ws', project.id)
    expect(threadState(record(project.slug, queued.id))).toBe('working')
  })
})

describe('Trying again', () => {
  const fast = { failed: () => 5, providerLimit: () => 5 }

  it('tries a failed request again up to three times, hidden, then the thread is Failed', async () => {
    const project = createProject(root, { name: 'Shop', workingDirectory: folder })
    const th = addThread(root, project.slug)
    ;(service.runner as unknown as { host: { retryDelays: typeof fast } }).host.retryDelays = fast
    await service.runner.schedule('ws', project.id)
    const sessionId = record(project.slug, th.id).sessionId!
    for (const attempt of [1, 2, 3]) {
      sessions.end(sessionId, 'error', 'socket hang up')
      const now = record(project.slug, th.id)
      expect(now.retry).toMatchObject({ kind: 'failed', attempt })
      expect(threadState(now)).toBe('working')
      await until(() => sessions.sentTo(sessionId).filter(s => s.hidden).length === attempt)
    }
    expect(sessions.sentTo(sessionId).at(-1)!.text).toContain('tries it again by itself (3/3)')
    // The app's words, not the person's: its Steps say so
    expect(sessions.sentTo(sessionId).at(-1)!.sender).toBe('app')
    sessions.end(sessionId, 'error', 'socket hang up')
    const failed = record(project.slug, th.id)
    expect(threadState(failed)).toBe('failed')
    expect(failed.retry).toBeUndefined()
  })

  it('a request that got its answer ends the tries: the card says nothing of them, and the next failure has three again', async () => {
    const project = createProject(root, { name: 'Shop', workingDirectory: folder })
    const th = addThread(root, project.slug)
    ;(service.runner as unknown as { host: { retryDelays: typeof fast } }).host.retryDelays = fast
    await service.runner.schedule('ws', project.id)
    const sessionId = record(project.slug, th.id).sessionId!
    const triedAgain = () => sessions.sentTo(sessionId).filter(s => s.text.includes('tries it again by itself')).length
    const failsAndIsSentAgain = async () => {
      const before = triedAgain()
      sessions.end(sessionId, 'error', 'socket hang up')
      await until(() => triedAgain() === before + 1)
    }
    // Five lost connections of one long turn, with work between them.
    for (let lost = 1; lost <= 5; lost++) {
      await failsAndIsSentAgain()
      expect(record(project.slug, th.id).retry).toMatchObject({ kind: 'failed', attempt: 1 })
      // The beginning of an answer is no answer yet: it may break off again.
      sessions.step(sessionId, 'text_delta')
      expect(record(project.slug, th.id).retry?.attempt).toBe(1)
      sessions.step(sessionId)
      expect(record(project.slug, th.id).retry).toBeUndefined()
      expect(threadState(record(project.slug, th.id))).toBe('working')
    }
    // Without an answer between them, the third try is the last.
    for (let lost = 1; lost <= 3; lost++) await failsAndIsSentAgain()
    sessions.end(sessionId, 'error', 'socket hang up')
    expect(threadState(record(project.slug, th.id))).toBe('failed')
  })

  it('waits for a provider limit to reset, and a turn that then works clears the wait', async () => {
    const project = createProject(root, { name: 'Shop', workingDirectory: folder })
    const th = addThread(root, project.slug)
    ;(service.runner as unknown as { host: { retryDelays: typeof fast } }).host.retryDelays = fast
    await service.runner.schedule('ws', project.id)
    const sessionId = record(project.slug, th.id).sessionId!
    for (let i = 1; i <= 5; i++) {
      sessions.end(sessionId, 'error', '429 Too Many Requests: rate limit reached')
      expect(record(project.slug, th.id).retry).toMatchObject({ kind: 'provider_limit', attempt: i })
      await until(() => sessions.sentTo(sessionId).filter(s => s.hidden).length === i)
    }
    expect(sessions.sentTo(sessionId).at(-1)!.text).toContain('rate or usage limit')
    await getThreadReportCallbacks(sessionId)!.report({ outcome: 'finished', summary: 'Done.', did: '' })
    sessions.end(sessionId, 'complete', 'Done.')
    const done = record(project.slug, th.id)
    expect(threadState(done)).toBe('finished')
    expect(done.retry).toBeUndefined()
  })

  it('what the provider said is the error row of the turn: a limit is a limit, whatever the agent wrote before', async () => {
    const project = createProject(root, { name: 'Shop', workingDirectory: folder })
    const th = addThread(root, project.slug)
    ;(service.runner as unknown as { host: { retryDelays: unknown } }).host.retryDelays = { failed: () => 60_000, providerLimit: () => 60_000 }
    await service.runner.schedule('ws', project.id)
    const sessionId = record(project.slug, th.id).sessionId!
    const tooMany = parseError(new Error('429 {"error":{"type":"rate_limit_error"}}')).message
    sessions.end(sessionId, 'error', undefined, tooMany)
    expect(record(project.slug, th.id).retry).toMatchObject({ kind: 'provider_limit', attempt: 1, detail: tooMany })
    // an agent that wrote about a quota did not run into one
    sessions.end(sessionId, 'error', 'I added the quota of 429 orders.', 'socket hang up')
    expect(record(project.slug, th.id).retry).toMatchObject({ kind: 'failed', attempt: 1, detail: 'socket hang up' })
  })

  it('Stop ends the wait', async () => {
    const project = createProject(root, { name: 'Shop', workingDirectory: folder })
    const th = addThread(root, project.slug)
    ;(service.runner as unknown as { host: { retryDelays: unknown } }).host.retryDelays = { failed: () => 60_000 }
    await service.runner.schedule('ws', project.id)
    sessions.end(record(project.slug, th.id).sessionId!, 'error', 'boom')
    expect(record(project.slug, th.id).retry?.attempt).toBe(1)
    await service.runner.stop('ws', project.id, th.id)
    expect(threadState(record(project.slug, th.id))).toBe('stopped')
    expect(record(project.slug, th.id).retry).toBeUndefined()
  })
})

describe('The company that runs the model has a bad day', () => {
  type Inner = { host: { retryDelays?: unknown; providerBackMs?: number }; isKeepingAwake(): boolean; providerMayAnswer(): void }
  const inner = () => service.runner as unknown as Inner
  const asked = (sessionId: string) => sessions.sentTo(sessionId).filter(s => s.hidden && /The wait is over|tries it again by itself/.test(s.text)).length
  const unpaid = parseError(new Error('402 Insufficient Balance'))
  const away = parseError(new Error('503 Service Unavailable'))
  const fails = (sessionId: string, error: { code: string; message: string }) => sessions.end(sessionId, 'error', undefined, error.message, error.code)

  async function started(count = 1) {
    const project = createProject(root, { name: 'Shop', workingDirectory: folder })
    const threads = Array.from({ length: count }, (_, n) => addThread(root, project.slug, { title: `Part ${n + 1}` }))
    await service.runner.schedule('ws', project.id)
    return { project, threads, sessionOf: (n: number) => record(project.slug, threads[n]!.id).sessionId!, of: (n: number) => record(project.slug, threads[n]!.id) }
  }

  it('away for ten minutes: after three quick tries it waits, and goes on when the provider answers', async () => {
    inner().host.retryDelays = { failed: () => 2, providerLimit: () => 2 }
    const { of, sessionOf } = await started()
    for (let n = 1; n <= 12; n++) {
      fails(sessionOf(0), away)
      expect(of(0).retry).toMatchObject(n <= 3 ? { kind: 'failed', attempt: n } : { kind: 'provider_limit', trouble: 'away', attempt: n - 3, detail: away.message })
      expect(threadState(of(0))).toBe('working')
      await until(() => asked(sessionOf(0)) === n)
    }
    expect(sessions.sentTo(sessionOf(0)).at(-1)!.text).toContain('gave no answer. The wait is over')
    sessions.step(sessionOf(0))
    expect(of(0).retry).toBeUndefined()
    // the next bad moment begins with quick tries again
    fails(sessionOf(0), away)
    expect(of(0).retry).toMatchObject({ kind: 'failed', attempt: 1 })
  })

  it('an account without money: nobody is asked three times, and it goes on at once when somebody repairs the connection', async () => {
    Object.assign(inner().host, { retryDelays: { providerLimit: () => 60_000 }, providerBackMs: 2 })
    const { project, of, sessionOf, threads } = await started(3)
    for (const n of [0, 1, 2]) fails(sessionOf(n), unpaid)
    for (const n of [0, 1, 2]) expect(of(n).retry).toMatchObject({ kind: 'provider_limit', trouble: 'account', attempt: 1, detail: unpaid.message })
    expect(inner().isKeepingAwake()).toBe(false)
    expect([0, 1, 2].map(n => asked(sessionOf(n)))).toEqual([0, 0, 0])
    await service.runner.stop('ws', project.id, threads[2]!.id)
    inner().providerMayAnswer()
    await until(() => asked(sessionOf(0)) === 1 && asked(sessionOf(1)) === 1)
    expect(inner().isKeepingAwake()).toBe(true)
    // a second sign changes nothing for what is on its way, and nothing for the one that a person stopped
    inner().providerMayAnswer()
    await Bun.sleep(20)
    expect([0, 1, 2].map(n => asked(sessionOf(n)))).toEqual([1, 1, 0])
    expect(threadState(of(2))).toBe('stopped')
  })

  it('one that has an answer again wakes the others, with a tool or only with words', async () => {
    Object.assign(inner().host, { retryDelays: { providerLimit: (attempt: number) => (attempt === 1 ? 60_000 : 2) }, providerBackMs: 2 })
    const { of, sessionOf } = await started(3)
    fails(sessionOf(1), unpaid)
    fails(sessionOf(2), unpaid)
    fails(sessionOf(0), unpaid)
    inner().providerMayAnswer()
    await until(() => [0, 1, 2].every(n => asked(sessionOf(n)) === 1))
    // not repaired after all: two wait on, and the first is asked again earlier
    inner().host.retryDelays = { providerLimit: () => 60_000 }
    fails(sessionOf(1), unpaid)
    fails(sessionOf(2), unpaid)
    expect(of(1).retry).toMatchObject({ attempt: 2 })
    sessions.step(sessionOf(0))
    await until(() => asked(sessionOf(1)) === 2 && asked(sessionOf(2)) === 2)
    fails(sessionOf(2), unpaid)
    await getThreadReportCallbacks(sessionOf(1))!.report({ outcome: 'finished', summary: 'Done.', did: '' })
    sessions.end(sessionOf(1), 'complete', 'Done.')
    await until(() => asked(sessionOf(2)) === 3)
  })

  it('a limit is not over for everybody because one got through', async () => {
    Object.assign(inner().host, { retryDelays: { providerLimit: () => 60_000 }, providerBackMs: 2 })
    const { of, sessionOf } = await started(2)
    const limited = parseError(new Error('429 Too Many Requests'))
    fails(sessionOf(0), limited)
    inner().providerMayAnswer()
    await Bun.sleep(20)
    expect(asked(sessionOf(0))).toBe(0)
    expect(of(0).retry).toMatchObject({ trouble: 'limit' })
  })

  it('a restart meanwhile: it waits on, and does not stop', async () => {
    inner().host.retryDelays = { failed: () => 60_000, providerLimit: () => 60_000 }
    const { project, of, sessionOf } = await started(2)
    fails(sessionOf(0), unpaid)
    fails(sessionOf(1), away)
    const waits = of(0).retry!
    const again = new ThreadsService({ resolveWorkspaceRoot: () => root, workspaceRoots: () => [root], sessions: sessions.api as never, settings: () => settings, onChanged: () => {}, worktrees: new ThreadWorktrees({ base: join(dir, 'worktrees'), hooksBase: join(dir, 'hooks') }) })
    ;(again.runner as unknown as Inner).host.providerBackMs = 2
    await again.runner.schedule('ws', project.id)
    expect(threadState(of(0))).toBe('working')
    expect(of(0).retry).toEqual(waits)
    // a quick try that a restart cut off: as any work that it cut off
    expect(of(1)).toMatchObject({ stopped: { reason: 'app_closed' } })
    ;(again.runner as unknown as Inner).providerMayAnswer()
    await until(() => asked(sessionOf(0)) === 1)
  })

  it('a program of ours that ended is no bad day of the provider: three tries, then it is Failed', async () => {
    inner().host.retryDelays = { failed: () => 2, providerLimit: () => 2 }
    const { of, sessionOf } = await started()
    for (let n = 1; n <= 3; n++) {
      fails(sessionOf(0), { code: 'unknown_error', message: 'Something went wrong.' })
      await until(() => asked(sessionOf(0)) === n)
    }
    fails(sessionOf(0), { code: 'unknown_error', message: 'Something went wrong.' })
    expect(threadState(of(0))).toBe('failed')
  })
})

describe('A thread idle for a long time', () => {
  it('says in the chat how long it sat idle and about how many tokens it reads again', async () => {
    const project = createProject(root, { name: 'Shop', workingDirectory: folder })
    const th = addThread(root, project.slug)
    await service.runner.schedule('ws', project.id)
    const sessionId = record(project.slug, th.id).sessionId!
    sessions.end(sessionId, 'complete', 'Done.')
    // An hour and a half ago.
    updateThreads(root, project.slug, threads => { threads[0]!.lastActivityAt = new Date(Date.now() - 90 * 60_000).toISOString() })
    sessions.contextTokens = 48_000
    await service.runner.sendFromPerson('ws', project.id, th.id, 'Also add a test')
    expect(events(project.slug).filter(e => e.event === 'idle_wake')).toEqual([expect.objectContaining({ threadId: th.id, minutes: 90, tokens: 48_000 })])
    // Not again for a thread that just worked.
    sessions.end(sessionId, 'complete', 'Done.')
    await service.runner.sendFromPerson('ws', project.id, th.id, 'Thanks')
    expect(events(project.slug).filter(e => e.event === 'idle_wake')).toHaveLength(1)
  })
})

describe('Pause and Resume', () => {
  it('stops working threads, starts nothing, refuses messages, holds messages for idle threads; Resume goes on', async () => {
    settings = { ...settings, maxAtOnce: 1 }
    const project = createProject(root, { name: 'Shop', workingDirectory: folder })
    const first = addThread(root, project.slug, { title: 'First' })
    const idle = addThread(root, project.slug, { title: 'Idle', sessionId: 'idle-session', lastReport: { at: new Date().toISOString(), report: { outcome: 'finished', summary: 'ok', asked: '', did: '', assumed: [], couldNotReach: [], doneWhen: [] } } })
    const second = addThread(root, project.slug, { title: 'Second' })
    await service.runner.schedule('ws', project.id)
    expect(threadState(record(project.slug, first.id))).toBe('working')

    await service.pauseProject('ws', project.id)
    expect(record(project.slug, first.id).stopped?.reason).toBe('paused')
    expect(threadState(record(project.slug, first.id))).toBe('stopped')
    await service.runner.schedule('ws', project.id)
    expect(threadState(record(project.slug, second.id))).toBe('queued')
    expect(() => service.coordinator.postMessage('ws', project.id, 'hello')).toThrow('"Shop" is paused. Resume it to send messages.')
    expect(service.getProjectState('ws', project.id).pausedAt).toBeTruthy()
    expect(service.getSummaries('ws')[project.id]).toMatchObject({ paused: true })

    // The coordinator's message for an idle thread waits for it.
    service.runner.messageThread('ws', project.id, idle.id, 'Use the new API')
    expect(record(project.slug, idle.id).pendingNotes).toEqual(['Use the new API'])
    expect(sessions.sentTo('idle-session')).toEqual([])

    // The person's own words start no thread either: they go back into its box. One that has not started keeps them in its task
    await expect(service.runner.sendFromPerson('ws', project.id, idle.id, 'Add Saturday')).rejects.toThrow('"Shop" is paused. Resume it to send messages.')
    await expect(service.runner.sendFromPerson('ws', project.id, idle.id, '/compact')).rejects.toThrow('"Shop" is paused. Resume it to send messages.')
    expect(threadState(record(project.slug, idle.id))).toBe('finished')
    expect(record(project.slug, idle.id).personSaid).toBeUndefined()
    expect(sessions.sentTo('idle-session')).toEqual([])
    expect(await service.runner.sendFromPerson('ws', project.id, second.id, 'With tests')).toBe('added')
    expect(threadState(record(project.slug, second.id))).toBe('queued')

    await service.resumeProject('ws', project.id)
    expect(service.getProjectState('ws', project.id).pausedAt).toBeUndefined()
    // Sent once its turn's start is noted (THR-11), a moment later.
    for (let i = 0; i < 100 && sessions.sentTo('idle-session').length === 0; i++) await Bun.sleep(10)
    expect(sessions.sentTo('idle-session').map(s => s.text)).toEqual(['Use the new API'])
    expect(threadState(record(project.slug, idle.id))).toBe('working')
    expect(events(project.slug).map(e => e.event)).toEqual(['paused', 'resumed'])
  })
})

describe('Continue This Chat as a Project', () => {
  it('makes a project named after the chat, with its folder, whose coordinator reads the chat', async () => {
    sessions.chats.set('chat-1', {
      name: 'Plan the checkout redesign',
      workingDirectory: folder,
      messages: [
        { role: 'user', content: 'Let us redesign checkout.' },
        { role: 'assistant', content: 'Here is a plan: 1. cart 2. payment.' },
      ],
    })
    const result = await service.continueChatAsProject('ws', 'chat-1', {})
    expect(result.created).toBe(true)
    const project = loadWorkspaceProjects(root).find(p => p.config.id === result.projectId)!
    expect(project.config.name).toBe('Plan the checkout redesign')
    expect(project.config.workingDirectory).toBe(folder)
    expect(events(project.config.slug)).toEqual([expect.objectContaining({ event: 'continued_from_chat', title: 'Plan the checkout redesign', running: false })])
    expect(readThreadsIndex(root, project.config.slug).continuedFrom).toMatchObject({ sessionId: 'chat-1' })
    await until(() => sessions.sent.length > 0)
    const wake = sessions.sent[0]!.text
    expect(wake).toContain('This project continues the chat "Plan the checkout redesign".')
    expect(wake).toContain('Person: Let us redesign checkout.')
    expect(wake).toContain('Assistant: Here is a plan: 1. cart 2. payment.')
    expect(wake).toContain('post Setup recommendations')
  })

  it('brings the chat into an existing project with the person\'s message, and refuses a project\'s own chats', async () => {
    const existing = createProject(root, { name: 'Shop', workingDirectory: folder })
    sessions.chats.set('chat-2', { name: 'Fix login', workingDirectory: folder, messages: [{ role: 'user', content: 'Login fails' }] })
    const result = await service.continueChatAsProject('ws', 'chat-2', { projectId: existing.id })
    expect(result).toMatchObject({ created: false, projectId: existing.id })
    const chat = readProjectChat(root, existing.slug)
    expect(chat.find(e => e.kind === 'user_message')).toMatchObject({ text: 'Read the chat "Fix login" I brought into this workstream, and pick up where it left off.' })

    addThread(root, existing.slug, { sessionId: 'thread-chat' })
    sessions.chats.set('thread-chat', { name: 'A thread', messages: [] })
    await expect(service.continueChatAsProject('ws', 'thread-chat', {})).rejects.toThrow('already a workstream\'s coordinator or thread')
    // moved back to the person's folder, it is a chat of their own again
    updateThreads(root, existing.slug, threads => { threads.find(th => th.sessionId === 'thread-chat')!.movedToFolderAt = new Date().toISOString() })
    expect(await service.continueChatAsProject('ws', 'thread-chat', { projectId: existing.id })).toMatchObject({ created: false, projectId: existing.id })
    sessions.chats.set('sub', { name: 'Sub', parentSessionId: 'chat-2', messages: [] })
    await expect(service.continueChatAsProject('ws', 'sub', {})).rejects.toThrow('sub-task')
  })
})
