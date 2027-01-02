/**
 * The end of a budget in money in a project (CTL-1): its threads and its coordinator wait, take no place meanwhile, and go on by themselves when a new day,
 * week or month begins or somebody raises the budget; also after a restart.
 */
import { afterEach, beforeEach, describe, expect, it, jest, spyOn } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { BudgetEndNotice } from '@nexgile/core/types'
import { forgetThreadSessions, getThreadReportCallbacks } from '@nexgile/shared/agent'
import { addTrustedFolder, removeTrustedFolder } from '@nexgile/shared/config'
import { createProject, loadProject, loadProjectById, updateProject } from '@nexgile/shared/projects'
import type { CreateSessionOptions, SendMessageOptions } from '@nexgile/shared/protocol'
import { appendProjectChatEntry, newThreadsId, readProjectChat, readThreadsIndex, type ThreadRecord, updateThreads } from '@nexgile/shared/threads'
import { DEFAULT_THREADS_SETTINGS } from '@nexgile/shared/threads/settings'
import { threadState } from '@nexgile/shared/threads/state'
import type { SessionCompletionEvent } from '../sessions/SessionManager'
import type { SessionWork } from '../sessions/session-manager/turn-persons'
import { BudgetTimers, THREAD_LOOKS_MS } from './budget-waits'
import { type CoordinatorSessions, ProjectCoordinator } from './coordinator'
import { ThreadsService } from './service'
import { ThreadWorktrees } from './worktrees'

const inHours = (hours: number) => new Date(Date.now() + hours * 3_600_000).toISOString()
const END = (more: Partial<BudgetEndNotice> = {}): BudgetEndNotice => ({ scope: 'person', work: 'all', period: 'day', amountUsd: 7_741.5, resetsAt: inHours(5), timeZone: 'UTC', person: 'mia', ...more })
const until = async (isDone: () => boolean, what: string) => {
  for (let i = 0; i < 400 && !isDone(); i++) await Bun.sleep(5)
  if (!isDone()) throw new Error(`timed out: ${what}`)
}

let dir: string
let root: string
let folder: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'budget-waits-'))
  root = join(dir, 'workspace')
  folder = join(dir, 'shop')
  mkdirSync(folder, { recursive: true })
  addTrustedFolder(folder)
})
afterEach(() => {
  forgetThreadSessions()
  removeTrustedFolder(folder)
  rmSync(dir, { recursive: true, force: true })
})

describe('BudgetTimers', () => {
  afterEach(() => { jest.useRealTimers() })

  it('says when each wait is over, also after more than 24.8 days, and once', () => {
    jest.useFakeTimers()
    const due: string[] = []
    const timers = new BudgetTimers<string>((key, of) => due.push(`${key}:${of}`))
    timers.set('a', 'one', inHours(1), false)
    timers.set('b', 'two', inHours(24 * 30), false)
    jest.advanceTimersByTime(3_599_000)
    expect([due, timers.dueNow()]).toEqual([[], []])
    jest.advanceTimersByTime(2_000)
    expect([due, timers.dueNow()]).toEqual([['a:one'], [['a', 'one']]])
    timers.clear('a')
    jest.advanceTimersByTime(29 * 86_400_000)
    expect(due).toHaveLength(1)
    jest.advanceTimersByTime(86_400_000)
    expect(due).toEqual(['a:one', 'b:two'])
  })

  it('does not go round in a circle when this machine\'s clock is ahead: one that waited already looks again after 15 seconds', () => {
    jest.useFakeTimers()
    let looks = 0
    const timers = new BudgetTimers<string>(key => { looks += 1; timers.set(key, 'x', inHours(-1), true) })
    timers.set('a', 'x', inHours(-1), false)
    for (let second = 0; second < 60; second++) jest.advanceTimersByTime(1_000)
    expect(looks).toBeGreaterThanOrEqual(4)
    expect(looks).toBeLessThanOrEqual(5)
  })

  it('lets each look by itself now and then where that is asked for: the news of a budget that was raised may be lost', () => {
    jest.useFakeTimers()
    let looks = 0
    const timers = new BudgetTimers<string>(key => { looks += 1; timers.set(key, 'x', inHours(24 * 30), true) }, 900_000)
    timers.set('a', 'x', inHours(24 * 30), false)
    jest.advanceTimersByTime(899_000)
    expect(looks).toBe(0)
    for (let minute = 0; minute < 60; minute++) jest.advanceTimersByTime(60_000)
    expect(looks).toBe(4)
    // Its own time still comes first
    timers.set('a', 'x', inHours(0.1), false)
    jest.advanceTimersByTime(361_000)
    expect(looks).toBe(5)
  })

  it('lets all look at once when a budget was changed', () => {
    const due: string[] = []
    const timers = new BudgetTimers<string>(key => { due.push(key); timers.clear(key) })
    timers.set('a', 'x', inHours(5), false)
    timers.set('b', 'x', inHours(700), false)
    timers.lookNow()
    timers.lookNow()
    expect(due).toEqual(['a', 'b'])
    expect(timers.has('a')).toBe(false)
  })
})

