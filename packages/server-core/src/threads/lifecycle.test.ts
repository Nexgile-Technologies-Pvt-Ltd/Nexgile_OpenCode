/**
 * THR-23 (#164): around the app's life.
 *
 * - A thread the app's closing cut off shows Stopped when the app closed; the coordinator is told
 *   quietly at its next turn (no turn of its own), and Resume carries the thread on from where it
 *   stopped (refused while the project is paused).
 * - One window runs a project: the first that opens it; another sees it read-only and is refused
 *   changes, until the first closes.
 * - Archive stops the coordinator and working threads, starts nothing and refuses the chat until
 *   Unarchive; Resume then carries a stopped thread on.
 * - Delete removes the threads' worktrees with nothing unpushed and keeps the others.
 * - Notifications: a thread that needs the person, the coordinator's post, a finished task, a
 *   waiting thread raised again once, and none while the project is on screen.
 */

import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { forgetThreadSessions } from '@nexgile/shared/agent'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { addTrustedFolder, removeTrustedFolder } from '@nexgile/shared/config'
import { i18n } from '@nexgile/shared/i18n'
import { createProject, deleteProject, updateProject } from '@nexgile/shared/projects'
import { appendProjectChatEntry, newThreadsId, readProjectChat, readThreadsIndex, updateThreads, type ThreadRecord } from '@nexgile/shared/threads'
import { threadState } from '@nexgile/shared/threads/state'
import { DEFAULT_THREADS_SETTINGS, type ThreadsSettings } from '@nexgile/shared/threads/settings'
import type { CreateSessionOptions } from '@nexgile/shared/protocol'
import type { SessionCompletionEvent } from '../sessions/SessionManager'
import { ThreadsService } from './service'
import { threadIdKey } from '@nexgile/shared/threads/worktrees'
import { ThreadWorktrees } from './worktrees'
import type { ThreadNotification, ThreadWaitOver } from './notifier'

interface Sent { sessionId: string; text: string; hidden?: boolean }

class FakeSessions {
  readonly created: Array<CreateSessionOptions & { id: string }> = []
  readonly sent: Sent[] = []
  readonly cancelled: string[] = []
  readonly chats = new Map<string, { name: string; workingDirectory?: string; isProcessing?: boolean; projectId?: string; parentSessionId?: string; messages: Array<{ role: string; content: string }> }>()
  usage: { spentUsd: number; limitUsd?: number; reached: boolean } | null = null
  contextTokens = 0
  private readonly complete = new Set<(evt: SessionCompletionEvent) => void>()
  private readonly turns = new Map<string, () => void>()

  readonly api = {
    createSession: async (_ws: string, options?: CreateSessionOptions) => {
      const id = `s${this.created.length + 1}`
      this.created.push({ ...options!, id })
      return { id } as never
    },
    sendMessage: (sessionId: string, text: string, _a?: unknown, _b?: unknown, options?: { hidden?: boolean }) => {
      this.sent.push({ sessionId, text, ...(options?.hidden ? { hidden: true } : {}) })
      return new Promise<void>(resolve => { this.turns.set(sessionId, resolve) })
    },
    onSessionComplete: (listener: (evt: SessionCompletionEvent) => void) => {
      this.complete.add(listener)
      return () => { this.complete.delete(listener) }
    },
    onSessionActivity: () => () => {},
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

  end(sessionId: string, reason: SessionCompletionEvent['reason'] = 'complete', finalText?: string) {
    for (const l of [...this.complete]) l({ sessionId, workspaceId: 'ws', reason, finalText })
    this.turns.get(sessionId)?.()
  }

  sentTo(sessionId: string): Sent[] { return this.sent.filter(s => s.sessionId === sessionId) }
}

let dir: string
let root: string
let otherRoot: string
let folder: string
let sessions: FakeSessions
let settings: ThreadsSettings
let service: ThreadsService
const notified: ThreadNotification[] = []
const over: ThreadWaitOver[] = []
const timers: Array<{ fn: () => void; ms: number }> = []
const cleared = new Set<number>()
let focus: { focused: boolean; clientId: string | null } = { focused: false, clientId: null }

const git = (cwd: string, args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8', env: { ...process.env, GIT_CONFIG_NOSYSTEM: '1' } }).trim()

/** The service as an app that starts has it. */
const started = () => new ThreadsService({
  resolveWorkspaceRoot: () => root,
  workspaceRoots: () => [root, otherRoot],
  sessions: sessions.api as never,
  settings: () => settings,
  onChanged: () => {},
  worktrees: new ThreadWorktrees({ base: join(dir, 'worktrees'), hooksBase: join(dir, 'hooks') }),
  notify: (n) => { notified.push(n) },
  waitOver: (o) => { over.push(o) },
  focus: () => focus,
  notifierTimers: { setTimeout: (fn, ms) => timers.push({ fn, ms }) - 1, clearTimeout: (h) => { cleared.add(h as number) } },
})

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'thr23-'))
  root = join(dir, 'workspace')
  otherRoot = join(dir, 'other-workspace')
  folder = join(dir, 'shop')
  mkdirSync(folder, { recursive: true })
  sessions = new FakeSessions()
  settings = { ...DEFAULT_THREADS_SETTINGS, maxAtOnce: 3, defaultIsolation: 'folder' }
  service = started()
  notified.length = 0
  over.length = 0
  timers.length = 0
  cleared.clear()
  focus = { focused: false, clientId: null }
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


