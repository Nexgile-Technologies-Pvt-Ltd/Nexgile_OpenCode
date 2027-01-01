/**
 * AUT-7: the goal of a workstream over the threads channel, in a real Git repository: who set it stands in it, what is not complete is refused by name, the
 * second of two people is told, nothing is there while the host has no goals or they are off, and what the heartbeat hears of a round.
 */
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import { addWorkspace } from '@nexgile/shared/config'
import { loadStoredConfig, saveConfig } from '@nexgile/shared/config/storage'
import { addTrustedFolder, removeTrustedFolder } from '@nexgile/shared/config/trusted-folders'
import { setMessageRules } from '@nexgile/shared/message-rules'
import { createProject } from '@nexgile/shared/projects'
import { readProjectChat } from '@nexgile/shared/threads'
import type { GoalInput, GoalTried, GoalView } from '@nexgile/shared/threads/goals'
import type { HandlerFn, RequestContext, RpcServer } from '@nexgile/server-core/transport'
import type { HandlerDeps } from '../handler-deps'
import type { GoalNumbersHost, GoalStands } from '../../threads/goal-numbers'
import type { GoalActed } from '../../threads/goal-rounds'
import { setSessionRuntimeHooks } from '../../sessions/session-manager/runtime'
import { madeUpRules } from '../../message-rules/made-up-rules.test-support'
import { getThreadsService, resetThreadsServiceForTests } from '../../threads/service'
import { registerProjectsHandlers } from './projects'
import { registerThreadsHandlers } from './threads'
import { goalsSwitched, threadsActivity, threadsProjects, threadsWatchSummary } from './threads-background'

const C = RPC_CHANNELS.threads
const GOAL: GoalInput = { title: 'Under 60 seconds', measure: { kind: 'command', command: 'cat seconds.txt' }, unit: 's', way: 'under', target: 60, every: 'day', at: '08:00', timeZone: 'UTC', weeklyUsd: 20 }

let dir: string
let workspaceId: string
let slug: string
let folder: string
let root: string
let isOn = true
let acted: GoalActed[]
const wakes: string[] = []

function harness() {
  const handlers = new Map<string, HandlerFn>()
  const noop = () => {}
  const server = { handle: (channel: string, handler: HandlerFn) => void handlers.set(channel, handler), push: noop, invokeClient: async () => undefined, hasClientCapability: () => false, findClientsWithCapability: () => [] } as unknown as RpcServer
  const listeners = new Set<(event: unknown) => void>()
  const deps = {
    sessionManager: {
      waitForSessionsLoaded: async () => {}, getSessions: () => [], deleteSession: async () => {}, setSessionProjectId: async () => {},
      createSession: async () => ({ id: 'coordinator' }), getSession: async () => ({ id: 'coordinator' }),
      sendMessage: async (sessionId: string, message: string) => {
        wakes.push(message)
        queueMicrotask(() => { for (const listener of [...listeners]) listener({ sessionId, workspaceId, reason: 'complete', finalText: 'I looked at it.' }) })
      },
      onSessionComplete: (listener: (event: unknown) => void) => { listeners.add(listener); return () => listeners.delete(listener) },
      onSessionActivity: () => noop,
    },
    oauthFlowStore: {},
    platform: { appRootPath: '/', resourcesPath: '/', isPackaged: false, appVersion: '0.0.0-test', isDebugMode: true, logger: { info: noop, warn: noop, error: noop, debug: noop }, imageProcessor: { getMetadata: async () => null, process: async () => Buffer.from('') } },
  } as unknown as HandlerDeps
  registerThreadsHandlers(server, deps)
  registerProjectsHandlers(server, deps)
  return <T,>(person: string, channel: string, ...args: unknown[]): Promise<T> => {
    const context = { clientId: person, workspaceId, webContentsId: 1, principal: { kind: 'person', sub: person, name: `${person[0]!.toUpperCase()}${person.slice(1)}` } } as unknown as RequestContext
    return Promise.resolve().then(() => handlers.get(channel)!(context, ...args)) as Promise<T>
  }
}
let call: ReturnType<typeof harness>

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'aut7-rpc-'))
  if (!loadStoredConfig()) saveConfig({ workspaces: [], activeWorkspaceId: null, activeSessionId: null } as never)
  const workspace = addWorkspace({ name: `AUT-7 ${Math.random().toString(36).slice(2, 8)}`, rootPath: join(dir, 'workspace') })
  workspaceId = workspace.id
  root = workspace.rootPath.replace(/^~(?=$|[\\/])/, homedir())
  folder = join(dir, 'shop')
  mkdirSync(folder)
  addTrustedFolder(folder)
  writeFileSync(join(folder, 'seconds.txt'), '90\n')
  for (const args of [['init', '-q', '-b', 'main'], ['add', '-A'], ['-c', 'user.name=Test', '-c', 'user.email=test@acme.test', 'commit', '-q', '-m', 'First']]) execFileSync('git', args, { cwd: folder })
  slug = createProject(root, { name: 'Faster tests', workingDirectory: folder }).slug
  isOn = true
  acted = []
  wakes.length = 0
  setSessionRuntimeHooks({ workstreamGoals: { isOn: () => isOn, may: () => 'yes', acted: change => void acted.push(change) } })
  call = harness()
})
afterEach(() => {
  getThreadsService().goals?.stop()
  resetThreadsServiceForTests()
  setSessionRuntimeHooks({ workstreamGoals: undefined })
  removeTrustedFolder(folder)
  rmSync(dir, { recursive: true, force: true })
})
const mine = () => threadsProjects().filter(one => one.workspaceId === workspaceId)
const view = () => call<GoalView | null>('victor', C.GET_GOAL, workspaceId, slug)
const until = async (isDone: () => Promise<boolean> | boolean, what: string) => {
  for (let i = 0; i < 600; i++) {
    if (await isDone()) return
    await Bun.sleep(10)
  }
  throw new Error(`timed out: ${what}`)
}

