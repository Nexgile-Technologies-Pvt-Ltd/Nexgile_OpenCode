/**
 * AUT-5 (#2352): the limits of a task hold for every way in which it starts, over a restart, and only an owner lets more through. The
 * counting itself is tested in `packages/shared/src/automations/task-ledger.test.ts`.
 */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { forgetThreadSessions, getThreadReportCallbacks } from '@nexgile/shared/agent'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { addTrustedFolder, addWorkspace, removeTrustedFolder } from '@nexgile/shared/config'
import { loadStoredConfig, saveConfig } from '@nexgile/shared/config/storage'
import { createProject, type LoadedProject } from '@nexgile/shared/projects'
import { readThreadsIndex, updateThreads } from '@nexgile/shared/threads'
import { DEFAULT_THREADS_SETTINGS, type ThreadsSettings } from '@nexgile/shared/threads/settings'
import type { TaskStart } from '@nexgile/shared/threads/task-starts'
import type { ThreadRecord } from '@nexgile/shared/threads/types'
import type { TaskLimitNotice, TaskLimits, TaskLimitsView } from '@nexgile/shared/automations/task-limits'
import { resolveAutomationsConfigPath } from '@nexgile/shared/automations/resolve-config-path'
import type { PendingPrompt } from '@nexgile/shared/automations'
import { SessionManager, type SessionCompletionEvent } from '../sessions/SessionManager'
import { mayRaiseTaskLimits } from '../handlers/task-limit-rights'
import { setSessionRuntimeHooks, sessionRuntimeHooks } from '../sessions/session-manager/runtime'
import type { AskedModel } from './runner'
import { ThreadsService } from './service'

let dir: string
let root: string
let workspaceId: string
let project: LoadedProject['config']
let notices: TaskLimitNotice[]
let fullTold: number
/** The platform, when a person changed a limit. */
let tellNow: () => Promise<void>
const apps: Array<{ manager: SessionManager }> = []
const savedHooks = { ...sessionRuntimeHooks }

beforeEach(() => {
  if (!process.env.NEXGILE_CONFIG_DIR) throw new Error('Run from the repository root so the test preload sets NEXGILE_CONFIG_DIR')
  if (!loadStoredConfig()) saveConfig({ workspaces: [], activeWorkspaceId: null, activeSessionId: null } as never)
  dir = mkdtempSync(join(tmpdir(), 'aut5-'))
  mkdirSync(join(dir, 'shop'), { recursive: true })
  const workspace = addWorkspace({ name: `aut5-${dir.slice(-6)}`, rootPath: join(dir, 'workspace') })
  workspaceId = workspace.id
  root = workspace.rootPath.replace(/^~(?=$|[\\/])/, homedir())
  project = createProject(root, { name: 'Shop', workingDirectory: join(dir, 'shop') })
  notices = []
  fullTold = 0
  tellNow = async () => {}
  disk.clear()
  cost.clear()
  heard.clear()
  stopped.length = 0
})
afterEach(() => {
  for (const { manager } of apps.splice(0)) for (const limits of manager.taskLimitsOf.values()) limits.close()
  setSessionRuntimeHooks({ ...savedHooks, startScheduledThread: savedHooks.startScheduledThread, threadOfStart: null, startKeptIn: null, tellThreadRun: undefined, taskLimitReached: undefined, taskFullChanged: undefined })
  forgetThreadSessions()
  rmSync(dir, { recursive: true, force: true })
})

const matcher = (over: Record<string, unknown> = {}): Record<string, unknown> => ({ id: 'task1', name: 'Look into errors', cron: '0 9 * * 1-5', projectId: project.id, actions: [{ type: 'prompt', prompt: 'Look into it.' }], ...over })
function writeTasks(...tasks: Array<Record<string, unknown>>): void {
  mkdirSync(root, { recursive: true })
  writeFileSync(resolveAutomationsConfigPath(root), JSON.stringify({ version: 2, automations: { SchedulerTick: tasks } }))
}
const history = (): Array<Record<string, unknown>> => {
  const path = join(root, 'automations-history.jsonl')
  return existsSync(path) ? readFileSync(path, 'utf-8').trim().split('\n').filter(Boolean).map(l => JSON.parse(l)) : []
}
const threads = (): ThreadRecord[] => readThreadsIndex(root, project.slug).threads

let n = 0
const startOf = (over: Partial<TaskStart> = {}): TaskStart => {
  n++
  return { id: crypto.randomUUID(), taskId: 'task1', kind: 'address', number: n, at: new Date(1_800_000_000_000 + n).toISOString(), title: `Error ${n}`, fields: [], ...over }
}

/** The chats of the threads as they stand on the disk, and what they cost. */
const disk = new Map<string, Array<{ role: 'user'; content: string }>>()
const cost = new Map<string, number>()
/** Who listens to the events of a chat, and the chats whose turn was stopped. */
const heard = new Map<string, (event?: { type: string; toolUseId?: string }) => void>()
const stopped: string[] = []

