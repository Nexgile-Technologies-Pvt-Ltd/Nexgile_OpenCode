/**
 * THR-21 (#162): a project's thread settings at work. Threads at once comes from the project;
 * a thread starts on the Thread profile and effort, in auto mode unless turned off, keeps the
 * project's Tools as they were when it started (a change reaches new threads only) and keeps the
 * computer awake while it works when the project says so. The coordinator runs on the
 * Coordinator profile and effort, and Restart coordinator loses its reply without touching the
 * threads. Check disk use measures the threads' worktrees.
 */

import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { forgetThreadSessions } from '@nexgile/shared/agent'
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createProject, loadProject, loadProjectById, updateProject } from '@nexgile/shared/projects'
import type { ProjectTools } from '@nexgile/shared/projects/tools'
import { appendProjectChatEntry, newThreadsId, readProjectChat, readThreadsIndex, updateThreads, type ThreadRecord } from '@nexgile/shared/threads'
import { threadState } from '@nexgile/shared/threads/state'
import { DEFAULT_THREADS_SETTINGS, type ThreadsSettings } from '@nexgile/shared/threads/settings'
import { applyProjectThreadSettingsPatch, type ProjectThreadSettingsPatch } from '@nexgile/shared/threads/project-settings'
import type { CreateSessionOptions } from '@nexgile/shared/protocol'
import type { SessionCompletionEvent } from '../sessions/SessionManager'
import { isSourceOnForSession, setThreadSessionTools } from '../sessions/session-manager/project-tools'
import { ThreadRunner, type ThreadRunnerSessions } from './runner'
import { ProjectCoordinator, type CoordinatorSessions } from './coordinator'
import { measureWorktreeDiskUse, threadWorktreePaths } from './worktree-disk-use'

class FakeSessions {
  readonly created: Array<CreateSessionOptions & { id: string }> = []
  readonly wakes: Array<{ sessionId: string; text: string }> = []
  readonly thinking: Array<{ sessionId: string; level: string }> = []
  readonly cancelled: string[] = []
  /** The coordinator's reply; null leaves the turn running until it is cancelled. */
  reply: string | null = 'Hello.'
  private readonly complete = new Set<(evt: SessionCompletionEvent) => void>()

  readonly api = {
    createSession: async (_ws: string, options?: CreateSessionOptions) => {
      const id = `s${this.created.length + 1}`
      this.created.push({ ...options!, id })
      return { id } as never
    },
    getSession: async (id: string) => {
      const made = this.created.find(c => c.id === id)
      return made ? ({ id, llmConnection: made.llmConnection, thinkingLevel: made.thinkingLevel } as never) : null
    },
    sendMessage: async (sessionId: string, text: string) => {
      this.wakes.push({ sessionId, text })
      const made = this.created.find(c => c.id === sessionId)
      if (made?.hidden && this.reply !== null) this.end(sessionId, 'complete', this.reply)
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
    setSessionThinkingLevel: (sessionId: string, level: string) => { this.thinking.push({ sessionId, level }) },
  } as unknown as ThreadRunnerSessions & CoordinatorSessions

  end(sessionId: string, reason: SessionCompletionEvent['reason'] = 'complete', finalText?: string) {
    for (const l of [...this.complete]) l({ sessionId, workspaceId: 'ws', reason, finalText })
  }
}

let dir: string
let root: string
let folder: string
let sessions: FakeSessions
let settings: ThreadsSettings
let runner: ThreadRunner
let awake: boolean[]
const pinned = new Map<string, ProjectTools | null>()

const resolve = (_ws: string, idOrSlug: string) => {
  const project = loadProject(root, idOrSlug) ?? loadProjectById(root, idOrSlug)
  if (!project) throw new Error(`Project not found: ${idOrSlug}`)
  return project
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'thr21-'))
  root = join(dir, 'workspace')
  folder = join(dir, 'shop')
  mkdirSync(folder, { recursive: true })
  sessions = new FakeSessions()
  settings = { ...DEFAULT_THREADS_SETTINGS, maxAtOnce: 3 }
  awake = []
  pinned.clear()
  runner = new ThreadRunner(
    {
      sessions: sessions.api,
      settings: () => settings,
      changed: () => {},
      isFolderTrusted: () => true,
      keepAwake: (on) => { awake.push(on) },
      setSessionTools: (sessionId, tools) => {
        if (tools === undefined) pinned.delete(sessionId)
        else pinned.set(sessionId, tools)
        setThreadSessionTools(sessionId, tools)
      },
    },
    resolve,
  )
})