/** Runs the notifier's timers that are due (its settle timers, then any raise timer up to `ms`). */
function runTimers(upToMs = 1000): void {
  for (let i = 0; i < timers.length; i++) {
    const t = timers[i]!
    if (cleared.has(i) || t.ms > upToMs || (t as { done?: boolean }).done) continue
    ;(t as { done?: boolean }).done = true
    t.fn()
  }
}

describe('quitting the app mid-thread', () => {
  it('shows Stopped when the app closed, tells the coordinator quietly, and Resume carries the thread on', async () => {
    const project = createProject(root, { name: 'Shop', workingDirectory: folder })
    const cut = addThread(root, project.slug, { title: 'Cut off', sessionId: 'old-session', running: true })
    // The app opens again: the project's page opens it.
    await service.runner.schedule('ws', project.id)
    expect(record(project.slug, cut.id).stopped?.reason).toBe('app_closed')
    expect(threadState(record(project.slug, cut.id))).toBe('stopped')
    // The coordinator did not start a turn for it.
    expect(sessions.created).toHaveLength(0)

    // Not while the project is paused.
    await service.pauseProject('ws', project.id)
    await expect(service.runner.resumeStopped('ws', project.id)).rejects.toThrow('paused')
    await service.resumeProject('ws', project.id)

    expect(await service.runner.resumeStopped('ws', project.id)).toEqual([cut.id])
    await until(() => sessions.sentTo('old-session').length > 0)
    expect(sessions.sentTo('old-session')[0]!.text).toContain('The app closed while you were working')
    expect(threadState(record(project.slug, cut.id))).toBe('working')
    // RUN-08: the person's Resume is not counted as the runner's own
    expect(record(project.slug, cut.id).autoResumes).toBeUndefined()
    expect(record(project.slug, cut.id).stopped).toBeUndefined()
    // A thread that reported is not resumed.
    await expect(service.runner.resumeStopped('ws', project.id, [cut.id])).rejects.toThrow('nothing to resume')

    // The coordinator reads it at its next turn, with the person's message.
    service.coordinator.postMessage('ws', project.id, 'How is it going?')
    await until(() => sessions.sent.some(s => s.sessionId !== 'old-session'))
    const wake = sessions.sent.find(s => s.sessionId !== 'old-session')!.text
    expect(wake).toContain('Stopped when Nexgile Code stopped, before reporting: "Cut off"')
    expect(wake).toContain('How is it going?')
  })

  it('one that had asked somebody still needs them after the stop, and asks again once it goes on (#2305)', async () => {
    const project = createProject(root, { name: 'Shop', workingDirectory: folder })
    const asks = addThread(root, project.slug, { title: 'Asks', sessionId: 'old-session', running: true, needsYou: true })
    await service.runner.schedule('ws', project.id)
    const stopped = record(project.slug, asks.id)
    expect([stopped.stopped?.reason, stopped.stopped?.waited, stopped.needsYou, threadState(stopped)]).toEqual(['app_closed', true, undefined, 'needs_you'])
    expect(stopped.lastReport?.report.summary).toContain('It waited for an answer')
    expect(await service.runner.resumeStopped('ws', project.id, [asks.id], { automatic: true })).toEqual([asks.id])
    await until(() => sessions.sentTo('old-session').length > 0)
    expect(sessions.sentTo('old-session')[0]!.text).toContain('If you still need it, ask again.')
    expect(threadState(record(project.slug, asks.id))).toBe('working')
  })

  it('RUN-08: the cloud runner\'s own resume says the runner restarted and the record keeps when', async () => {
    const project = createProject(root, { name: 'Shop', workingDirectory: folder })
    const cut = addThread(root, project.slug, { title: 'Cut off', sessionId: 'old-session', running: true })
    await service.runner.schedule('ws', project.id)
    expect(record(project.slug, cut.id).stopped?.reason).toBe('app_closed')
    expect(await service.runner.resumeStopped('ws', project.id, [cut.id], { automatic: true })).toEqual([cut.id])
    await until(() => sessions.sentTo('old-session').length > 0)
    const told = sessions.sentTo('old-session')[0]!.text
    expect(told).toStartWith('The cloud runner stopped while you were working, before you reported, and started again by itself.')
    expect(told).not.toContain('the person reopened it')
    const resumes = record(project.slug, cut.id).autoResumes ?? []
    expect(resumes).toHaveLength(1)
    expect(Date.now() - Date.parse(resumes[0]!)).toBeLessThan(10_000)
    expect(threadState(record(project.slug, cut.id))).toBe('working')
  })

  /** A cut-off thread that is just being carried on: where its turn starts is kept until `go`, as Git does on a busy machine. */
  async function carriedOn() {
    const project = createProject(root, { name: 'Shop', workingDirectory: folder })
    const cut = addThread(root, project.slug, { title: 'Cut off', sessionId: 'old-session', running: true })
    await service.runner.schedule('ws', project.id)
    const { runner } = service
    const mark = runner.markTurnStart.bind(runner)
    let go = () => {}
    let fall = (_: Error) => {}
    const gate = new Promise<void>((resolve, reject) => { go = resolve; fall = reject })
    let begun = false
    runner.markTurnStart = async (...args) => { begun = true; await gate; return mark(...args) }
    const resumed = runner.resumeStopped('ws', project.id, [cut.id], { automatic: true })
    await until(() => begun)
    return { project, cut, go, fall, resumed }
  }

  it('words written while the thread is just being carried on reach it after the message that carries it on', async () => {
    const { project, cut, go, resumed } = await carriedOn()
    expect(await service.sendToThread('ws', project.id, cut.id, 'Also check the cart.')).toBe('steered')
    expect(await service.sendToThread('ws', project.id, cut.id, 'And the footer.')).toBe('steered')
    await new Promise(r => setTimeout(r, 30))
    // Nothing overtakes the turn that is being started
    expect(sessions.sentTo('old-session')).toHaveLength(0)
    const handed = service.runner.handed(cut.id)
    go()
    expect(await resumed).toEqual([cut.id])
    await handed
    const told = sessions.sentTo('old-session').map(sent => sent.text)
    expect(told).toHaveLength(3)
    expect(told[0]).toStartWith('The cloud runner stopped while you were working')
    expect(told.slice(1)).toEqual(['Also check the cart.', 'And the footer.'])
    expect(threadState(record(project.slug, cut.id))).toBe('working')
  })

  it('words written then start its next turn themselves when that turn could not start and would be tried again', async () => {
    const { project, cut, fall, resumed } = await carriedOn()
    expect(await service.sendToThread('ws', project.id, cut.id, 'Also check the cart.')).toBe('steered')
    fall(new Error('no space left on device'))
    await resumed
    await service.runner.handed(cut.id)
    expect(sessions.sentTo('old-session').map(sent => sent.text)).toEqual(['Also check the cart.'])
    expect(threadState(record(project.slug, cut.id))).toBe('working')
    // No second turn comes after them
    expect(record(project.slug, cut.id).retry).toBeUndefined()
  })

  it('words written then are kept for its next turn when that turn could not start and the thread stopped there', async () => {
    const { project, cut, fall, resumed } = await carriedOn()
    ;(service.runner as unknown as { host: { retries?: boolean } }).host.retries = false
    expect(await service.sendToThread('ws', project.id, cut.id, 'Also check the cart.')).toBe('steered')
    fall(new Error('no space left on device'))
    await resumed
    await service.runner.handed(cut.id)
    expect(sessions.sentTo('old-session')).toHaveLength(0)
    expect(record(project.slug, cut.id).running).toBeUndefined()
    expect(record(project.slug, cut.id).pendingNotes).toEqual(['Also check the cart.'])
  })
})