function app(settings: Partial<ThreadsSettings> = {}) {
  const complete = new Set<(evt: SessionCompletionEvent) => void>()
  let made = disk.size
  const manager = new SessionManager()
  const service = new ThreadsService({
    resolveWorkspaceRoot: () => root,
    workspaceRoots: () => [root],
    settings: () => ({ ...DEFAULT_THREADS_SETTINGS, enabled: true, defaultIsolation: 'folder', ...settings }),
    onChanged: () => {},
    tasksChanged: (id, projectId) => manager.threadsOfTasksChanged(id, projectId),
    sessions: {
      createSession: async () => {
        const id = `s${++made}`
        disk.set(id, [])
        return { id }
      },
      getSession: async (id: string) => ({ id, messages: disk.get(id) ?? [] }),
      getSessionSnapshot: (id: string) => ({ id, messages: [], tokenUsage: { costUsd: cost.get(id) ?? 0 } }),
      messagesInMemory: (id: string) => disk.get(id) ?? [],
      sendMessage: async (id: string, content: string) => { disk.get(id)!.push({ role: 'user', content }) },
      onSessionComplete: (l: (evt: SessionCompletionEvent) => void) => { complete.add(l); return () => { complete.delete(l) } },
      onSessionActivity: (id: string, listener: (event?: { type: string; toolUseId?: string }) => void) => { heard.set(id, listener); return () => { heard.delete(id) } },
      cancelProcessing: async (id: string) => { stopped.push(id) },
      isWaitingForPerson: () => false,
    } as never,
  })
  Object.assign(manager, { sendEvent: () => {}, waitForSessionsLoaded: async () => {}, flushSession: async () => {}, costWithSubtasks: (id: string) => cost.get(id) })
  setSessionRuntimeHooks({
    startScheduledThread: async input => service.startScheduledRun(input.workspaceId, input.projectId, { ...input, trigger: input.trigger ?? 'schedule' }),
    threadOfStart: async ({ workspaceId: ws, projectId, taskId, start }) => service.startedFor(ws, projectId, taskId, start),
    startKeptIn: ({ workspaceId: ws, projectId, threadId, start }) => service.startKeptIn(ws, projectId, threadId, start),
    taskLimitReached: notice => { notices.push(notice) },
    taskFullChanged: (_workspace, now) => {
      fullTold++
      if (now) return tellNow()
    },
  })
  apps.push({ manager })
  /** The thread's turn ended with a report. */
  const finish = (threadId: string, usd = 0) => {
    updateThreads(root, project.slug, list => {
      const th = list.find(t => t.id === threadId)!
      th.sessionId ??= `chat-of-${threadId}`
      if (!disk.has(th.sessionId)) disk.set(th.sessionId, [])
      cost.set(th.sessionId, usd)
      th.isolation = 'folder'
      th.running = undefined
      th.lastReport = { at: new Date().toISOString(), report: { outcome: 'finished', summary: 'done', asked: '', did: '', assumed: [], couldNotReach: [], doneWhen: [] } }
    })
    manager.threadsOfTasksChanged(workspaceId, project.id)
  }
  return {
    service, manager, finish,
    /** The turn of the chat that worked last ended. */
    end: (reason: SessionCompletionEvent['reason']) => { for (const l of [...complete]) l({ sessionId: `s${made}`, workspaceId, reason } as SessionCompletionEvent) },
    starts: (...list: TaskStart[]) => manager.startTasks(workspaceId, list),
    run: (trigger: 'run_now' | 'wake_link' = 'run_now', text?: string) => manager.runScheduledTask({ workspaceId, taskId: 'task1', trigger, ...(text ? { text } : {}) }),
    view: async () => (await manager.getTaskLimits(workspaceId, 'task1'))!,
    /** Its time comes. */
    tick: (over: Partial<PendingPrompt> = {}) => (manager as unknown as { runReadyPrompts(id: string, root: string, prompts: PendingPrompt[], graph: unknown): Promise<void> }).runReadyPrompts(workspaceId, root, [{ prompt: 'Look into it.', event: 'SchedulerTick', matcherId: 'task1', automationName: 'Look into errors', projectId: project.id, mentions: [], labels: [], ...over } as never], { depth: 1 }),
  }
}
const until = async (is: () => boolean | Promise<boolean>) => {
  for (let tries = 0; tries < 400; tries++) {
    if (await is()) return
    await new Promise(resolve => setTimeout(resolve, 10))
  }
  throw new Error('It did not happen')
}
const states = (answer: { results: Array<{ state: string }> }) => answer.results.map(result => result.state)