afterEach(() => {
  // The runners leave their chats marked as threads: a later test file's chat 's1' would be one (DSK-13)
  forgetThreadSessions()
  for (const id of pinned.keys()) setThreadSessionTools(id, undefined)
  rmSync(dir, { recursive: true, force: true })
})

function projectWith(patch: ProjectThreadSettingsPatch = {}) {
  const project = createProject(root, { name: 'Shop', workingDirectory: folder })
  return updateProject(root, project.slug, { threadSettings: applyProjectThreadSettingsPatch(undefined, patch) })
}

let clock = 0
function addThreads(slug: string, titles: string[]): ThreadRecord[] {
  const made = titles.map(title => ({
    id: newThreadsId('thr'), title, task: `Do ${title}`, createdAt: new Date(Date.UTC(2026, 10, 10, 0, 0, clock++)).toISOString(),
    folder, isolation: 'worktree' as const, waitsFor: [], doneWhen: [], labels: [],
  }))
  updateThreads(root, slug, threads => { threads.push(...made) })
  for (const th of made) appendProjectChatEntry(root, slug, { id: newThreadsId('msg'), at: th.createdAt, kind: 'thread_card', threadId: th.id, title: th.title })
  return made
}

const states = (slug: string) => Object.fromEntries(readThreadsIndex(root, slug).threads.map(th => [th.title, threadState(th)]))
const sessionOf = (slug: string, title: string) => readThreadsIndex(root, slug).threads.find(th => th.title === title)!.sessionId!

describe('Threads at once (THR-21)', () => {
  it('uses the project\'s own number over Settings → Workstreams', async () => {
    const project = projectWith({ threadsAtOnce: 1 })
    addThreads(project.slug, ['One', 'Two'])
    await runner.schedule('ws', project.id)
    expect(states(project.slug)).toEqual({ One: 'working', Two: 'queued' })
  })

  it('falls back to Settings → Workstreams when the project chose none', async () => {
    settings = { ...settings, maxAtOnce: 2 }
    const project = projectWith()
    addThreads(project.slug, ['One', 'Two', 'Three'])
    await runner.schedule('ws', project.id)
    expect(states(project.slug)).toEqual({ One: 'working', Two: 'working', Three: 'queued' })
  })
})

describe('A thread starts on the project\'s settings (THR-21)', () => {
  it('starts on the Thread profile and effort, in auto mode (screened) by default', async () => {
    const project = projectWith({ threads: { connection: 'fast', effort: 'high' } })
    addThreads(project.slug, ['One'])
    await runner.schedule('ws', project.id)
    expect(sessions.created[0]).toMatchObject({ llmConnection: 'fast', thinkingLevel: 'high', permissionMode: 'guarded', projectId: project.id })
  })

  it('leaves the permission mode to the person\'s default once auto mode is off', async () => {
    const project = projectWith({ approvals: { autoMode: false } })
    addThreads(project.slug, ['One'])
    await runner.schedule('ws', project.id)
    expect(sessions.created[0]!.permissionMode).toBeUndefined()
    expect(sessions.created[0]!.llmConnection).toBeUndefined()
  })

  it('keeps the computer awake while a thread works, and lets it sleep once none does', async () => {
    const project = projectWith()
    addThreads(project.slug, ['One', 'Two'])
    await runner.schedule('ws', project.id)
    expect(awake).toEqual([true])
    expect(runner.isKeepingAwake()).toBe(true)
    sessions.end(sessionOf(project.slug, 'One'), 'complete', 'Done.')
    expect(runner.isKeepingAwake()).toBe(true)
    sessions.end(sessionOf(project.slug, 'Two'), 'complete', 'Done.')
    expect(awake).toEqual([true, false])
  })

  it('does not keep the computer awake for a project that turned it off', async () => {
    const project = projectWith({ keepAwake: false })
    addThreads(project.slug, ['One'])
    await runner.schedule('ws', project.id)
    expect(awake).toEqual([])
  })
})