describe('several windows', () => {
  it('runs a project in the first window that opens it; another is read-only until it closes', () => {
    const project = createProject(root, { name: 'Shop', workingDirectory: folder })
    expect(service.claimProject('ws', project.id, 'window-1')).toBe(true)
    expect(service.claimProject('ws', project.id, 'window-2')).toBe(false)
    expect(service.runningElsewhere('ws', project.id, 'window-2')).toBe(true)
    expect(service.runningElsewhere('ws', project.id, 'window-1')).toBe(false)
    expect(() => service.refuseElsewhere('ws', project.id, 'window-2')).toThrow('running in another window')
    expect(() => service.refuseElsewhere('ws', project.id, 'window-1')).not.toThrow()
    // A caller that is no window (a test, a headless client) is never refused.
    expect(service.runningElsewhere('ws', project.id, undefined)).toBe(false)

    service.releaseClient('window-1')
    expect(service.runningElsewhere('ws', project.id, 'window-2')).toBe(false)
    expect(service.claimProject('ws', project.id, 'window-2')).toBe(true)
    expect(service.claimProject('ws', project.id, 'window-1')).toBe(false)
  })

  it('RUN-08: with singleWindowOwner false (the cloud runner) every client runs the project; the desktop rule above is unchanged', () => {
    const cloud = new ThreadsService({
      resolveWorkspaceRoot: () => root,
      workspaceRoots: () => [root],
      sessions: sessions.api as never,
      settings: () => settings,
      onChanged: () => {},
      singleWindowOwner: false,
    })
    const project = createProject(root, { name: 'Shop', workingDirectory: folder })
    for (const client of ['member-a', 'member-b', 'member-a']) {
      expect(cloud.claimProject('ws', project.id, client)).toBe(true)
      expect(cloud.runningElsewhere('ws', project.id, client)).toBe(false)
      expect(() => cloud.refuseElsewhere('ws', project.id, client)).not.toThrow()
    }
    // A client leaving frees nothing (nothing was held) and the others still act
    cloud.releaseClient('member-a')
    expect(cloud.runningElsewhere('ws', project.id, 'member-b')).toBe(false)
    expect(cloud.claimProject('ws', project.id, 'member-c')).toBe(true)
    // The desktop service of this file still keeps its one-window rule for the same project
    expect(service.claimProject('ws', project.id, 'window-1')).toBe(true)
    expect(service.claimProject('ws', project.id, 'window-2')).toBe(false)
  })
})