describe('every way in which a task starts goes through its limits', () => {
  it('messages from outside: as many runs as the hour takes, the rest skipped with the limit, and one line in the history', async () => {
    writeTasks(matcher({ limits: { perHour: 4, atOnce: null } }))
    const { starts, view, manager } = app()
    const [a, b] = await Promise.all([starts(...Array.from({ length: 10 }, () => startOf())), starts(...Array.from({ length: 10 }, () => startOf()))])
    expect([...states(a), ...states(b)].filter(state => state === 'started')).toHaveLength(4)
    expect(b.results[9]).toMatchObject({ state: 'skipped', limit: { by: 'hour', until: expect.any(String) }, reason: expect.stringContaining('the runs of this hour are used up') })
    expect(threads()).toHaveLength(4)
    expect(history().filter(entry => entry.skipped)).toHaveLength(1)
    expect(await view()).toMatchObject({ kind: 'outside', use: { hour: { runs: 4 }, working: 4 }, skipped: { hour: 16 }, full: { by: 'hour' } })
    for (const limits of manager.taskLimitsOf.values()) limits.close()
    expect(notices).toEqual([expect.objectContaining({ workspaceId, taskId: 'task1', projectId: project.id, projectSlug: project.slug, kind: 'skipped', by: 'hour', count: 16 })])
    // the platform keeps to it from this answer on
    expect(b.full).toEqual([{ taskId: 'task1', by: 'hour', until: expect.any(String), waits: false, skips: null }])
  })

  it('Run now, a wake link, a message, its time and a test share one count', async () => {
    writeTasks(matcher({ limits: { perHour: 5, atOnce: null } }))
    const { starts, run, tick, manager, view, finish } = app()
    await run()
    await run('wake_link', 'hello')
    await starts(startOf())
    for (const thread of threads()) finish(thread.id)
    await tick()
    const test = await manager.admitTaskTest(workspaceId, 'task1')
    expect(test).toMatchObject({ ok: true, runUsd: 20 })
    expect((await view()).use.hour.runs).toBe(5)
    expect(await run()).toMatchObject({ skipped: expect.stringContaining('this hour'), limit: { by: 'hour', waits: false } })
    expect(await run('wake_link', 'again')).toMatchObject({ limit: { by: 'hour' } })
    expect(states(await starts(startOf()))).toEqual(['skipped'])
    expect(await manager.admitTaskTest(workspaceId, 'task1')).toMatchObject({ ok: false, by: 'hour' })
    const before = threads().length
    let asked = 0
    ;(manager as unknown as { semanticConditionChecker: unknown }).semanticConditionChecker = () => async () => { asked++; return { run: true } }
    await tick({ semanticCondition: 'something new' } as never)
    expect(threads()).toHaveLength(before)
    expect(asked).toBe(0)
    expect((await view()).skipped.hour).toBe(5)
  })

  it('an address that nobody may use up: a limit of zero starts nothing, by no way', async () => {
    writeTasks(matcher({ limits: { perDay: 0, whenFull: 'wait' } }))
    const { starts, run, tick, view } = app()
    expect((await starts(startOf())).results[0]).toMatchObject({ state: 'skipped', limit: { by: 'day', until: null }, reason: expect.stringContaining('set to 0') })
    expect(await run()).toMatchObject({ limit: { by: 'day', until: null, waits: false } })
    await tick()
    expect(threads()).toEqual([])
    expect((await view()).full).toEqual({ by: 'day', until: null, waits: false })
  })

  it('limits in the file that cannot be read are no reason to run without any', async () => {
    writeTasks(matcher({ limits: { perHour: 'many' } }))
    const { starts, run } = app()
    expect((await starts(startOf())).results[0]).toMatchObject({ state: 'refused', message: expect.stringContaining('cannot be read') })
    await expect(run()).rejects.toThrow('cannot be read')
    expect(threads()).toEqual([])
  })
})