describe('the goal of a workstream over the channel', () => {
  test('nothing there yet, then set, measured, paused, resumed, changed and ended; each change in the name of who did it', async () => {
    expect(await view()).toMatchObject({ file: null, past: [], spentUsd: 0, place: { name: 'shop', base: 'main' } })
    const set = await call<GoalView>('mia', C.SET_GOAL, workspaceId, slug, GOAL, null)
    expect(set.file?.goal).toMatchObject({ title: 'Under 60 seconds', state: 'active', version: 1, runs: 1, setBy: { id: 'mia', name: 'Mia' } })
    await until(async () => !!(await view())?.file?.rounds[0]?.doneAt, 'the first round')
    const measured = (await view())!
    expect(measured.file!.values.map(({ value, measured: how }) => [value, how])).toEqual([[90, '`cat seconds.txt`']])
    expect(wakes.some(text => text.includes('Now: 90 s'))).toBe(true)
    expect(Date.parse(measured.nextAt!)).toBeGreaterThan(Date.now())
    let { version } = measured.file!.goal
    for (const [person, action, state] of [['eddie', 'pause', 'paused'], ['mia', 'resume', 'active']] as const) {
      const after = await call<GoalView>(person, C.ACT_ON_GOAL, workspaceId, slug, action, version)
      expect(after.file!.goal).toMatchObject({ state, version: ++version })
    }
    const changed = await call<GoalView>('adam', C.SET_GOAL, workspaceId, slug, { ...GOAL, target: 30 }, version)
    expect(changed.file!.goal).toMatchObject({ target: 30, setBy: { id: 'adam' } })
    const ended = await call<GoalView>('adam', C.ACT_ON_GOAL, workspaceId, slug, 'end', changed.file!.goal.version)
    expect(ended.file!.goal).toMatchObject({ state: 'over', over: { why: 'ended' } })
    expect(acted.map(({ change, by }) => [change, by])).toEqual([['set', 'mia'], ['paused', 'eddie'], ['resumed', 'mia'], ['changed', 'adam'], ['ended', 'adam']])
    expect(readProjectChat(root, slug).flatMap(entry => (entry.kind === 'event' && entry.goal ? [[entry.goal.what, entry.goal.by]] : []))).toEqual([['set', 'Mia'], ['paused', 'Eddie'], ['resumed', 'Mia'], ['changed', 'Adam'], ['ended', 'Adam']])
  })

  test('the rules for messages look at its words before anything keeps them, since the coordinator reads them (CTL-13)', async () => {
    const { rules, given } = madeUpRules()
    setMessageRules(() => rules)
    try {
      await expect(call('mia', C.SET_GOAL, workspaceId, slug, { ...GOAL, title: 'Faster than STONE' }, null)).rejects.toThrow('Stones')
      expect((await view())!.file).toBeNull()
      const guards = [{ name: 'each BIRD', measure: { kind: 'command', command: 'echo 4' }, way: 'not_below' }] as GoalInput['guards']
      const set = await call<GoalView>('mia', C.SET_GOAL, workspaceId, slug, { ...GOAL, title: 'Faster than a BIRD', guards }, null)
      expect(set.file!.goal).toMatchObject({ title: 'Faster than a [bird 1]', unit: 's', guards: [{ name: 'each [bird 1]' }] })
      expect(given.at(-1)).toMatchObject({ work: ['person:mia'], texts: ['Faster than a BIRD', 's', 'each BIRD'] })
    } finally {
      setMessageRules(null)
    }
  })

  test('the second of two people is told who was first, and nothing is written over', async () => {
    const results = await Promise.allSettled([call('mia', C.SET_GOAL, workspaceId, slug, GOAL, null), call('adam', C.SET_GOAL, workspaceId, slug, { ...GOAL, target: 10 }, null)])
    expect(results.map(({ status }) => status)).toEqual(['fulfilled', 'rejected'])
    expect(String((results[1] as PromiseRejectedResult).reason)).toContain('Mia changed this goal meanwhile')
    expect((await view())!.file!.goal.target).toBe(60)
    const { version } = (await view())!.file!.goal
    await call('eddie', C.ACT_ON_GOAL, workspaceId, slug, 'pause', version)
    await expect(call('mia', C.ACT_ON_GOAL, workspaceId, slug, 'end', version)).rejects.toThrow('meanwhile')
    await expect(call('mia', C.SET_GOAL, workspaceId, slug, GOAL, version)).rejects.toThrow('meanwhile')
  })

  test.each([
    ['nothing', undefined, 'its shape'], ['a text', 'goal', 'its shape'], ['no target', { ...GOAL, target: undefined }, 'target'], ['a target of the wrong type', { ...GOAL, target: '60' }, 'target'],
    ['a field that is not known', { ...GOAL, mayMerge: true }, 'mayMerge'], ['a measure that is not known', { ...GOAL, measure: { kind: 'model' } }, 'measure'], ['no command', { ...GOAL, measure: { kind: 'command', command: ' ' } }, 'measure.command'],
    ['too long', { ...GOAL, title: 'x'.repeat(201) }, 'title'], ['no such day', { ...GOAL, until: '2027-02-31' }, 'until'], ['no such zone', { ...GOAL, timeZone: 'Mars/Base' }, 'timeZone'], ['too much money', { ...GOAL, weeklyUsd: 10_001 }, 'weeklyUsd'],
  ])('refused by name: %s', async (_what, goal, field) => {
    for (const channel of [C.SET_GOAL, C.TRY_GOAL]) await expect(call('mia', channel, workspaceId, slug, goal, null)).rejects.toThrow(field)
    expect((await view())!.file).toBeNull()
  })

  test('an action that is not known, a version that is no number, and a project that is not there', async () => {
    await call('mia', C.SET_GOAL, workspaceId, slug, GOAL, null)
    await expect(call('mia', C.ACT_ON_GOAL, workspaceId, slug, 'merge', 1)).rejects.toThrow('Unknown action')
    await expect(call('mia', C.ACT_ON_GOAL, workspaceId, slug, 'end', '1')).rejects.toThrow('Unknown action')
    await expect(call('mia', C.GET_GOAL, workspaceId, 'no-such-project')).rejects.toThrow()
    await expect(call('mia', C.SET_GOAL, workspaceId, 'no-such-project', GOAL, null)).rejects.toThrow()
  })

  test('Try the measurement says the number and what it is made of, and keeps nothing', async () => {
    const tried = await call<GoalTried>('mia', C.TRY_GOAL, workspaceId, slug, { ...GOAL, runs: 3 })
    expect(tried).toMatchObject({ value: '90 s', all: ['90', '90', '90'], base: 'main', files: ['seconds.txt'] })
    await expect(call('mia', C.TRY_GOAL, workspaceId, slug, { ...GOAL, measure: { kind: 'command', command: 'echo ready' } })).rejects.toThrow('number')
    expect((await view())!.file).toBeNull()
    expect(acted).toEqual([])
  })

  test('while they are switched off there is no goal to see or to set, and what was set waits', async () => {
    await call('mia', C.SET_GOAL, workspaceId, slug, GOAL, null)
    await until(async () => !!(await view())?.file?.rounds[0]?.doneAt, 'the first round')
    isOn = false
    goalsSwitched()
    expect(await view()).toBeNull()
    await expect(call('mia', C.SET_GOAL, workspaceId, slug, GOAL, 1)).rejects.toThrow('no goals here')
    await expect(call('mia', C.ACT_ON_GOAL, workspaceId, slug, 'round_now', 1)).rejects.toThrow('no goals here')
    await expect(call('mia', C.TRY_GOAL, workspaceId, slug, GOAL)).rejects.toThrow('no goals here')
    expect(threadsWatchSummary(mine()).nextRetryAt).toBeNull()
    isOn = true
    goalsSwitched()
    expect((await view())!.file!.values).toHaveLength(1)
  })

  test('a host without goals (the desktop) says that there are none', async () => {
    resetThreadsServiceForTests()
    setSessionRuntimeHooks({ workstreamGoals: undefined })
    call = harness()
    expect(await view()).toBeNull()
    await expect(call('mia', C.SET_GOAL, workspaceId, slug, GOAL, null)).rejects.toThrow('no goals here')
  })
})