describe('threads', () => {
  /** The person's or the organisation's budget, as the chats of the threads see it. */
  let end: BudgetEndNotice | null
  let sessions: ReturnType<typeof fakeSessions>
  let service: ThreadsService
  let awake: Map<string, boolean>

  function fakeSessions() {
    const complete = new Set<(evt: SessionCompletionEvent) => void>()
    const activity = new Map<string, (event?: { type: string }) => void>()
    const state = {
      created: [] as Array<CreateSessionOptions & { id: string }>,
      sent: [] as Array<{ sessionId: string; text: string; hidden?: boolean }>,
      wentOn: [] as string[],
      cancelled: [] as string[],
      wrote: 0,
      /** The chat of a thread holds what waited; one that was made anew does not. */
      goesOn: 'started' as 'started' | 'nothing',
      end: (sessionId: string, more: Partial<SessionCompletionEvent>) => { for (const listener of [...complete]) listener({ sessionId, workspaceId: 'ws', reason: 'error', ...more }) },
      step: (sessionId: string) => activity.get(sessionId)?.({ type: 'tool_start' }),
      api: {
        createSession: async (_ws: string, options?: CreateSessionOptions) => {
          state.created.push({ ...options!, id: `s${state.created.length + 1}` })
          return { id: `s${state.created.length}` } as never
        },
        sendMessage: async (sessionId: string, text: string, _a?: unknown, _b?: unknown, options?: SendMessageOptions) => { state.sent.push({ sessionId, text, ...(options?.hidden ? { hidden: true } : {}) }) },
        onSessionComplete: (listener: (evt: SessionCompletionEvent) => void) => { complete.add(listener); return () => { complete.delete(listener) } },
        onSessionActivity: (sessionId: string, listener: () => void) => { activity.set(sessionId, listener); return () => { activity.delete(sessionId) } },
        cancelProcessing: async (sessionId: string) => { state.cancelled.push(sessionId); state.end(sessionId, { reason: 'interrupted' }) },
        isWaitingForPerson: () => false,
        getSession: async (id: string) => ({ id, isProcessing: false }) as never,
        getSessionSnapshot: (id: string) => ({ id, tokenUsage: { inputTokens: 0, outputTokens: state.wrote, totalTokens: 0, contextTokens: 0, costUsd: 0 } }) as never,
        getProjectUsage: async () => null as never,
        setSessionThinkingLevel: () => {},
        goOnWith: async (sessionId: string) => {
          if (end) return { state: 'ended' as const, end }
          state.wentOn.push(sessionId)
          return { state: state.goesOn }
        },
      },
    }
    return state
  }
  const start = () => {
    service = new ThreadsService({
      resolveWorkspaceRoot: () => root,
      workspaceRoots: () => [root],
      sessions: sessions.api as never,
      settings: () => ({ ...DEFAULT_THREADS_SETTINGS, maxAtOnce: 2, defaultIsolation: 'folder' }),
      onChanged: () => {},
      worktrees: new ThreadWorktrees({ base: join(dir, 'worktrees'), hooksBase: join(dir, 'hooks') }),
    })
  }
  beforeEach(() => {
    end = null
    awake = new Map()
    sessions = fakeSessions()
    start()
  })

  let slug: string
  let projectId: string
  const add = (title: string, over: Partial<ThreadRecord> = {}) => {
    const thread: ThreadRecord = { id: newThreadsId('thr'), title, task: title, createdAt: new Date().toISOString(), folder, isolation: 'folder', waitsFor: [], doneWhen: [], labels: [], ...over }
    updateThreads(root, slug, threads => { threads.push(thread) })
    appendProjectChatEntry(root, slug, { id: newThreadsId('msg'), at: thread.createdAt, kind: 'thread_card', threadId: thread.id, title })
    return thread.id
  }
  const of = (id: string) => readThreadsIndex(root, slug).threads.find(one => one.id === id)!
  const project = () => { const made = createProject(root, { name: 'Shop', workingDirectory: folder }); slug = made.slug; projectId = made.id }
  /** Two threads work, one waits for a place, and the first one's budget ends. */
  const firstEnds = async (more: Partial<SessionCompletionEvent> = {}) => {
    project()
    const [a, b, c] = [add('A'), add('B'), add('C')]
    await service.runner.schedule('ws', projectId)
    expect([a, b, c].map(id => threadState(of(id)))).toEqual(['working', 'working', 'queued'])
    end = END()
    sessions.end('s1', { reason: 'interrupted', budgetEnd: { ...end, isCut: true }, ...more })
    await until(() => sessions.created.length === 3, 'C takes the place')
    return { a, b, c }
  }

  it('one whose budget ends waits, says why, and gives its place to the next one', async () => {
    const { a, b, c } = await firstEnds()
    expect(of(a).running).toBe(true)
    expect(of(a).retry).toEqual({ kind: 'budget', attempt: 1, since: expect.any(String), until: end!.resetsAt, detail: "Today's budget of the person whom this work is for is used. The step was finished, and nothing is lost. It goes on " + of(a).retry!.detail!.split(' It goes on ')[1], budgetEnd: { scope: 'person', work: 'all', period: 'day', resetsAt: end!.resetsAt, timeZone: 'UTC', person: 'mia', isCut: true } } as never)
    // How much it was is one person's to know, and a project's files are everybody's
    expect(JSON.stringify(readThreadsIndex(root, slug))).not.toMatch(/\b7,?741\b/)
    expect([of(b).sessionId, of(c).sessionId]).toEqual(['s2', 's3'])
  })

  it('goes on when a budget was raised, with a place of its own again', async () => {
    const { a, b } = await firstEnds()
    const later = add('D')
    end = null
    service.runner.budgetsChanged()
    await Bun.sleep(30)
    // Both places are taken
    expect(sessions.wentOn).toEqual([])
    await getThreadReportCallbacks('s2')!.report({ outcome: 'finished', summary: 'Done.', did: '' })
    sessions.end('s2', { reason: 'complete', finalText: 'Done.' })
    await until(() => sessions.wentOn.length === 1, 'it goes on')
    expect(sessions.wentOn).toEqual(['s1'])
    expect(of(a).retry).toBeUndefined()
    expect(of(b).running).toBeFalsy()
    // It comes before what has not begun
    expect(of(later).sessionId).toBeUndefined()
    // Its chat held what waited: nothing is sent beside it
    expect(sessions.sent.filter(one => one.sessionId === 's1')).toHaveLength(1)
  })

  it('is told to carry on when its chat held nothing', async () => {
    const { a } = await firstEnds()
    sessions.end('s3', { reason: 'complete', finalText: 'Done.' })
    sessions.goesOn = 'nothing'
    end = null
    service.runner.budgetsChanged()
    await until(() => sessions.sent.filter(one => one.sessionId === 's1').length === 2, 'the message')
    expect(sessions.sent.at(-1)).toMatchObject({ sessionId: 's1', hidden: true })
    expect(sessions.sent.at(-1)!.text).toContain('budget')
    expect(of(a).retry).toBeUndefined()
  })

  it('waits on when the money is still used up, and keeps since when', async () => {
    const { a } = await firstEnds()
    sessions.end('s3', { reason: 'complete', finalText: 'Done.' })
    const { since } = of(a).retry!
    end = END({ period: 'month', resetsAt: inHours(200) })
    service.runner.budgetsChanged()
    await until(() => of(a).retry?.until === end!.resetsAt, 'the new end')
    expect(of(a).retry).toMatchObject({ kind: 'budget', since, budgetEnd: { period: 'month' } })
    expect(sessions.wentOn).toEqual([])
  })

  it('goes on after a restart, when its time came while nobody was there', async () => {
    const { a } = await firstEnds()
    updateThreads(root, slug, threads => { const thread = threads.find(one => one.id === a)!; thread.retry!.until = inHours(-1) })
    // The others were cut off with the app; this one only waited
    const kept = sessions
    forgetThreadSessions()
    sessions = fakeSessions()
    start()
    end = null
    await service.runner.schedule('ws', projectId)
    await until(() => sessions.wentOn.length === 1, 'it goes on')
    expect(sessions.wentOn).toEqual(['s1'])
    expect(threadState(of(a))).toBe('working')
    expect(of(a).retry).toBeUndefined()
    expect(kept.wentOn).toEqual([])
  })

  it('looks by itself after a quarter of an hour, and waits on without a word while there is no money', async () => {
    const spy = spyOn(globalThis, 'setTimeout')
    try {
      const { a } = await firstEnds()
      const looks = spy.mock.calls.filter(([, ms]) => ms !== undefined && ms > THREAD_LOOKS_MS - 5_000)
      expect(looks.length).toBeGreaterThan(0)
      expect(Math.max(...looks.map(([, ms]) => ms!))).toBeLessThanOrEqual(THREAD_LOOKS_MS)
      const before = of(a)
      ;(looks[0]![0] as () => void)()
      await service.runner.schedule('ws', projectId)
      expect(of(a)).toEqual(before)
      expect(sessions.wentOn).toEqual([])
    } finally {
      spy.mockRestore()
    }
  })

  it('still waits after a restart before its time', async () => {
    const { a } = await firstEnds()
    forgetThreadSessions()
    sessions = fakeSessions()
    start()
    await service.runner.schedule('ws', projectId)
    expect(of(a)).toMatchObject({ running: true, retry: { kind: 'budget' } })
    expect(sessions.wentOn).toEqual([])
    // and can be stopped as any other
    await service.runner.stop('ws', projectId, a)
    expect(threadState(of(a))).toBe('stopped')
    expect(of(a).retry).toBeUndefined()
    end = null
    service.runner.budgetsChanged()
    await Bun.sleep(30)
    expect(sessions.wentOn).toEqual([])
  })

  it('a person\'s Stop, Pause and the end of the thread win over the budget', async () => {
    const { a } = await firstEnds()
    await service.runner.stop('ws', projectId, a)
    expect(of(a)).toMatchObject({ stopped: { reason: 'person' } })
    expect(of(a).retry).toBeUndefined()
    // One that reported before its budget ended is over
    await getThreadReportCallbacks('s2')!.report({ outcome: 'finished', summary: 'Done.', did: '' })
    sessions.end('s2', { reason: 'interrupted', budgetEnd: END() })
    const second = readThreadsIndex(root, slug).threads.find(one => one.sessionId === 's2')!
    expect([threadState(second), second.retry]).toEqual(['finished', undefined])
  })

  it('a scheduled run that did not begin is left out; one that was under way waits', async () => {
    project()
    const scheduled = { taskId: 'a1', name: 'Nightly', trigger: 'schedule' as const }
    const [a, b] = [add('Nightly', { scheduled }), add('Weekly', { scheduled })]
    await service.runner.schedule('ws', projectId)
    end = END()
    sessions.end('s1', { refused: true, budgetEnd: end, finalText: 'used' })
    sessions.end('s2', { reason: 'interrupted', budgetEnd: { ...end, isCut: true } })
    expect(of(a).running).toBeFalsy()
    expect(of(a).retry).toBeUndefined()
    expect(of(b)).toMatchObject({ running: true, retry: { kind: 'budget' } })
  })

  it('twenty threads whose budget ends at once wait, and go on two at a time', async () => {
    project()
    const ids = Array.from({ length: 20 }, (_, n) => add(`T${n}`))
    end = END({ scope: 'organization', amountUsd: null })
    void service.runner.schedule('ws', projectId)
    for (let n = 1; n <= 20; n++) {
      await until(() => sessions.sent.some(one => one.sessionId === `s${n}`), `s${n}`)
      sessions.end(`s${n}`, { refused: true, budgetEnd: end })
    }
    await until(() => ids.every(id => of(id).retry?.kind === 'budget'), 'all wait')
    end = null
    service.runner.budgetsChanged()
    await until(() => sessions.wentOn.length === 2, 'two go on')
    await Bun.sleep(50)
    expect(sessions.wentOn).toHaveLength(2)
    for (let done = 0; done < 20; done++) {
      await until(() => sessions.wentOn.length > done, `the ${done + 1}th`)
      const id = sessions.wentOn[done]!
      await getThreadReportCallbacks(id)!.report({ outcome: 'finished', summary: 'Done.', did: '' })
      sessions.end(id, { reason: 'complete', finalText: 'Done.' })
      expect(ids.filter(one => of(one).running && !of(one).retry).length).toBeLessThanOrEqual(2)
    }
    expect(new Set(sessions.wentOn).size).toBe(20)
    expect(sessions.created).toHaveLength(20)
  })
})