describe('a run stops at what it may cost', () => {
  it('its thread has the limit as its budget, or what is left of the month', async () => {
    writeTasks(matcher({ limits: { runUsd: 2, monthUsd: 3.5, atOnce: null } }))
    const { starts } = app()
    expect(states(await starts(startOf(), startOf()))).toEqual(['started', 'started'])
    expect(threads().map(thread => thread.budget?.usd)).toEqual([2, 1.5])
    // what is left is held by the two
    expect((await starts(startOf())).held).toEqual([{ taskId: 'task1', by: 'month', until: null }])
  })

  it('no limit for the money: no budget', async () => {
    writeTasks(matcher({ limits: { runUsd: null, monthUsd: null } }))
    const { run } = app()
    await run()
    expect(threads()[0]!.budget).toBeUndefined()
  })

  it('a task that goes on in one thread gets the money of a run on top each time', async () => {
    writeTasks(matcher({ runMode: 'inside_thread', limits: { runUsd: 1, atOnce: 1 } }))
    const { run, finish, view } = app()
    await run()
    const [first] = threads()
    finish(first!.id, 0.8)
    await run()
    expect(threads()).toHaveLength(1)
    expect(threads()[0]!.budget).toMatchObject({ usd: 1.8, base: 1, spentUsd: 0.8 })
    finish(first!.id, 1.7)
    await until(async () => (await view()).use.month.usd === 1.7)
    expect((await view()).use.day.runs).toBe(2)
  })

  /** A run that may cost 2 dollars and works, and the events of its chat. */
  async function working() {
    const folder = join(dir, 'shop')
    addTrustedFolder(folder)
    writeTasks(matcher({ limits: { runUsd: 2 } }))
    const one = app()
    await one.starts(startOf())
    await one.service.runner.schedule(workspaceId, project.id)
    await until(() => heard.size === 1)
    removeTrustedFolder(folder)
    const [chat] = [...heard.keys()]
    const say = (event: { type: string; toolUseId?: string; toolName?: string; parentToolUseId?: string; requestId?: string }) => heard.get(chat!)!(event)
    return {
      ...one, say,
      /** The event is announced first, and what the request cost is counted in the same turn of the event loop. */
      asked: async (usd: number, of: { requestId?: string; parentToolUseId?: string } = {}) => {
        say({ type: 'usage_update', ...of })
        cost.set(chat!, usd)
        await Promise.resolve()
      },
      call: (id: string, more: { toolName?: string; parentToolUseId?: string } = {}) => say({ type: 'tool_start', toolUseId: id, toolName: 'Bash', ...more }),
      done: (id: string, more: { parentToolUseId?: string } = {}) => say({ type: 'tool_result', toolUseId: id, ...more }),
    }
  }

  it('its turn stops with the step that reached the limit: the calls of that step end first, and the next request is not waited for', async () => {
    const { asked, call, done } = await working()
    await asked(1.5)
    call('one')
    done('one')
    expect(stopped).toEqual([])
    await asked(2.5)
    call('two')
    call('three')
    done('two')
    // longer than the look a moment after each event: a long command of the last step is not cut
    await new Promise(resolve => setTimeout(resolve, 250))
    expect(stopped).toEqual([])
    done('three')
    expect(stopped).toHaveLength(1)
    await asked(3)
    expect(stopped).toHaveLength(1)
  })

  it('the next request is asked for before it leaves: none goes out once the limit is reached, however fast the agent is', async () => {
    const { asked, call, done, service } = await working()
    const [chat] = [...heard.keys()]
    const mayAsk = async () => !!(await service.runner.mayAskModel(chat!))
    expect(await mayAsk()).toBe(true)
    await asked(1.5)
    call('one')
    done('one')
    expect([await mayAsk(), stopped.length]).toEqual([true, 0])
    await asked(2.5)
    call('two')
    // the request is read before the end of the call that it follows: it does not leave, and the end stops the turn
    const next = mayAsk()
    done('two')
    expect([await next, stopped.length]).toEqual([false, 1])
    expect([await mayAsk(), stopped.length]).toEqual([false, 1])
    // a chat that is no thread's has no limit here
    expect(await service.runner.mayAskModel('another')).toBe(true)
  })

  it('its agent asks once more when its turn is over: not at the limit, before its end is worked through and after it; with more money it may, and the end of a turn waits for nobody', async () => {
    const { asked, service, end } = await working()
    const [chat] = [...heard.keys()]
    await asked(2.5)
    expect(await service.runner.mayAskModel(chat!)).toBe(false)
    expect(stopped).toHaveLength(1)
    end('interrupted')
    await until(() => !!threads()[0]!.budget!.ask)
    expect(await service.runner.mayAskModel(chat!)).toBe(false)
    updateThreads(root, project.slug, list => { for (const one of list) one.budget!.usd = 5 })
    for (let i = 0; i < 2; i++) {
      const since = performance.now()
      expect(await service.runner.mayAskModel(chat!)).toBe(true)
      expect(performance.now() - since).toBeLessThan(1_000)
    }
  })

  it('a step without calls that reached the limit: the next request does not leave', async () => {
    const { asked, service } = await working()
    await asked(2.5)
    expect(stopped).toEqual([])
    expect(await service.runner.mayAskModel([...heard.keys()][0]!)).toBe(false)
    expect(stopped).toHaveLength(1)
  })

  it('what the last request cost is heard after the next one: that waits for it', async () => {
    const { asked, call, service } = await working()
    const mayAsk = async () => !!(await service.runner.mayAskModel([...heard.keys()][0]!))
    expect(await mayAsk()).toBe(true)
    const next = mayAsk()
    // the machine is busy: the agent asked long before its words are read
    await new Promise(resolve => setTimeout(resolve, 300))
    await asked(2.5)
    call('one')
    expect([await next, stopped.length]).toEqual([false, 0])
  })

  it('a request of which nobody hears how it ended: the next one waits for two seconds, not longer. One that failed is not waited for', async () => {
    const { service } = await working()
    const mayAsk = () => service.runner.mayAskModel([...heard.keys()][0]!)
    const took = async (): Promise<[AskedModel, number]> => {
      const since = performance.now()
      const may = await mayAsk()
      if (typeof may !== 'object') throw new Error(`may it: ${may}`)
      return [may, performance.now() - since]
    }
    await took()
    const [second, waited] = await took()
    expect(waited).toBeWithin(1_900, 4_000)
    second.ended(null)
    expect((await took())[1]).toBeWithin(0, 1_000)
  })

  it('the agent is far behind: a request whose cost is known by its way waits for the word of the agent where that will reach the limit, and only there', async () => {
    const { asked, call, service } = await working()
    const mayAsk = async () => {
      const may = await service.runner.mayAskModel([...heard.keys()][0]!)
      return typeof may === 'object' ? may : null
    }
    const first = (await mayAsk())!
    first.ended(0.8)
    // not at the limit of 2 with it: on, though nobody has said it yet
    const second = (await mayAsk())!
    second.ended(1.3)
    const third = mayAsk()
    await new Promise(resolve => setTimeout(resolve, 2_600))
    await asked(0.8)
    await new Promise(resolve => setTimeout(resolve, 300))
    expect(await Promise.race([third, 'waits'])).toBe('waits')
    await asked(2.1)
    call('one')
    expect([await third, stopped.length]).toEqual([null, 0])
  }, 15_000)

  it('a call of the last step that asks a model itself gets nothing, and the turn stops when it has ended', async () => {
    const { asked, call, done, service } = await working()
    const [chat] = [...heard.keys()]
    await asked(2.5)
    call('one')
    expect([await service.runner.mayAskModel(chat!), stopped.length]).toEqual([false, 0])
    done('one')
    expect(stopped).toHaveLength(1)
  })

  it('its limit is taken away in its last step: it goes on', async () => {
    const { asked, call, service } = await working()
    const [chat] = [...heard.keys()]
    await asked(2.5)
    call('one')
    expect(await service.runner.mayAskModel(chat!)).toBe(false)
    updateThreads(root, project.slug, list => { for (const one of list) delete one.budget })
    expect(await service.runner.mayAskModel(chat!)).toBe(true)
    expect(stopped).toEqual([])
  })

  it('the report of that last step holds, and nobody is asked for more money', async () => {
    const { asked, call, done, end } = await working()
    await asked(2)
    call('one', { toolName: 'mcp__session__report_to_project' })
    await getThreadReportCallbacks([...heard.keys()][0]!)!.report({ outcome: 'finished', summary: 'Done.', did: '' })
    done('one')
    expect(stopped).toHaveLength(1)
    end('interrupted')
    await until(() => threads()[0]!.running === undefined)
    expect(threads()[0]).toMatchObject({ lastReport: { report: { outcome: 'finished', summary: 'Done.' } } })
    expect(threads()[0]!.budget!.ask).toBeUndefined()
  })

  it('a request that is told in pieces is one step, a further one is not, and a sub-agent is not waited for', async () => {
    const one = await working()
    await one.asked(2.1, { requestId: 'a' })
    await one.asked(2.4, { requestId: 'a' })
    expect(stopped).toEqual([])
    // its call failed in a way that told nobody of its end, and it asked again
    await one.asked(2.9, { requestId: 'b' })
    expect(stopped).toHaveLength(1)

    stopped.length = 0
    disk.clear()
    updateThreads(root, project.slug, list => { list.length = 0 })
    heard.clear()
    const two = await working()
    await two.asked(1, { requestId: 'a' })
    two.call('task', { toolName: 'Task' })
    await two.asked(1.5, { requestId: 'b', parentToolUseId: 'task' })
    expect(stopped).toEqual([])
    await two.asked(2.2, { requestId: 'c', parentToolUseId: 'task' })
    expect(stopped).toHaveLength(1)
  })

  it('a sub-task of that last step is not waited for: it asks on and on, as a sub-agent does', async () => {
    const { asked, call } = await working()
    await asked(2.5)
    call('sub', { toolName: 'mcp__session__new_task' })
    await until(() => stopped.length === 1)
  })

  it('a run that stopped at its budget holds back no other', async () => {
    writeTasks(matcher({ limits: { runUsd: 1, atOnce: 1 } }))
    const { run, tick } = app()
    await run()
    updateThreads(root, project.slug, list => { list[0]!.budget = { usd: 1, base: 1, spentUsd: 1.02, ask: { at: new Date().toISOString() } } })
    await tick()
    expect(threads()).toHaveLength(2)
  })

  it('only an owner lets a run of a task cost more; anybody may end it', async () => {
    writeTasks(matcher({ limits: { runUsd: 1, atOnce: 3 } }))
    const { run, service } = app()
    await run()
    await service.runner.settled()
    const [thread] = threads()
    const ask = () => updateThreads(root, project.slug, list => { list[0]!.budget = { usd: 1, base: 1, spentUsd: 1, ask: { at: new Date().toISOString() } }; list[0]!.running = undefined })
    ask()
    const person = (role: 'owner' | 'editor' | 'viewer' | 'platform') => ({ mayRaiseTaskLimits: mayRaiseTaskLimits({ principal: { role } as never }) })
    for (const role of ['editor', 'viewer', 'platform'] as const) {
      await expect(service.runner.answerBudget(workspaceId, project.id, thread!.id, true, person(role))).rejects.toMatchObject({ code: 'FORBIDDEN_ROLE' })
    }
    expect(threads()[0]!.budget).toMatchObject({ usd: 1 })
    expect((await service.runner.answerBudget(workspaceId, project.id, thread!.id, true, person('owner'))).budget).toMatchObject({ usd: 2 })
    ask()
    expect((await service.runner.answerBudget(workspaceId, project.id, thread!.id, false, person('editor'))).budget!.deniedAt).toBeString()
    // the desktop app has one person
    expect(mayRaiseTaskLimits({})).toBe(true)
  })

  it('the chat of a task that has no project: its limit is the chat\'s, and only an owner raises it', async () => {
    writeTasks(matcher({ projectId: undefined, limits: { runUsd: 1.5 } }))
    const { run, manager, view } = app()
    const created: Array<Record<string, unknown>> = []
    Object.assign(manager, {
      createSession: async (_ws: string, options: Record<string, unknown>, internal: { triggeredBy: unknown }) => {
        created.push(options)
        manager.sessions.set('chat-1', { id: 'chat-1', workspace: { id: workspaceId, rootPath: root }, messages: [], messagesLoaded: true, isProcessing: true, costLimitUsd: options.costLimitUsd, triggeredBy: internal.triggeredBy } as never)
        return { id: 'chat-1' }
      },
      sendMessage: async () => {},
      persistSession: () => {},
      pendingPermissionAsks: () => [],
    })
    expect(await run()).toEqual({ sessionId: 'chat-1' })
    expect(created).toEqual([expect.objectContaining({ costLimitUsd: 1.5 })])
    expect((await view()).use.working).toBe(1)
    expect(manager.isAboveTaskLimit('chat-1', 1)).toBe(false)
    expect(manager.isAboveTaskLimit('chat-1', 1.6)).toBe(true)
    expect(manager.isAboveTaskLimit('chat-1', null)).toBe(true)
    manager.sessions.get('chat-1')!.triggeredBy = undefined
    expect(manager.isAboveTaskLimit('chat-1', null)).toBe(false)
  })
})

