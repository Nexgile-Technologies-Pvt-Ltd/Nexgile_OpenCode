/**
 * AUT-1 (#2348): what came in from outside starts a run of a task, once for each start and in their order, also when the app was
 * killed between any two of its writes, and the platform hears how each run stands.
 */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { forgetThreadSessions } from '@nexgile/shared/agent'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { addWorkspace } from '@nexgile/shared/config'
import { loadStoredConfig, saveConfig } from '@nexgile/shared/config/storage'
import { createProject, updateProject, type LoadedProject } from '@nexgile/shared/projects'
import { projectThreadsPaths, readProjectChat, readThreadsIndex, updateThreads, updateThreadsIndex } from '@nexgile/shared/threads'
import { DEFAULT_THREADS_SETTINGS, type ThreadsSettings } from '@nexgile/shared/threads/settings'
import { taskStartStamp, type TaskStart, type TaskStartResult } from '@nexgile/shared/threads/task-starts'
import type { ThreadRecord } from '@nexgile/shared/threads/types'
import { resolveAutomationsConfigPath } from '@nexgile/shared/automations/resolve-config-path'
import { SessionManager, type SessionCompletionEvent } from '../sessions/SessionManager'
import { setSessionRuntimeHooks, sessionRuntimeHooks } from '../sessions/session-manager/runtime'
import { ThreadsService } from './service'
import { TaskRunEvents, type TaskRunChanged } from './task-run-events'

let dir: string
let root: string
let folder: string
let workspaceId: string
let project: LoadedProject['config']
const savedHooks = { ...sessionRuntimeHooks }

beforeEach(() => {
  if (!process.env.NEXGILE_CONFIG_DIR) throw new Error('Run from the repository root so the test preload sets NEXGILE_CONFIG_DIR')
  if (!loadStoredConfig()) saveConfig({ workspaces: [], activeWorkspaceId: null, activeSessionId: null } as never)
  dir = mkdtempSync(join(tmpdir(), 'aut1-'))
  folder = join(dir, 'shop')
  mkdirSync(folder, { recursive: true })
  const workspace = addWorkspace({ name: `aut1-${dir.slice(-6)}`, rootPath: join(dir, 'workspace') })
  workspaceId = workspace.id
  root = workspace.rootPath.replace(/^~(?=$|[\\/])/, homedir())
  project = createProject(root, { name: 'Shop', workingDirectory: folder })
})
afterEach(() => {
  setSessionRuntimeHooks({ ...savedHooks, startScheduledThread: savedHooks.startScheduledThread, threadOfStart: null, startKeptIn: null, tellThreadRun: undefined, taskRunChanged: undefined })
  forgetThreadSessions()
  rmSync(dir, { recursive: true, force: true })
})

function writeTasks(tasks: Array<Record<string, unknown>>): void {
  mkdirSync(root, { recursive: true })
  writeFileSync(resolveAutomationsConfigPath(root), JSON.stringify({
    version: 2,
    automations: { SchedulerTick: tasks.map(over => ({ id: 'task1', name: 'Look into errors', cron: '0 9 * * 1-5', projectId: project.id, actions: [{ type: 'prompt', prompt: 'Look into {{event.title}}.' }], ...over })) },
  }))
}
const history = (): Array<Record<string, unknown>> => {
  const path = join(root, 'automations-history.jsonl')
  return existsSync(path) ? readFileSync(path, 'utf-8').trim().split('\n').filter(Boolean).map(l => JSON.parse(l)) : []
}
const threads = (): ThreadRecord[] => readThreadsIndex(root, project.slug).threads
const cards = () => readProjectChat(root, project.slug).filter(entry => entry.kind === 'thread_card')

let n = 0
const startOf = (over: Partial<TaskStart> = {}): TaskStart => {
  n++
  return { id: crypto.randomUUID(), taskId: 'task1', kind: 'address', number: n, at: new Date(1_800_000_000_000 + n).toISOString(), title: `Error ${n}`, fields: [{ name: 'title', value: `Error ${n}` }], ...over }
}

/** The chats of the threads as they stand on the disk: a killed app loses what was not flushed. */
const disk = new Map<string, Array<{ role: 'user'; content: string }>>()