describe('Tools reach new threads only (THR-21 acceptance)', () => {
  it('a server switched off in Tools leaves new threads, not a working one', async () => {
    const project = projectWith({ threadsAtOnce: 1 })
    addThreads(project.slug, ['Early', 'Late'])
    await runner.schedule('ws', project.id)
    const early = sessionOf(project.slug, 'Early')
    const ref = (id: string) => ({ id, workspace: { rootPath: root }, projectId: project.id })
    expect(isSourceOnForSession(ref(early), 'github')).toBe(true)

    // Switched off while Early works: Early keeps it; a chat of the project without a thread does not.
    updateProject(root, project.slug, { tools: { sources: { switches: { github: false } } } })
    expect(isSourceOnForSession(ref(early), 'github')).toBe(true)
    expect(isSourceOnForSession(ref('plain-session'), 'github')).toBe(false)

    // Early finishes; Late starts after the change and never gets it.
    sessions.end(early, 'complete', 'Done.')
    await runner.schedule('ws', project.id)
    const late = sessionOf(project.slug, 'Late')
    expect(late).not.toBe(early)
    expect(isSourceOnForSession(ref(late), 'github')).toBe(false)
    // Done, Early goes back to the project's tools as they are now.
    expect(isSourceOnForSession(ref(early), 'github')).toBe(false)
  })

  it('a chat outside the project keeps every server', () => {
    const project = projectWith()
    updateProject(root, project.slug, { tools: { sources: { switches: { github: false } } } })
    expect(isSourceOnForSession({ id: 'other', workspace: { rootPath: root } }, 'github')).toBe(true)
  })
})