describe('starts that wait', () => {
  it('stay with the platform, and those of other tasks go on', async () => {
    writeTasks(matcher({ limits: { perHour: 1, whenFull: 'wait', atOnce: null } }), matcher({ id: 'task2', name: 'Other' }))
    const { starts } = app()
    const [a, b, c, d] = [startOf(), startOf(), startOf({ taskId: 'task2' }), startOf()]
    expect(await starts(a, b, c, d)).toEqual({
      results: [expect.objectContaining({ id: a.id, state: 'started' }), expect.objectContaining({ id: c.id, state: 'started' })],
      held: [{ taskId: 'task1', by: 'hour', until: expect.any(String) }],
      // task2 has room, and the platform hears nothing of tasks that it did not ask about
      full: [{ taskId: 'task1', by: 'hour', until: expect.any(String), waits: true, skips: null }],
    })
    // the start that was held is its own again, not a second one
    expect((await starts(a)).results[0]).toMatchObject({ state: 'started', repeated: true })
  })

  it('what the platform skipped before a start counts before it, and the platform hears how many are left', async () => {
    writeTasks(matcher({ limits: { perHour: 1, offAfter: 30 } }))
    const { starts, view, manager } = app()
    expect(manager.fullTasks(workspaceId)).toBeNull()
    await manager.heardOfTaskStarts(workspaceId, { addresses: ['task1'], skipped: [] })
    await starts(startOf())
    expect(manager.fullTasks(workspaceId)).toEqual([{ taskId: 'task1', by: 'hour', until: expect.any(String), waits: false, skips: 30 }])
    const answer = await starts(startOf({ skippedBefore: { total: 28, by: 'hour' } }))
    expect(states(answer)).toEqual(['skipped'])
    expect(answer.full).toEqual([{ taskId: 'task1', by: 'hour', until: expect.any(String), waits: false, skips: 1, heard: 28 }])
    expect((await view()).skipped.hour).toBe(29)
    // it is no part of what the run is asked with
    expect(states(await starts(startOf({ skippedBefore: { total: 28, by: 'hour' } })))).toEqual(['skipped'])
    await until(async () => (await view()).off !== null)
    expect(await view()).toMatchObject({ off: { why: 'skipped', count: 30 }, platformSkips: 28 })
    expect(manager.fullTasks(workspaceId)).toEqual([])
    await manager.heardOfTaskStarts(workspaceId, { addresses: ['task1'], skipped: [{ taskId: 'task1', total: 31 }] })
    expect((await view()).skipped.hour).toBe(33)
  })

  it('the runner is told when a start that waits is due', async () => {
    writeTasks(matcher({ limits: { perHour: 1, whenFull: 'wait' } }))
    const { run, manager } = app()
    await run()
    expect(manager.nextTaskLimitAt(Date.now())).toBeNull()
    await run('wake_link')
    const next = manager.nextTaskLimitAt(Date.now())!
    expect(next).toBeGreaterThan(Date.now())
    expect(next - Date.now()).toBeLessThanOrEqual(3_600_000)
    expect(manager.nextTaskLimitAt(next)).toBeNull()
  })

  it('Run now while as many work as may: it begins by itself when one ends', async () => {
    writeTasks(matcher({ limits: { atOnce: 1 } }))
    const { run, finish, view } = app()
    await run()
    expect(await run()).toMatchObject({ limit: { by: 'at_once', waits: true, until: null } })
    expect(threads()).toHaveLength(1)
    expect((await view()).use.waiting).toBe(1)
    finish(threads()[0]!.id)
    await until(() => threads().length === 2)
    await until(async () => (await view()).use.waiting === 0)
    expect(threads()[1]!.task).toContain('It waited for room within the limits of the task (start ')
  })

  it('killed at any step, a start that waited runs once', async () => {
    for (const runMode of ['new_thread', 'inside_thread'] as const) {
      writeTasks(matcher({ runMode, limits: { atOnce: 1, perHour: null, perDay: null } }))
      const first = app()
      const count = threads().length
      await first.run()
      const working = threads().at(-1)!
      if (runMode === 'inside_thread') {
        // it waits for the hour: a start into the thread that is there is no further run beside it
        writeTasks(matcher({ runMode, limits: { perHour: 1, whenFull: 'wait' } }))
      }
      expect(await first.run('wake_link', `words for ${runMode}`)).toMatchObject({ limit: { waits: true } })
      const usage = join(root, 'automations-usage.json')
      const waiting = readFileSync(usage, 'utf-8')
      first.finish(working.id)
      if (runMode === 'inside_thread') await first.manager.raiseTaskLimits(workspaceId, 'task1', { perHour: null })
      const has = () => threads().filter(thread => thread.task.includes(`words for ${runMode}`) || (thread.pendingNotes ?? []).some(note => note.includes(`words for ${runMode}`)) || (disk.get(thread.sessionId ?? '') ?? []).some(message => message.content.includes(`words for ${runMode}`))).length
      await until(() => has() === 1)
      // killed before the ledger heard that it began: its file says that the start still waits, counted or not
      for (const counted of [false, true]) {
        const file = JSON.parse(waiting)
        if (counted) file.tasks.task1.waiting[0].counted = Date.now()
        file.tasks.task1.raised = { perHour: null, until: Date.now() + 3_600_000 }
        for (const limits of first.manager.taskLimitsOf.values()) limits.close()
        writeFileSync(usage, JSON.stringify(file))
        const again = app()
        for (const thread of threads()) again.finish(thread.id)
        await again.manager.syncTaskLimits({ id: workspaceId, rootPath: root })
        await until(async () => (await again.view()).use.waiting === 0)
        expect(threads()).toHaveLength(runMode === 'new_thread' ? count + 2 : count + 1)
        expect(has()).toBe(1)
        const words = [...threads().map(thread => thread.task), ...[...disk.values()].flat().map(message => message.content)].join('\n')
        expect(words.split(`words for ${runMode}`)).toHaveLength(2)
      }
      rmSync(usage)
      updateThreads(root, project.slug, list => { list.splice(0) })
      disk.clear()
    }
  })
})