describe('Archive and delete', () => {
  it('Archive stops working threads and the chat, starts nothing; after Unarchive Resume carries a thread on', async () => {
    settings = { ...settings, maxAtOnce: 1 }
    const project = createProject(root, { name: 'Shop', workingDirectory: folder })
    const first = addThread(root, project.slug, { title: 'First' })
    const next = addThread(root, project.slug, { title: 'Next' })
    await service.runner.schedule('ws', project.id)
    expect(threadState(record(project.slug, first.id))).toBe('working')

    const appsStopped: string[] = []
    ;(service.runner.apps as unknown as { stop: (id: string) => Promise<boolean> }).stop = async (id) => { appsStopped.push(id); return true }
    updateProject(root, project.slug, { archivedAt: Date.now() })
    await service.archiveProject('ws', project.id)
    expect(record(project.slug, first.id).stopped?.reason).toBe('archived')
    // Its threads' apps stop too.
    expect(appsStopped.sort()).toEqual([first.id, next.id].sort())
    await service.runner.schedule('ws', project.id)
    expect(threadState(record(project.slug, next.id))).toBe('queued')
    expect(() => service.coordinator.postMessage('ws', project.id, 'hello')).toThrow('"Shop" is archived. Unarchive it to send messages.')
    await expect(service.runner.resumeStopped('ws', project.id, [first.id])).rejects.toThrow('archived')

    updateProject(root, project.slug, { archivedAt: undefined })
    expect(await service.runner.resumeStopped('ws', project.id, [first.id])).toEqual([first.id])
    await until(() => sessions.sent.filter(s => s.sessionId === 's1').length > 1)
    expect(sessions.sentTo('s1').at(-1)!.text).toContain('The project was archived while you were working')
    // The coordinator is not woken for the stop: it reads it with the person's next message
    expect(sessions.sent.filter(s => s.text.includes('archived the project'))).toEqual([])
    service.coordinator.postMessage('ws', project.id, 'Where are we?')
    await until(() => sessions.sent.some(s => s.text.includes('Where are we?')))
    expect(sessions.sent.find(s => s.text.includes('Where are we?'))!.text).toContain('Stopped when the person archived the project, before reporting: "First"')
  })

  it('Delete removes the thread worktrees with nothing unpushed and keeps one with changes', async () => {
    git(folder, ['init', '-q', '-b', 'main'])
    git(folder, ['-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-q', '--allow-empty', '-m', 'first'])
    const project = createProject(root, { name: 'Shop', workingDirectory: folder })
    const clean = addThread(root, project.slug, { title: 'Clean', isolation: 'worktree' })
    const dirty = addThread(root, project.slug, { title: 'Dirty', isolation: 'worktree' })
    await service.runner.schedule('ws', project.id)
    await until(() => !!record(project.slug, clean.id).worktree && !!record(project.slug, dirty.id).worktree && sessions.created.length === 2)
    const cleanTree = record(project.slug, clean.id).worktree!
    const dirtyTree = record(project.slug, dirty.id).worktree!
    writeFileSync(join(dirtyTree, 'notes.txt'), 'not committed')

    const kept = await service.removeProjectThreads('ws', project.id)
    expect(kept).toEqual([dirtyTree])
    expect(existsSync(cleanTree)).toBe(false)
    expect(existsSync(dirtyTree)).toBe(true)
    // Its threads' chats were let go of, and stopped.
    expect(sessions.cancelled.sort()).toEqual(['s1', 's2'])
  })

  it('Delete ends the watches of its pull requests, GitHub events and issues, also when its page opened it once more', async () => {
    const warnings: string[] = []
    const watching = new ThreadsService({
      resolveWorkspaceRoot: () => root,
      workspaceRoots: () => [root],
      sessions: sessions.api as never,
      settings: () => settings,
      onChanged: () => {},
      runScheduledTask: async () => undefined as never,
      idleSweepMs: 0,
      prWatchTimers: { setInterval: () => 1, clearInterval: () => {} } as never,
      log: { info: () => {}, warn: (message: string) => { warnings.push(message) } } as never,
    })
    const project = createProject(root, { name: 'Shop', workingDirectory: folder })
    watching.watchProject('ws', project.id)
    await watching.removeProjectThreads('ws', project.id)
    // The page reads the project while its chats, secrets and artifacts are still being removed
    watching.watchProject('ws', project.id)
    deleteProject(root, project.slug)

    await watching.prWatcher.tick()
    await watching.githubEvents.tick()
    await watching.issues.tick()
    expect(warnings).toEqual([])
  })

  it('Delete with Also delete worktrees with unpushed work removes them all, and the threads\' refs go', async () => {
    git(folder, ['init', '-q', '-b', 'main'])
    git(folder, ['-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-q', '--allow-empty', '-m', 'first'])
    const project = createProject(root, { name: 'Shop', workingDirectory: folder })
    const dirty = addThread(root, project.slug, { title: 'Dirty', isolation: 'worktree' })
    await service.runner.schedule('ws', project.id)
    await until(() => !!record(project.slug, dirty.id).worktree && sessions.created.length === 1)
    const dirtyTree = record(project.slug, dirty.id).worktree!
    writeFileSync(join(dirtyTree, 'notes.txt'), 'not committed')
    git(dirtyTree, ['-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-q', '--allow-empty', '-m', 'unpushed'])
    // A Last turn snapshot, a rewind checkpoint and what a rewind kept, as the thread's work leaves them.
    const head = git(folder, ['rev-parse', 'HEAD'])
    const key = threadIdKey(dirty.id)
    for (const ref of [`refs/nexgile/turns/${key}`, `refs/nexgile/points/${key}/${head}`, `refs/nexgile/rewind/${key}`, `refs/nexgile/applied/${key}`]) git(folder, ['update-ref', ref, head])
    expect(git(folder, ['for-each-ref', '--format=%(refname)', 'refs/nexgile/'])).not.toBe('')

    const kept = await service.removeProjectThreads('ws', project.id, { unpushed: true })
    expect(kept).toEqual([])
    expect(existsSync(dirtyTree)).toBe(false)
    expect(git(folder, ['for-each-ref', '--format=%(refname)', 'refs/nexgile/turns/', 'refs/nexgile/points/', 'refs/nexgile/rewind/', 'refs/nexgile/applied/'])).toBe('')
  })
})