describe('The coordinator on the project\'s settings (THR-21)', () => {
  function makeCoordinator() {
    return new ProjectCoordinator(
      { sessions: sessions.api, settings: () => settings, changed: () => {}, isFolderTrusted: () => true },
      resolve,
    )
  }

  it('runs on the Coordinator profile and effort (low by default), and a new effort reaches its next turn', async () => {
    const project = projectWith({ coordinator: { connection: 'cheap' } })
    const coordinator = makeCoordinator()
    coordinator.postMessage('ws', project.slug, 'Hi')
    await coordinator.idle('ws', project.id)
    expect(sessions.created[0]).toMatchObject({ hidden: true, llmConnection: 'cheap', thinkingLevel: 'low' })

    updateProject(root, project.slug, { threadSettings: applyProjectThreadSettingsPatch(loadProject(root, project.slug)!.config.threadSettings, { coordinator: { connection: 'cheap', effort: 'high' } }) })
    coordinator.postMessage('ws', project.slug, 'Again')
    await coordinator.idle('ws', project.id)
    expect(sessions.created).toHaveLength(1)
    expect(sessions.thinking).toEqual([{ sessionId: 's1', level: 'high' }])
  })

  it('takes "Same as threads" for its profile, and another profile starts a fresh chat', async () => {
    const project = projectWith({ threads: { connection: 'strong' } })
    const coordinator = makeCoordinator()
    coordinator.postMessage('ws', project.slug, 'Hi')
    await coordinator.idle('ws', project.id)
    expect(sessions.created[0]!.llmConnection).toBe('strong')
    updateProject(root, project.slug, { threadSettings: applyProjectThreadSettingsPatch(loadProject(root, project.slug)!.config.threadSettings, { coordinator: { connection: 'cheap' } }) })
    coordinator.postMessage('ws', project.slug, 'Again')
    await coordinator.idle('ws', project.id)
    expect(sessions.created.map(c => c.llmConnection)).toEqual(['strong', 'cheap'])
  })

  it('Restart coordinator: the reply is lost, a fresh chat answers the message, threads are untouched', async () => {
    const project = projectWith()
    addThreads(project.slug, ['Working'])
    await runner.schedule('ws', project.id)
    const threadSession = sessionOf(project.slug, 'Working')
    const coordinator = makeCoordinator()

    sessions.reply = null // the coordinator never answers this turn
    coordinator.postMessage('ws', project.slug, 'Plan the release')
    await new Promise(r => setTimeout(r, 10))
    const first = readThreadsIndex(root, project.slug).coordinatorSessionId!
    expect(coordinator.isWorking(project.id)).toBe(true)

    sessions.reply = 'Here is the plan.'
    await coordinator.restart('ws', project.slug)
    await coordinator.idle('ws', project.id)

    expect(sessions.cancelled).toEqual([first])
    const second = readThreadsIndex(root, project.slug).coordinatorSessionId!
    expect(second).not.toBe(first)
    // The fresh chat was woken with the message the stopped turn carried.
    expect(sessions.wakes.filter(w => w.sessionId === second).at(-1)!.text).toContain('Plan the release')
    const chat = readProjectChat(root, project.slug)
    expect(chat.map(e => e.kind === 'event' ? e.event : e.kind)).toEqual(['thread_card', 'user_message', 'coordinator_restarted', 'coordinator_message'])
    // It was writing one, which the line in the chat says is lost
    expect(chat.find(e => e.kind === 'event')).not.toHaveProperty('running')
    expect(chat.some(e => e.kind === 'event' && e.event === 'coordinator_failed')).toBe(false)
    // Threads are not affected.
    expect(states(project.slug)).toEqual({ Working: 'working' })
    expect(sessions.cancelled).not.toContain(threadSession)
  })

  it('Restart coordinator while it is idle starts a fresh chat next time', async () => {
    const project = projectWith()
    const coordinator = makeCoordinator()
    coordinator.postMessage('ws', project.slug, 'Hi')
    await coordinator.idle('ws', project.id)
    await coordinator.restart('ws', project.slug)
    // No reply was lost, and the line in the chat does not say so
    expect(readProjectChat(root, project.slug).at(-1)).toMatchObject({ kind: 'event', event: 'coordinator_restarted', running: false })
    expect(readThreadsIndex(root, project.slug).coordinatorSessionId).toBeUndefined()
    coordinator.postMessage('ws', project.slug, 'Again')
    await coordinator.idle('ws', project.id)
    expect(sessions.created.filter(c => c.hidden)).toHaveLength(2)
  })
})

describe('Check disk use (THR-21)', () => {
  it('measures the worktrees the threads name, once each, without following links', async () => {
    const one = join(dir, 'wt-one')
    const two = join(dir, 'wt-two')
    mkdirSync(join(one, 'src'), { recursive: true })
    mkdirSync(two, { recursive: true })
    writeFileSync(join(one, 'src', 'a.txt'), 'x'.repeat(5000))
    writeFileSync(join(two, 'b.txt'), 'y'.repeat(3000))
    const big = join(dir, 'outside')
    mkdirSync(big)
    writeFileSync(join(big, 'huge.bin'), 'z'.repeat(100_000))
    symlinkSync(big, join(two, 'link'))

    const paths = threadWorktreePaths([{ worktree: one }, { worktree: { path: two } }, { worktree: one }, { title: 'none' }, { worktree: join(dir, 'gone') }])
    expect(paths).toHaveLength(3)
    const used = await measureWorktreeDiskUse(paths)
    expect(used.worktrees).toBe(2)
    expect(used.bytes).toBeGreaterThanOrEqual(8000)
    expect(used.bytes).toBeLessThan(100_000)
    expect(await measureWorktreeDiskUse([])).toEqual({ bytes: 0, worktrees: 0 })
  })
})