describe('a restart', () => {
  it('forgets nothing that was counted', async () => {
    writeTasks(matcher({ limits: { perHour: 3, atOnce: null } }))
    const first = app()
    await first.starts(startOf(), startOf())
    const again = app()
    expect(states(await again.starts(startOf(), startOf()))).toEqual(['started', 'skipped'])
    expect((await again.view()).use.hour.runs).toBe(3)
  })

  it('the platform hands a start over again whose run was there: it counts once', async () => {
    writeTasks(matcher({ limits: { perHour: 2, atOnce: null } }))
    const start = startOf()
    await app().starts(start)
    const again = app()
    expect((await again.starts(start, startOf(), startOf())).results).toMatchObject([{ state: 'started', repeated: true }, { state: 'started' }, { state: 'skipped' }])
  })
})

describe('a task of before', () => {
  it('goes on as it did: forty runs in an hour, one that costs much, and one that fails again and again', async () => {
    writeTasks(matcher({ cron: '* * * * *' }))
    const now = Date.now()
    updateThreads(root, project.slug, list => {
      for (let i = 0; i < 40; i++) {
        const at = new Date(now - 90 * 60_000 + i * 60_000).toISOString()
        list.push({ id: `old${i}`, title: 'Look into errors', task: 'Look into it.', folder: join(dir, 'shop'), isolation: 'folder', waitsFor: [], doneWhen: [], labels: [], createdAt: at, lastActivityAt: at, scheduled: { taskId: 'task1', name: 'Look into errors', trigger: 'wake_link', lastRunAt: at }, sessionId: `old-chat-${i}`, resolvedAt: at, lastReport: { at, report: { outcome: 'failed', summary: '', asked: '', did: '', assumed: [], couldNotReach: [], doneWhen: [] } } } as never)
        cost.set(`old-chat-${i}`, i === 3 ? 9 : 0.5)
      }
    })
    const { run, view, finish } = app()
    expect(await view()).toMatchObject({ kind: 'outside', chosen: false, limits: { runUsd: 27, perHour: 120, atOnce: 10, offAfter: null }, before: { runs: expect.any(Number) } })
    for (let i = 0; i < 40; i++) {
      expect(await run()).toMatchObject({ threadId: expect.any(String) })
      const { id } = threads().at(-1)!
      finish(id, 0.5)
      updateThreads(root, project.slug, list => { const thread = list.find(th => th.id === id)!; thread.lastReport!.report.outcome = 'failed'; thread.resolvedAt = new Date().toISOString() })
    }
    expect(notices).toEqual([])
    expect(JSON.parse(readFileSync(resolveAutomationsConfigPath(root), 'utf-8')).automations.SchedulerTick[0].enabled).toBeUndefined()
  })
})