describe('notifications', () => {
  it('tells what needs the person, the coordinator\'s post and a finished task, but not while the project is on screen', async () => {
    const project = createProject(root, { name: 'Shop', workingDirectory: folder })
    const waits = addThread(root, project.slug, { title: 'Waits', sessionId: 'w', running: true })
    service.watchProject('ws', project.id)

    // A thread waits on an approval.
    updateThreads(root, project.slug, threads => {
      const th = threads.find(t => t.id === waits.id)!
      th.asks = [{ id: 'a1', at: new Date().toISOString(), kind: 'bash', tool: 'Bash', command: 'npm test' }]
    })
    service.changed('ws', project.id)
    runTimers()
    expect(notified.map(n => [n.kind, n.title, n.body])).toEqual([['needs_you', 'Shop', '"Waits" needs your input']])
    expect(notified[0]).toMatchObject({ projectSlug: project.slug, threadId: waits.id })

    // The project on screen in the focused window: nothing.
    service.setViewing('window-1', 'ws', project.id)
    focus = { focused: true, clientId: 'window-1' }
    appendProjectChatEntry(root, project.slug, { id: newThreadsId('msg'), at: new Date().toISOString(), kind: 'coordinator_message', text: 'On it.' })
    service.changed('ws', project.id)
    runTimers()
    expect(notified).toHaveLength(1)

    // Another page in front: the coordinator's post is told.
    service.setViewing('window-1', 'ws', null)
    appendProjectChatEntry(root, project.slug, { id: newThreadsId('msg'), at: new Date().toISOString(), kind: 'coordinator_message', text: 'Two threads started.' })
    service.changed('ws', project.id)
    runTimers()
    // In the app's words once a file that ran before this one set up i18n, else the English the notice carries (DSK-13)
    const posted = i18n.isInitialized ? i18n.t('threads.notify.coordinator') : 'The coordinator posted in the project chat'
    expect(notified.at(-1)).toMatchObject({ kind: 'coordinator', body: `${posted}: Two threads started.` })

    // A finished task: told while the app is in the background.
    focus = { focused: false, clientId: null }
    updateThreads(root, project.slug, threads => {
      const th = threads.find(t => t.id === waits.id)!
      th.asks = undefined
      th.running = undefined
      th.lastReport = { at: new Date().toISOString(), report: { outcome: 'finished', summary: 'Done', asked: '', did: '', assumed: [], couldNotReach: [], doneWhen: [] } }
    })
    service.changed('ws', project.id)
    runTimers()
    expect(notified.at(-1)).toMatchObject({ kind: 'finished', body: '"Waits" finished its task' })
  })

  it('does not raise a failed thread whose work item runs again in a newer one', () => {
    const project = createProject(root, { name: 'Shop', workingDirectory: folder })
    updateProject(root, project.slug, { threadSettings: { notifications: { remindAfterMinutes: 5 } } })
    const item = (id: string) => ({ id, key: id.toUpperCase(), url: `https://specs.test/${id}`, runId: `run-${newThreadsId('msg')}` })
    const failed = { at: new Date().toISOString(), report: { outcome: 'failed' as const, summary: 'No such branch', asked: '', did: '', assumed: [], couldNotReach: [], doneWhen: [] } }
    addThread(root, project.slug, { title: 'Again', sessionId: 'a', workItem: item('shop-1'), lastReport: failed })
    addThread(root, project.slug, { title: 'Alone', sessionId: 'b', workItem: item('shop-2'), lastReport: failed })
    const newer = addThread(root, project.slug, { title: 'Again', sessionId: 'c', workItem: item('shop-1'), running: true })
    updateThreads(root, project.slug, threads => void (threads.find(t => t.id === newer.id)!.createdAt = new Date(Date.now() + 60_000).toISOString()))
    service.watchProject('ws', project.id)
    runTimers(5 * 60_000)
    expect(notified.map(n => [n.kind, n.body])).toEqual([['reminder', '"Alone" has waited on you for 5 minutes']])
  })

  it('raises a thread that waited on the person for its minutes once more, and says nothing with Turn all off', () => {
    const project = createProject(root, { name: 'Shop', workingDirectory: folder })
    updateProject(root, project.slug, { threadSettings: { notifications: { remindAfterMinutes: 5 } } })
    addThread(root, project.slug, { title: 'Blocked', sessionId: 'b', lastReport: { at: new Date().toISOString(), report: { outcome: 'blocked', summary: 'Need a key', asked: '', did: '', assumed: [], couldNotReach: [], doneWhen: [] } } })
    service.watchProject('ws', project.id)
    const raise = timers.find(t => t.ms === 5 * 60_000)
    expect(raise).toBeTruthy()
    runTimers(5 * 60_000)
    expect(notified.map(n => [n.kind, n.body])).toEqual([['reminder', '"Blocked" has waited on you for 5 minutes']])
    // Once per wait: the same wait is not raised again, nor by an app that starts again
    service.changed('ws', project.id)
    runTimers(5 * 60_000)
    expect(notified).toHaveLength(1)
    service = started()
    service.watchProject('ws', project.id)
    runTimers(5 * 60_000)
    expect(notified).toHaveLength(1)

    // A new wait of the same thread is
    updateThreads(root, project.slug, (threads) => void (threads[0]!.asks = [{ id: 'a1', at: new Date().toISOString(), kind: 'bash', tool: 'Bash', command: 'npm test' }]))
    service.changed('ws', project.id)
    runTimers()
    runTimers(5 * 60_000)
    expect(notified.map(n => n.kind)).toEqual(['reminder', 'needs_you', 'reminder'])
    notified.length = 1

    updateProject(root, project.slug, { threadSettings: { notifications: { needsYou: false, coordinatorPosts: false, threadTurns: false, finished: 'never' } } })
    appendProjectChatEntry(root, project.slug, { id: newThreadsId('msg'), at: new Date().toISOString(), kind: 'coordinator_message', text: 'Hi' })
    service.changed('ws', project.id)
    runTimers()
    expect(notified).toHaveLength(1)
  })

  it('a deleted project raises none of its waiting threads', () => {
    const project = createProject(root, { name: 'Shop', workingDirectory: folder })
    updateProject(root, project.slug, { threadSettings: { notifications: { remindAfterMinutes: 5 } } })
    addThread(root, project.slug, { title: 'Blocked', lastReport: { at: new Date().toISOString(), report: { outcome: 'blocked', summary: 'Need a key', asked: '', did: '', assumed: [], couldNotReach: [], doneWhen: [] } } })
    service.watchProject('ws', project.id)
    const raise = timers.findIndex(t => t.ms === 5 * 60_000)
    deleteProject(root, project.slug)
    service.changed('ws', project.id)
    runTimers()
    expect(cleared.has(raise)).toBe(true)
    runTimers(5 * 60_000)
    expect(notified).toEqual([])
  })

  it('an archived project tells nothing', () => {
    const project = createProject(root, { name: 'Shop', workingDirectory: folder })
    service.watchProject('ws', project.id)
    updateProject(root, project.slug, { archivedAt: Date.now() })
    appendProjectChatEntry(root, project.slug, { id: newThreadsId('msg'), at: new Date().toISOString(), kind: 'coordinator_message', text: 'Hi' })
    service.changed('ws', project.id)
    runTimers()
    expect(notified).toEqual([])
    expect(readProjectChat(root, project.slug).length).toBeGreaterThan(0)
  })
})