describe('the coordinator of a project', () => {
  const erin = { id: 'user-erin', name: 'Erin' }
  const eli = { id: 'user-eli', name: 'Eli' }
  let ended: Map<string, BudgetEndNotice>
  let wakes: string[]
  let answer: string | null
  let coordinator: ProjectCoordinator
  let work: Array<SessionWork | undefined>

  beforeEach(() => {
    ended = new Map()
    wakes = []
    work = []
    answer = 'Hello.'
    const complete = new Set<(evt: SessionCompletionEvent) => void>()
    let ids = 0
    const sessions = {
      createSession: async () => ({ id: `coord-${++ids}` }),
      getSession: async (id: string) => ({ id }),
      setWork: (_id: string, next: SessionWork) => { work.push(next) },
      sendMessage: async (sessionId: string, message: string) => {
        const end = ended.get(work.at(-1)?.askedBy ?? '') ?? ended.get('*')
        if (!end) wakes.push(message)
        for (const listener of [...complete]) listener({ sessionId, workspaceId: 'ws', ...(end ? { reason: 'error' as const, refused: true, budgetEnd: end, finalText: 'used' } : { reason: 'complete' as const, finalText: answer! }) })
      },
      onSessionComplete: (listener: (evt: SessionCompletionEvent) => void) => { complete.add(listener); return () => { complete.delete(listener) } },
      onSessionActivity: () => () => {},
      pendingPermissionAsks: () => [],
      cancelProcessing: async () => {},
      updateWorkingDirectory: () => {},
    } as unknown as CoordinatorSessions
    coordinator = new ProjectCoordinator(
      { sessions, settings: () => ({ ...DEFAULT_THREADS_SETTINGS, exploreOnFirstOpen: false }), changed: () => {}, isFolderTrusted: () => true, onThreadStarted: () => {} },
      (_ws, name) => {
        // As the program does: a turn that ends after its test finds no project any more
        const found = loadProject(root, name) ?? loadProjectById(root, name)
        if (!found) throw new Error(`no project ${name}`)
        return found
      },
    )
  })
  const make = () => updateProject(root, createProject(root, { name: 'Shop', workingDirectory: folder }).slug, { threadSettings: { startPolicy: 'start' } })
  const chat = (slug: string) => readProjectChat(root, slug).map(entry => (entry.kind === 'event' ? entry.event : 'text' in entry ? String(entry.text) : entry.kind))

  it('keeps what was asked, says so once, and answers all when there is money again', async () => {
    const { slug, id } = make()
    ended.set(erin.id, END({ person: erin.id }))
    coordinator.postMessage('ws', slug, 'One', [], undefined, erin)
    await coordinator.idle('ws', id)
    expect(chat(slug)).toEqual(['One', 'budget_end'])
    expect(readProjectChat(root, slug).at(-1)).toMatchObject({ budgetEnd: { scope: 'person', person: erin.id } })
    expect(JSON.stringify(readProjectChat(root, slug))).not.toMatch(/7,?741/)
    expect(readThreadsIndex(root, slug).coordinatorWaitsUntil).toBe(ended.get(erin.id)!.resetsAt)
    ended.clear()
    coordinator.budgetsChanged()
    await until(() => wakes.length === 1, 'the answer')
    await coordinator.idle('ws', id)
    expect(wakes[0]).toContain('One')
    expect(chat(slug)).toEqual(['One', 'budget_end', 'Hello.'])
    expect(readThreadsIndex(root, slug).coordinatorWaitsUntil).toBeUndefined()
    coordinator.budgetsChanged()
    await Bun.sleep(20)
    expect(wakes).toHaveLength(1)
  })

  it('answers the others while one person\'s budget is used up', async () => {
    const { slug, id } = make()
    ended.set(erin.id, END({ person: erin.id }))
    coordinator.postMessage('ws', slug, 'From Erin', [], undefined, erin)
    await coordinator.idle('ws', id)
    coordinator.postMessage('ws', slug, 'From Eli', [], undefined, eli)
    await until(() => wakes.length === 1, 'the answer to Eli')
    await coordinator.idle('ws', id)
    expect(wakes[0]).toContain('From Eli')
    expect(work.at(-1)).toEqual({ kind: 'thread', goesOnBy: 'sender', askedBy: eli.id, from: [`person:${eli.id}`] })
    ended.clear()
    coordinator.budgetsChanged()
    await until(() => wakes.length === 2, 'the answer to Erin')
    expect(wakes[1]).toContain('From Erin')
  })

  it('answers nobody at the end of the organisation\'s budget, and says it once', async () => {
    const { slug, id } = make()
    ended.set('*', END({ scope: 'organization', amountUsd: null, person: undefined }))
    coordinator.postMessage('ws', slug, 'From Erin', [], undefined, erin)
    await coordinator.idle('ws', id)
    coordinator.postMessage('ws', slug, 'From Eli', [], undefined, eli)
    await coordinator.idle('ws', id)
    await Bun.sleep(20)
    expect(wakes).toEqual([])
    expect(chat(slug).filter(one => one === 'budget_end').length).toBeLessThanOrEqual(2)
    ended.clear()
    coordinator.budgetsChanged()
    await until(() => wakes.length > 0, 'the answer')
    await coordinator.idle('ws', id)
    expect(wakes.join('\n')).toContain('From Erin')
    expect(wakes.join('\n')).toContain('From Eli')
  })
})