describe('the limits that somebody chooses', () => {
  const next: TaskLimits = { runUsd: 3.456, perHour: 1, perDay: 9, monthUsd: 40, atOnce: 2, offAfter: 7, whenFull: 'wait' }

  it('are kept in automations.json, hold from then on, and stay when the task is edited', async () => {
    writeTasks(matcher())
    const { manager, view, run } = app()
    const seen = await view()
    const saved = await manager.setTaskLimits(workspaceId, 'task1', next, seen.limits)
    expect(saved).toMatchObject({ chosen: true, limits: { ...next, runUsd: 3.46 }, before: null })
    const [task] = JSON.parse(readFileSync(resolveAutomationsConfigPath(root), 'utf-8')).automations.SchedulerTick
    expect(task).toEqual({ ...matcher(), limits: { ...next, runUsd: 3.46 } })
    const { applyScheduleEdit } = await import('@nexgile/shared/automations/project-schedules')
    expect(applyScheduleEdit(task, { name: 'Renamed', prompt: 'New', cron: '0 10 * * *', timezone: undefined } as never, Date.now())).toMatchObject({ limits: { perHour: 1 } })
    await run()
    expect(await run()).toMatchObject({ limit: { by: 'hour', waits: true } })
  })

  it('saved, raised and ended: the answer comes when the platform keeps to it, and a platform that is away holds nobody up', async () => {
    writeTasks(matcher({ limits: { perHour: 1 } }))
    const { manager, view, run } = app()
    await run()
    const seen: Array<string | undefined> = []
    let answer = () => {}
    tellNow = () => new Promise<void>(resolve => {
      seen.push(manager.fullTasks(workspaceId)![0]?.by)
      answer = resolve
    })
    for (const work of [
      async () => manager.raiseTaskLimits(workspaceId, 'task1', { perHour: 3 }),
      async () => manager.raiseTaskLimits(workspaceId, 'task1', null),
      async () => manager.setTaskLimits(workspaceId, 'task1', { ...(await view()).limits, perHour: 7 }, (await view()).limits),
    ]) {
      const told = seen.length
      let isDone = false
      const saving = work().then(() => void (isDone = true))
      await until(() => seen.length > told)
      await Bun.sleep(20)
      expect(isDone).toBe(false)
      answer()
      await saving
    }
    // what the platform would hear each time: room, none, room
    expect(seen).toEqual([undefined, 'hour', undefined])
    tellNow = async () => { throw new Error('away') }
    expect((await manager.raiseTaskLimits(workspaceId, 'task1', { perHour: 9 })).raised).toMatchObject({ perHour: 9 })
    tellNow = () => new Promise(() => {})
    const began = Date.now()
    expect((await manager.raiseTaskLimits(workspaceId, 'task1', null)).raised).toBeNull()
    expect(Date.now() - began).toBeLessThan(3_500)
  })

  it('two people at the same moment: the second one is told, and nothing is overwritten', async () => {
    writeTasks(matcher())
    const { manager, view } = app()
    const { limits } = await view()
    const both = await Promise.allSettled([manager.setTaskLimits(workspaceId, 'task1', next, limits), manager.setTaskLimits(workspaceId, 'task1', { ...next, perHour: 5 }, limits)])
    expect(both.map(result => result.status)).toEqual(['fulfilled', 'rejected'])
    expect((both[1] as PromiseRejectedResult).reason).toMatchObject({ code: 'TASK_LIMITS_CHANGED' })
    expect((await view()).limits.perHour).toBe(1)
  })

  it('a task that got its address just now: its page shows the stricter standards, and what is chosen beside them is saved', async () => {
    writeTasks(matcher())
    const { manager, view } = app()
    const { limits, outside } = await view()
    expect([limits.perHour, outside!.perHour]).toEqual([12, 6])
    expect((await manager.setTaskLimits(workspaceId, 'task1', { ...outside!, perDay: 9 }, outside)).limits).toMatchObject({ perHour: 6, perDay: 9 })
    // from then on somebody chose them, and only they count as seen
    await expect(manager.setTaskLimits(workspaceId, 'task1', next, outside)).rejects.toMatchObject({ code: 'TASK_LIMITS_CHANGED' })
  })

  it('what is no limit is refused, and so is a task that is not there', async () => {
    writeTasks(matcher())
    const { manager, view } = app()
    const { limits } = await view()
    for (const wrong of [null, {}, { ...next, perHour: -1 }, { ...next, extra: 1 }, { ...next, runUsd: '3' }]) await expect(manager.setTaskLimits(workspaceId, 'task1', wrong, limits)).rejects.toThrow()
    await expect(manager.setTaskLimits(workspaceId, 'other', next, limits)).rejects.toThrow('Task not found')
    await expect(manager.raiseTaskLimits(workspaceId, 'other', { perHour: 3 })).rejects.toThrow('Task not found')
    await expect(manager.raiseTaskLimits(workspaceId, 'task1', { runUsd: 100 })).rejects.toThrow()
    expect(await manager.getTaskLimits(workspaceId, 'other')).toBeNull()
    await expect(manager.getTaskLimits(workspaceId, 7)).rejects.toThrow()
    expect((await view()).chosen).toBe(false)
  })

  it('two an hour, five starts, raise for today: the rest goes on', async () => {
    writeTasks(matcher({ limits: { perHour: 2, whenFull: 'wait', atOnce: null } }))
    const { manager, run } = app()
    const answers = []
    for (let i = 0; i < 5; i++) answers.push(await run('wake_link', `text ${i}`))
    expect(answers.map(answer => answer.limit?.by ?? 'run')).toEqual(['run', 'run', 'hour', 'hour', 'hour'])
    const view: TaskLimitsView = await manager.raiseTaskLimits(workspaceId, 'task1', { perHour: 4 }, 'Olivia Owner')
    expect(view.raised).toMatchObject({ perHour: 4, by: 'Olivia Owner' })
    await until(() => threads().length === 4)
    await manager.raiseTaskLimits(workspaceId, 'task1', { perHour: 10 })
    await until(() => threads().length === 5)
  })

  it('it switches itself off in automations.json, tells its owner, and refuses what comes from outside', async () => {
    writeTasks(matcher({ limits: { perHour: 1, offAfter: 3, atOnce: null } }))
    const { starts, view } = app()
    expect(states(await starts(...Array.from({ length: 6 }, () => startOf())))).toEqual(['started', 'skipped', 'skipped', 'skipped', expect.any(String), expect.any(String)])
    await until(() => JSON.parse(readFileSync(resolveAutomationsConfigPath(root), 'utf-8')).automations.SchedulerTick[0].enabled === false)
    expect((await starts(startOf())).results[0]).toMatchObject({ state: 'refused', code: 'task_off' })
    expect(notices).toEqual([expect.objectContaining({ kind: 'off', why: 'skipped', by: 'hour', count: 3 })])
    expect((await view()).off).toMatchObject({ why: 'skipped', count: 3 })
  })
})