/** The app: a thread service over the workspace's files, with chats that are loaded from `disk` only when they are read. */
function app(settings: Partial<ThreadsSettings> = {}, over: { hold?: () => boolean } = {}) {
  const loaded = new Map<string, Array<{ role: 'user'; content: string }>>()
  const complete = new Set<(evt: SessionCompletionEvent) => void>()
  const told: TaskRunChanged[] = []
  const load = (id: string) => {
    if (!loaded.has(id)) loaded.set(id, [...(disk.get(id) ?? [])])
    return loaded.get(id)!
  }
  let made = disk.size
  const service = new ThreadsService({
    resolveWorkspaceRoot: () => root,
    workspaceRoots: () => [root],
    settings: () => ({ ...DEFAULT_THREADS_SETTINGS, enabled: true, defaultIsolation: 'folder', ...settings }),
    onChanged: () => {},
    taskRunChanged: change => { told.push(change) },
    sessions: {
      createSession: async () => {
        const id = `s${++made}`
        disk.set(id, [])
        return { id }
      },
      getSession: async (id: string) => ({ id, messages: load(id) }),
      getSessionSnapshot: (id: string) => ({ id, messages: [], tokenUsage: { costUsd: 0.25 } }),
      messagesInMemory: (id: string) => loaded.get(id) ?? [],
      sendMessage: async (id: string, content: string) => {
        while (over.hold?.()) await new Promise(r => setTimeout(r, 5))
        load(id).push({ role: 'user', content })
      },
      onSessionComplete: (l: (evt: SessionCompletionEvent) => void) => { complete.add(l); return () => { complete.delete(l) } },
      onSessionActivity: () => () => {},
    } as never,
  })
  const manager = new SessionManager()
  Object.assign(manager, {
    sendEvent: () => {},
    waitForSessionsLoaded: async () => {},
    flushSession: async (id: string) => { disk.set(id, [...(loaded.get(id) ?? [])]) },
  })
  setSessionRuntimeHooks({
    startScheduledThread: async input => service.startScheduledRun(input.workspaceId, input.projectId, { ...input, trigger: input.trigger ?? 'schedule' }),
    threadOfStart: async ({ workspaceId: ws, projectId, taskId, start }) => {
      for (const chat of service.startChats(ws, projectId, taskId)) load(chat)
      return service.startedFor(ws, projectId, taskId, start)
    },
    startKeptIn: ({ workspaceId: ws, projectId, threadId, start }) => service.startKeptIn(ws, projectId, threadId, start),
    tellThreadRun: ({ workspaceId: ws, ...asked }) => service.taskRunEvents?.tell(ws, asked),
  })
  const starts = (...list: unknown[]): Promise<TaskStartResult[]> => manager.startTasks(workspaceId, list).then(({ results }) => results)
  /** The thread's turn ended with a report: it is idle. */
  const finish = (threadId: string) => updateThreads(root, project.slug, list => {
    const th = list.find(t => t.id === threadId)!
    th.sessionId = `chat-of-${threadId}`
    if (!disk.has(th.sessionId)) disk.set(th.sessionId, [])
    th.isolation = 'folder'
    th.running = false
    th.lastReport = { at: new Date().toISOString(), report: { outcome: 'finished', summary: 'done', asked: '', did: '', assumed: [], couldNotReach: [], doneWhen: [] } }
  })
  return { service, manager, starts, finish, told, settled: () => service.runner.settled() }
}