describe('a recording plays as its thumbnail (THR-14)', () => {
  it('gives the video a report names, and nothing else', () => {
    const project = createProject(root, { name: 'Shop', workingDirectory: folder })
    const video = join(dir, 'runs', 'checkout.webm')
    mkdirSync(join(dir, 'runs'), { recursive: true })
    writeFileSync(video, 'webm bytes')
    const thread = addThread(root, project.slug)
    appendProjectChatEntry(root, project.slug, {
      id: newThreadsId('msg'), at: new Date().toISOString(), kind: 'thread_report', threadId: thread.id,
      report: { outcome: 'finished', summary: 'Checkout works.', asked: 'Fix it', did: 'Fixed it.', assumed: [], couldNotReach: [], doneWhen: [], recordings: [{ journey: 'checkout', environment: 'local', at: new Date().toISOString(), video }] },
    })
    expect(service.recordingPreview('ws', project.id, thread.id, video)).toEqual({ mime: 'video/webm', base64: Buffer.from('webm bytes').toString('base64') })
    expect(() => service.recordingPreview('ws', project.id, thread.id, join(folder, 'secret.webm'))).toThrow("not one of this thread's recordings")
    rmSync(video)
    expect(service.recordingPreview('ws', project.id, thread.id, video)).toBeNull()
  })
})