describe('a number of the company map (#2470)', () => {
  const MEASURE = { kind: 'map', number: 'on-time', title: 'On time', days: 7 } as const
  const FOUND = { numbers: [{ id: 'on-time', title: 'On time', unit: '%', noDays: null }], isMore: false }
  let stands: GoalStands[]
  let found: Awaited<ReturnType<GoalNumbersHost['find']>>
  const looked: Array<[string, string]> = []
  let hasMap: boolean
  beforeEach(() => {
    ;[stands, found, hasMap] = [[], FOUND, true]
    looked.length = 0
    resetThreadsServiceForTests()
    setSessionRuntimeHooks({ workstreamGoals: {
      isOn: () => isOn, may: () => 'yes',
      numbers: {
        isOn: () => hasMap, ask: async () => ({ value: 90, meaning: 'm1' }), stands: (goal) => { stands.push(goal) },
        find: async (personId, words) => { looked.push([personId, words]); return found },
      },
    } })
    call = harness()
  })
  const find = (words: unknown, person = 'mia') => call(person, C.FIND_GOAL_NUMBERS, workspaceId, slug, words)

  test('the list has those that the person may ask for, and says when there is nothing to ask', async () => {
    expect((await view())!.hasNumbers).toBe(true)
    expect(await find('  on time ')).toEqual(FOUND)
    await find('x'.repeat(900))
    await find({ no: 'text' }, 'eddie')
    expect(looked).toEqual([['mia', 'on time'], ['mia', 'x'.repeat(200)], ['eddie', '']])
    found = 'unreachable'
    await expect(find('')).rejects.toThrow('does not answer just now')
    hasMap = false
    await expect(find('')).rejects.toThrow('switched off')
    expect((await view())!.hasNumbers).toBeUndefined()
    await expect(call('mia', C.FIND_GOAL_NUMBERS, workspaceId, 'nowhere', '')).rejects.toThrow('Project not found')
  })

  test('its title is looked at as every word that the coordinator reads', async () => {
    const { rules } = madeUpRules()
    setMessageRules(() => rules)
    try {
      await expect(call('mia', C.SET_GOAL, workspaceId, slug, { ...GOAL, measure: { ...MEASURE, title: 'STONE' } }, null)).rejects.toThrow('Stones')
      const set = await call<GoalView>('mia', C.SET_GOAL, workspaceId, slug, { ...GOAL, measure: { ...MEASURE, title: 'Each BIRD' }, guards: [{ name: 'B', measure: { ...MEASURE, title: 'A BIRD' }, way: 'not_below' }] }, null)
      expect(set.file!.goal).toMatchObject({ measure: { ...MEASURE, title: 'Each [bird 1]' }, guards: [{ name: 'B', measure: { title: 'A [bird 1]' } }] })
    } finally {
      setMessageRules(null)
    }
  })

  test('the page of the number hears of another name of the workstream, and that it is deleted', async () => {
    await call('mia', C.SET_GOAL, workspaceId, slug, { ...GOAL, measure: MEASURE }, null)
    expect(stands.at(-1)).toMatchObject({ by: 'mia', now: { workstream: 'Faster tests', numbers: [{ id: 'on-time' }] } })
    await until(async () => !!(await view())?.file?.rounds[0]?.doneAt, 'the first round')
    await call('mia', RPC_CHANNELS.projects.UPDATE, workspaceId, slug, { name: 'Fewer returns' })
    expect(stands.at(-1)).toMatchObject({ now: { workstream: 'Fewer returns' } })
    await call('mia', RPC_CHANNELS.projects.DELETE, workspaceId, slug)
    expect(stands.at(-1)).toMatchObject({ now: null })
  })
})

describe('what the heartbeat hears', () => {
  test('a round that measures keeps the workspace awake, and the next round wakes it', async () => {
    writeFileSync(join(dir, 'go'), '')
    await call('mia', C.SET_GOAL, workspaceId, slug, { ...GOAL, measure: { kind: 'command', command: `while [ -e '${join(dir, 'go')}' ]; do sleep 0.02; done; cat seconds.txt` } }, null)
    await until(() => threadsActivity(mine()).coordinatorTurns === 1, 'a round under way')
    expect((await view())!.isMeasuring).toBe(true)
    rmSync(join(dir, 'go'))
    await until(async () => !!(await view())?.file?.rounds[0]?.doneAt, 'the round')
    await until(() => threadsActivity(mine()).coordinatorTurns === 0, 'nothing under way')
    const { nextAt, file } = (await view())!
    expect(threadsWatchSummary(mine()).nextRetryAt).toBe(Date.parse(nextAt!))
    // A goal that is paused wakes nobody
    await call('mia', C.ACT_ON_GOAL, workspaceId, slug, 'pause', file!.goal.version)
    expect(threadsWatchSummary(mine()).nextRetryAt).toBeNull()
  })
})