describe('a start becomes a thread of its own', () => {
  it('that knows what came in, says what started it, and is titled by it', async () => {
    writeTasks([{}])
    const { starts, settled } = app()
    const start = startOf()
    const [result] = await starts(start)
    const [thread] = threads()
    expect(result).toEqual({ id: start.id, state: 'started', threadId: thread!.id, projectId: project.id })
    expect(thread).toMatchObject({ title: `Look into errors · Error ${start.number}`, scheduled: { taskId: 'task1', trigger: 'wake_link', start: { id: start.id, kind: 'address', number: start.number } } })
    expect(thread!.task).toStartWith('Look into [event.title].')
    expect(thread!.task).toContain(`<task_event>\nevent.title: Error ${start.number}\n</task_event>`)
    expect(cards()).toHaveLength(1)
    expect(history()).toEqual([expect.objectContaining({ id: 'task1', ok: true, trigger: 'start', threadId: thread!.id, start: expect.objectContaining({ id: start.id, number: start.number }) })])
    await settled()
  })

  it('the same start twice is one thread, after one another, at once and after a restart; two starts of the same words are two', async () => {
    writeTasks([{}])
    const first = app()
    const start = startOf()
    const [a, b] = await Promise.all([first.starts(start), first.starts(start)])
    expect(threads()).toHaveLength(1)
    expect(b[0]).toEqual({ ...a[0]!, repeated: true } as TaskStartResult)
    const again = app()
    expect((await again.starts(start))[0]).toEqual(b[0]!)
    expect(threads()).toHaveLength(1)
    expect(cards()).toHaveLength(1)
    expect(history()).toHaveLength(1)
    const other = startOf({ title: start.title, fields: start.fields })
    await again.starts(other)
    expect(threads()).toHaveLength(2)
    await first.settled()
    await again.settled()
  })

  it('killed after the thread was written: its card and its line in the history are made good, and no second one starts', async () => {
    writeTasks([{}])
    const first = app()
    const start = startOf()
    await first.starts(start)
    await first.settled()
    rmSync(join(root, 'automations-history.jsonl'))
    rmSync(projectThreadsPaths(root, project.slug).chat)
    const [result] = await app().starts(start)
    expect(result).toMatchObject({ state: 'started', repeated: true, threadId: threads()[0]!.id })
    expect(threads()).toHaveLength(1)
    expect(cards()).toHaveLength(1)
    expect(history()).toHaveLength(1)
  })

  it('has its run already, whatever holds a new one back now', async () => {
    writeTasks([{}])
    const first = app()
    const start = startOf()
    const [was] = await first.starts(start)
    await first.settled()
    updateThreadsIndex(root, project.slug, index => { index.paused = { at: new Date().toISOString() } as never })
    expect((await first.starts(start))[0]).toMatchObject({ state: 'started', threadId: (was as { threadId: string }).threadId, repeated: true })
    expect((await first.starts(startOf()))[0]).toMatchObject({ state: 'skipped', reason: 'the project is paused' })
    updateProject(root, project.slug, { archivedAt: Date.now() })
    expect((await first.starts(start))[0]).toMatchObject({ state: 'started', repeated: true })
    expect((await first.starts(startOf()))[0]).toMatchObject({ state: 'skipped', reason: 'project archived' })
    expect(threads()).toHaveLength(1)
  })

  it('is not held back while the run before still works, and is skipped with the reason at the daily cap', async () => {
    writeTasks([{}])
    const { starts, settled } = app({ dailyCap: 2 })
    const results = await starts(startOf(), startOf(), startOf())
    expect(results.map(r => r.state)).toEqual(['started', 'started', 'skipped'])
    expect(results[2]).toMatchObject({ reason: expect.stringContaining('The daily cap is reached') })
    await settled()
  })

  it('says why a task cannot be run: it is gone, off, has nothing to do, or the start cannot be read', async () => {
    writeTasks([{ enabled: false }, { id: 'empty', actions: [{ type: 'webhook', url: 'https://example.test' }] }])
    const { starts } = app()
    const results = await starts(startOf(), startOf({ taskId: 'nobody' }), startOf({ taskId: 'empty' }), { id: 'x', taskId: 'task1' }, 'what')
    expect(results.map(r => (r.state === 'refused' ? r.code : r.state))).toEqual(['task_off', 'task_gone', 'failed', 'invalid'])
    writeFileSync(resolveAutomationsConfigPath(root), '{ half')
    expect((await starts(startOf()))[0]).toMatchObject({ state: 'refused', code: 'failed', message: 'The automations of the workspace cannot be read' })
    expect(threads()).toHaveLength(0)
    await expect(app().manager.startTasks(workspaceId, 'x')).rejects.toThrow('list')
    await expect(app().manager.startTasks(workspaceId, Array(21).fill(startOf()))).rejects.toThrow('at most 20')
  })
})