describe('EVR-1: a question on a phone', () => {
  const at = () => new Date().toISOString()
  const asked = (question: { text: string; suggestions: string[] }) => ({ at: at(), report: { outcome: 'blocked' as const, summary: 'Needs a word', asked: '', did: '', assumed: [], couldNotReach: [], doneWhen: [], question } })
  const yesNo = { text: 'Should old exports be made again?', suggestions: ['No, only new', 'Yes'] }
  const askingThread = (slug: string, over: Partial<ThreadRecord> = {}) => addThread(root, slug, { title: 'Exports', sessionId: 'chat-1', lastReport: asked(yesNo), ...over })

  it('says what a thread waits for now, and null for one that is gone', () => {
    const project = createProject(root, { name: 'Shop', workingDirectory: folder })
    const thread = askingThread(project.slug)
    expect(service.waitOf('ws', project.id, thread.id)).toEqual({ id: `question:${thread.lastReport!.at}`, question: yesNo })
    expect(service.waitOf('ws', project.slug, thread.id)?.question).toEqual(yesNo)
    expect(service.waitOf('ws', project.id, 'thr_none')).toBeNull()
    expect(service.waitOf('ws', 'no-such-project', thread.id)).toBeNull()
    updateProject(root, project.slug, { archivedAt: Date.now() })
    expect(service.waitOf('ws', project.id, thread.id)).toBeNull()
  })

  it('takes an answer once: the words are the question\'s own, and the thread gets them as the person\'s message', async () => {
    const project = createProject(root, { name: 'Shop', workingDirectory: folder })
    const thread = askingThread(project.slug)
    const wait = service.waitOf('ws', project.id, thread.id)!.id
    // Two people press at the same moment
    const both = await Promise.all([
      service.answerWait('ws', project.id, thread.id, wait, 1, { id: 'u-1', name: 'Anna' }),
      service.answerWait('ws', project.id, thread.id, wait, 0, { id: 'u-2', name: 'Ben' }),
    ])
    expect(both).toEqual(['taken', 'over'])
    await until(() => sessions.sentTo('chat-1').length > 0)
    expect(sessions.sentTo('chat-1').map(s => s.text)).toEqual([expect.stringContaining('Yes')])
    expect(sessions.sentTo('chat-1')[0]!.text).not.toContain('No, only new')
    expect(threadState(record(project.slug, thread.id))).toBe('working')
    // And later: the thread works, so there is nothing to answer
    expect(await service.answerWait('ws', project.id, thread.id, wait, 1)).toBe('over')
    expect(sessions.sentTo('chat-1')).toHaveLength(1)
  })

  it('takes no answer to another question, no answer that was not offered, and none to a command', async () => {
    const project = createProject(root, { name: 'Shop', workingDirectory: folder })
    const thread = askingThread(project.slug)
    const wait = service.waitOf('ws', project.id, thread.id)!.id
    expect(await service.answerWait('ws', project.id, thread.id, 'question:2020-01-01T00:00:00.000Z', 1)).toBe('over')
    for (const wrong of [2, -1, 1.5, Number.NaN]) expect(await service.answerWait('ws', project.id, thread.id, wait, wrong)).toBe('over')
    const command = addThread(root, project.slug, { title: 'Deploy', sessionId: 'chat-2', running: true, asks: [{ id: 'a1', at: at(), kind: 'bash', tool: 'Bash', command: 'rm -rf build' }] })
    expect(service.waitOf('ws', project.id, command.id)).toEqual({ id: 'ask:a1', question: null })
    expect(await service.answerWait('ws', project.id, command.id, 'ask:a1', 0)).toBe('over')
    expect(sessions.sent).toEqual([])
    // The question is as open as before
    expect(service.waitOf('ws', project.id, thread.id)?.id).toBe(wait)
  })

  it('an answer that the thread could not take can be given again', async () => {
    const project = createProject(root, { name: 'Shop', workingDirectory: folder })
    const thread = askingThread(project.slug)
    const wait = service.waitOf('ws', project.id, thread.id)!.id
    const send = service.sendToThread.bind(service)
    service.sendToThread = async () => { throw new Error('no room') }
    await expect(service.answerWait('ws', project.id, thread.id, wait, 0)).rejects.toThrow('no room')
    service.sendToThread = send
    expect(await service.answerWait('ws', project.id, thread.id, wait, 0)).toBe('taken')
  })

  it('tells once that a thread waits on nobody any more: answered on the page, allowed, or its project deleted', () => {
    const project = createProject(root, { name: 'Shop', workingDirectory: folder })
    const thread = askingThread(project.slug)
    const asks = addThread(root, project.slug, { title: 'Deploy', sessionId: 'chat-2', running: true, asks: [{ id: 'a1', at: at(), kind: 'bash', tool: 'Bash', command: 'npm test' }] })
    const still = addThread(root, project.slug, { title: 'Other', sessionId: 'chat-3', lastReport: asked(yesNo) })
    const look = () => { service.changed('ws', project.id); runTimers() }
    look()
    expect(over).toEqual([])
    updateThreads(root, project.slug, threads => { threads.find(t => t.id === asks.id)!.asks = undefined })
    look()
    expect(over).toEqual([{ workspaceId: 'ws', projectId: project.id, projectSlug: project.slug, threadId: asks.id }])
    updateThreads(root, project.slug, threads => { threads.find(t => t.id === thread.id)!.personSaid = [{ text: 'Yes', at: new Date(Date.now() + 1000).toISOString() }] })
    look()
    look()
    expect(over.map(o => o.threadId)).toEqual([asks.id, thread.id])
    deleteProject(root, project.slug)
    look()
    expect(over.slice(2)).toEqual([{ workspaceId: 'ws', projectId: project.id, threadId: still.id }])
  })
})