describe('a task whose runs continue one thread', () => {
  const inside = { runMode: 'inside_thread' }

  it('is told each start once, in their order, as the words of the app and never of the person', async () => {
    writeTasks([inside])
    const it1 = app()
    const first = startOf()
    await it1.starts(first)
    await it1.settled()
    const [thread] = threads()
    it1.finish(thread!.id)
    const list = [startOf(), startOf(), startOf()]
    const results = await it1.starts(...list)
    expect(results).toEqual(list.map(({ id }) => ({ id, state: 'started', threadId: thread!.id, projectId: project.id, continued: true })))
    const chat = disk.get(threads()[0]!.sessionId!)!
    expect(list.map(start => chat.filter(m => m.content.includes(taskStartStamp(start))).length)).toEqual([1, 1, 1])
    const order = list.map(start => chat.findIndex(m => m.content.includes(taskStartStamp(start))))
    expect(order).toEqual([...order].sort((a, b) => a - b))
    expect(threads()).toHaveLength(1)
    expect(threads()[0]!.scheduled!.start!.id).toBe(list[2]!.id)

    // After a restart nothing of the chats is in memory: they are read before a start is taken for a new one
    const after = app()
    expect((await after.starts(...list, first)).every(r => r.state === 'started' && r.repeated)).toBe(true)
    expect(disk.get(threads()[0]!.sessionId!)!).toHaveLength(chat.length)
  })

  it('has it still to come when the app was killed after the mark and before the words', async () => {
    writeTasks([inside])
    const before = app()
    await before.starts(startOf())
    await before.settled()
    const id = threads()[0]!.id
    before.finish(id)
    const start = startOf()
    updateThreads(root, project.slug, list => {
      list[0]!.scheduled = { ...list[0]!.scheduled!, lastRunAt: new Date().toISOString(), start: { id: start.id, kind: 'address', number: start.number } }
    })
    const [result] = await app().starts(start)
    expect(result).toEqual({ id: start.id, state: 'started', threadId: id, projectId: project.id, continued: true })
    expect(disk.get(threads()[0]!.sessionId!)!.filter(m => m.content.includes(taskStartStamp(start)))).toHaveLength(1)
  })

  it('does not call a start settled while its words are on their way, and does not send them twice', async () => {
    writeTasks([inside])
    let hold = false
    const held = app({}, { hold: () => hold })
    await held.starts(startOf())
    await held.settled()
    held.finish(threads()[0]!.id)
    hold = true
    const start = startOf()
    const slow = held.starts(start)
    const second = held.starts(start)
    await new Promise(r => setTimeout(r, 200))
    hold = false
    expect((await slow)[0]).toMatchObject({ state: 'started', continued: true })
    expect((await second)[0]).toMatchObject({ state: 'started', repeated: true })
    expect(disk.get(threads()[0]!.sessionId!)!.filter(m => m.content.includes(taskStartStamp(start)))).toHaveLength(1)
  })

  it('collects no more than ten messages while the thread takes none', async () => {
    writeTasks([inside])
    const it1 = app()
    await it1.starts(startOf())
    await it1.settled()
    it1.finish(threads()[0]!.id)
    updateThreads(root, project.slug, list => { list[0]!.pendingNotes = Array.from({ length: 10 }, (_, i) => `note ${i}`) })
    expect((await it1.starts(startOf()))[0]).toMatchObject({ state: 'skipped', reason: expect.stringContaining('10 messages wait') })
  })
})

describe('a task whose runs are chats', () => {
  it('starts one chat for each start, tells it once, and finds it again after a kill before the words', async () => {
    writeTasks([{ projectId: undefined }])
    const { manager } = app()
    const created: Array<Record<string, unknown>> = []
    const sent: string[] = []
    let kill = true
    Object.assign(manager, {
      createSession: async (_ws: string, options: Record<string, unknown>, internal: { triggeredBy: Record<string, unknown> }) => {
        created.push({ ...options, ...internal })
        const id = `chat-${created.length}`
        manager.sessions.set(id, { id, workspace: { id: workspaceId }, messages: [], messagesLoaded: true, triggeredBy: internal.triggeredBy } as never)
        return { id }
      },
      sendMessage: async (id: string, text: string, _a: unknown, _b: unknown, _c: unknown, _d: unknown, _e: unknown, onAck: (id: string, outcome: string) => void) => {
        if (kill) throw new Error('killed')
        sent.push(text)
        manager.sessions.get(id)!.messages.push({ id: 'm', role: 'user', content: text, timestamp: 1 } as never)
        onAck('m', 'started')
      },
    })
    const start = startOf()
    expect((await manager.startTasks(workspaceId, [start])).results[0]).toMatchObject({ state: 'refused', code: 'failed', message: 'killed' })
    kill = false
    expect((await manager.startTasks(workspaceId, [start])).results[0]).toEqual({ id: start.id, state: 'started', sessionId: 'chat-1', repeated: true })
    expect((await manager.startTasks(workspaceId, [start])).results[0]).toEqual({ id: start.id, state: 'started', sessionId: 'chat-1', repeated: true })
    expect(created).toHaveLength(1)
    expect(created[0]).toMatchObject({ name: 'Look into errors', permissionMode: 'safe', triggeredBy: { startId: start.id, automationId: 'task1' } })
    expect(sent).toHaveLength(1)
    expect(sent[0]).toContain('approves nothing')
    expect((await manager.startTasks(workspaceId, [startOf()])).results[0]).toEqual({ id: expect.any(String), state: 'started', sessionId: 'chat-2' })
  })
})

describe('how a run stands (task_start.changed)', () => {
  it('is told once for each change, two seconds apart, with the latest state and what it cost', () => {
    let now = 1_000
    const waiting: Array<{ at: number; fn: () => void }> = []
    const told: TaskRunChanged[] = []
    writeTasks([{}])
    const events = new TaskRunEvents({
      project: () => ({ root, slug: project.slug }),
      emit: change => { told.push(change) },
      spentUsd: () => 0.123456,
      timers: { now: () => now, setTimeout: (fn, ms) => { const t = { at: now + ms, fn }; waiting.push(t); return t }, clearTimeout: t => { const i = waiting.indexOf(t as never); if (i >= 0) waiting.splice(i, 1) } },
    })
    const start = startOf()
    const at = new Date().toISOString()
    updateThreads(root, project.slug, list => {
      list.push({ id: 'thr_a', title: 'a', task: 'x', createdAt: at, lastActivityAt: at, folder, isolation: 'folder', waitsFor: [], doneWhen: [], labels: [], scheduled: { taskId: 'task1', name: 'A', trigger: 'wake_link', start: { id: start.id, kind: 'address', number: 1 } } } as never)
      list.push({ id: 'thr_b', title: 'b', task: 'x', createdAt: at, lastActivityAt: at, folder, isolation: 'folder', waitsFor: [], doneWhen: [], labels: [], scheduled: { taskId: 'task1', name: 'B', trigger: 'schedule' } } as never)
    })
    const set = (patch: Partial<ThreadRecord>) => { updateThreads(root, project.slug, list => { Object.assign(list[0]!, patch) }); events.changed('ws', project.id) }
    events.changed('ws', project.id)
    expect(told).toEqual([{ workspaceId: 'ws', projectId: project.id, threadId: 'thr_a', taskId: 'task1', startId: start.id, state: 'queued', spentUsd: 0.1235, at: new Date(1_000).toISOString() }])
    events.changed('ws', project.id)
    set({ sessionId: 's1', running: true })
    set({ running: false, stopped: { reason: 'person', at } as never })
    expect(told).toHaveLength(1)
    now += 2_000
    for (const t of waiting.splice(0)) t.fn()
    expect(told.map(t => t.state)).toEqual(['queued', 'stopped'])

    // What the platform asks for is told, also when nothing changed; a thread that is gone was stopped
    events.tell('ws', { startId: 'older', taskId: 'task1', projectId: project.id, threadId: 'thr_a' })
    events.tell('ws', { startId: 'x', taskId: 'task1', projectId: project.id, threadId: 'thr_gone' })
    expect(told.slice(2)).toEqual([expect.objectContaining({ startId: 'older', state: 'stopped', spentUsd: 0.1235 }), expect.objectContaining({ startId: 'x', state: 'stopped', spentUsd: 0 })])
    events.dispose()
  })

  it('comes from the service as threads change', async () => {
    writeTasks([{}])
    const { starts, told, settled } = app()
    const start = startOf()
    await starts(start)
    await settled()
    expect(told[0]).toMatchObject({ startId: start.id, threadId: threads()[0]!.id, taskId: 'task1' })
  })
})
