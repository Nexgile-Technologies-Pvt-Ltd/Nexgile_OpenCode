/**
 * RUN-08 step 1: the activity tracker. Each busy reason, the 60 s `person_active` hold on a fake clock, `idleSince`
 * at the end of the hold, `activeClients` counting person clients only, and `onChange` on changes only.
 */
import { afterEach, describe, expect, it } from 'bun:test'
import type { Principal } from '@nexgile/server-core/transport'
import {
  ActivityTracker, BUSY_REASONS, FORGOTTEN_AFTER_MS, JOB_AT_MOST_MS, JOB_QUIET_MS, PERSON_ACTIVE_MS, WAITS_FOR_ANSWER_MS, type ActivitySources, type ActivityState,
} from '../activity.ts'

const person: Principal = { sub: 'usr_1', orgId: 'org_1', workspaceId: 'ws_1', role: 'editor', name: 'Ada', kind: 'person', tokenId: 'tok_1' }
const platform: Principal = { sub: 'platform:scheduler', orgId: 'org_1', workspaceId: 'ws_1', role: 'platform', name: 'scheduler', kind: 'platform', tokenId: 'tok_2', actingFor: { sub: 'usr_1' } }

let trackers: ActivityTracker[] = []
afterEach(() => {
  for (const t of trackers) t.stop()
  trackers = []
})

function tracker(sources: ActivitySources = {}, start = 1_000_000) {
  let now = start
  const changes: ActivityState[] = []
  const t = new ActivityTracker({ now: () => now, sources, onChange: s => changes.push(s) })
  trackers.push(t)
  return { t, changes, advance: (ms: number) => { now += ms }, at: () => now }
}

describe('RUN-08 activity tracker', () => {
  it('starts idle with idleSince set and no reason', () => {
    const { t, at } = tracker()
    expect(t.state()).toEqual({ busy: false, reasons: [], idleSince: at(), lastActivityAt: null, activeClients: 0, busySessions: 0 })
  })

  it('a session turn is busy while it runs (counted, never below zero)', () => {
    const { t, changes } = tracker()
    t.sessionStarted()
    t.sessionStarted()
    expect(t.state()).toMatchObject({ busy: true, reasons: ['session_processing'], idleSince: null, busySessions: 2 })
    t.sessionStopped()
    expect(t.state()).toMatchObject({ busy: true, busySessions: 1 })
    t.sessionStopped()
    t.sessionStopped()
    expect(t.state()).toMatchObject({ busy: false, reasons: [], busySessions: 0 })
    // One change to busy, one back to idle: the second start and the first stop changed no reason
    expect(changes.map(c => c.busy)).toEqual([true, false])
  })

  it('each source reason, in the fixed order, and a source that throws counts as not busy', () => {
    const on = { threads: 0, coordinator: 0, cloning: false, terminals: 0, devServers: 0, debugSessions: 0, spec: false, workflows: 0, build: false, waiting: 0 }
    const { t } = tracker({
      threadsWorking: () => on.threads,
      coordinatorTurns: () => on.coordinator,
      cloning: () => on.cloning,
      terminals: () => on.terminals,
      devServers: () => on.devServers,
      debugSessions: () => on.debugSessions,
      specTasksRunning: () => on.spec,
      workflowRuns: () => on.workflows,
      environmentBuild: () => on.build,
      threadsWaiting: () => on.waiting,
    })
    expect(t.state().busy).toBe(false)
    Object.assign(on, { threads: 1, coordinator: 1, cloning: true, terminals: 2, devServers: 1, debugSessions: 1, spec: true, workflows: 1, build: true, waiting: 1 })
    t.sessionStarted()
    t.touch('person_active')
    expect(t.state().reasons).toEqual([...BUSY_REASONS])
    t.sessionStopped()
    Object.assign(on, { threads: 0, coordinator: 0, cloning: false, terminals: 0, devServers: 0, debugSessions: 0, spec: false, workflows: 0, build: false, waiting: 0 })
    t.setSources({ threadsWorking: () => { throw new Error('threads.json unreadable') } })
    expect(t.state().reasons).toEqual(['person_active'])
  })

  for (const [reason, sources] of [
    ['thread_working', { threadsWorking: () => 1 }],
    ['coordinator_turn', { coordinatorTurns: () => 1 }],
    ['clone', { cloning: () => true }],
    ['terminal', { terminals: () => 1 }],
    ['dev_server', { devServers: () => 3 }],
    ['debug_session', { debugSessions: () => 2 }],
    ['spec_tasks', { specTasksRunning: () => true }],
    ['workflow_run', { workflowRuns: () => 1 }],
    ['environment_build', { environmentBuild: () => true }],
    ['session_processing', { backgroundAgents: () => 1 }],
    ['waits_for_answer', { threadsWaiting: () => 1 }],
  ] as const) {
    it(`${reason} alone makes it busy`, () => {
      const { t } = tracker(sources as ActivitySources)
      expect(t.state()).toMatchObject({ busy: true, reasons: [reason], idleSince: null })
    })
  }

  it('keepThreadsAwake(on) is thread_working until it is turned off', () => {
    const { t } = tracker()
    t.keepThreadsAwake(true)
    expect(t.state().reasons).toEqual(['thread_working'])
    t.keepThreadsAwake(false)
    expect(t.state().busy).toBe(false)
  })

  it('person_active holds for 60 s after the last request; idleSince is the end of the hold', () => {
    const { t, advance, at } = tracker()
    t.touch('person_active')
    const first = at()
    expect(t.state()).toMatchObject({ busy: true, reasons: ['person_active'], lastActivityAt: first })
    advance(30_000)
    t.touch('person_active')
    const last = at()
    advance(PERSON_ACTIVE_MS - 1)
    expect(t.check().busy).toBe(true)
    advance(5_000)
    const state = t.check()
    expect(state.busy).toBe(false)
    // It became idle when the hold of the last request ended, not when it was looked at
    expect(state.idleSince).toBe(last + PERSON_ACTIVE_MS)
    expect(state.lastActivityAt).toBe(last)
  })

  it('the hold ends by itself: a timer looks again just after it (onChange to idle with no other call)', async () => {
    const changes: ActivityState[] = []
    const t = new ActivityTracker({ personActiveMs: 100, onChange: s => changes.push(s) })
    trackers.push(t)
    t.touch('person_active')
    expect(changes.at(-1)?.busy).toBe(true)
    await Bun.sleep(300)
    expect(changes.at(-1)?.busy).toBe(false)
  })

  it('a request after a hold that ended before its timer looked is a new change to busy (idle seen first)', () => {
    const { t, changes, advance, at } = tracker()
    t.touch('person_active')
    advance(PERSON_ACTIVE_MS + 10)
    // A heartbeat reads the state between the end of the hold and its timer: idle
    expect(t.state().busy).toBe(false)
    const idleAt = at()
    t.touch('person_active')
    expect(changes.map(c => c.busy)).toEqual([true, false, true])
    expect(changes[1]!.idleSince).toBe(idleAt - 10)
    expect(t.state()).toMatchObject({ busy: true, reasons: ['person_active'], idleSince: null })
  })

  it('idleSince is the moment the last other reason ended', () => {
    const { t, advance, at } = tracker()
    t.sessionStarted()
    advance(10_000)
    t.sessionStopped()
    expect(t.state()).toMatchObject({ busy: false, idleSince: at(), lastActivityAt: at() - 10_000 })
  })

  it('activeClients counts open person connections only, until they disconnect; each change is reported', () => {
    const { t, changes } = tracker()
    t.clientConnected('c1', person)
    t.clientConnected('c2', platform)
    t.clientConnected('c3', undefined)
    t.clientConnected('c4', person)
    expect(t.state().activeClients).toBe(2)
    // A connection alone is not busy: an open tab keeps the workspace up through PLT-07's open-connection rule
    expect(t.state().busy).toBe(false)
    t.clientDisconnected('c2')
    t.clientDisconnected('c1')
    t.clientDisconnected('c1')
    expect(t.state().activeClients).toBe(1)
    t.clientDisconnected('c4')
    expect(t.state().activeClients).toBe(0)
    // Connect c1, c4, disconnect c1, c4: four changes of the person count
    expect(changes.map(c => c.activeClients)).toEqual([1, 2, 1, 0])
  })

  it('polls the sources: a thread that starts working is seen without any event', async () => {
    let working = 0
    const changes: ActivityState[] = []
    const t = new ActivityTracker({ pollMs: 20, sources: { threadsWorking: () => working }, onChange: s => changes.push(s) })
    trackers.push(t)
    t.start()
    working = 1
    await Bun.sleep(120)
    expect(changes.at(-1)).toMatchObject({ busy: true, reasons: ['thread_working'] })
    working = 0
    await Bun.sleep(120)
    expect(changes.at(-1)).toMatchObject({ busy: false })
    t.stop()
  })

  it('says which changes are work that begins or ends: a terminal or a person who reads is none, and a second work beside the first neither', () => {
    const on = { terminals: 0, threads: 0 }
    const told: Array<[string[], boolean]> = []
    const t = new ActivityTracker({ now: () => 0, sources: { terminals: () => on.terminals, threadsWorking: () => on.threads }, onChange: (s, isWorkTurned) => told.push([s.reasons, isWorkTurned]) })
    trackers.push(t)
    const turn = (change: Partial<typeof on>) => { Object.assign(on, change); t.check() }
    turn({ terminals: 1 })
    t.sessionStarted()
    turn({ threads: 1 })
    t.sessionStopped()
    turn({ threads: 0 })
    turn({ terminals: 0 })
    expect(told).toEqual([
      [['terminal'], false],
      [['session_processing', 'terminal'], true],
      [['session_processing', 'thread_working', 'terminal'], false],
      [['thread_working', 'terminal'], false],
      [['terminal'], true],
      [[], false],
    ])
  })
})

describe('what only stands there for a person', () => {
  const MINUTE = 60_000

  it('a test server or a paused program that nobody uses counts for two hours after it came, and after the last request of a person', () => {
    const on = { servers: 0, debug: 0 }
    const { t, advance } = tracker({ devServers: () => on.servers, debugSessions: () => on.debug })
    advance(30 * 60 * MINUTE)
    on.servers = 1
    expect(t.state().reasons).toEqual(['dev_server'])
    advance(FORGOTTEN_AFTER_MS - 1)
    expect(t.state().reasons).toEqual(['dev_server'])
    advance(1)
    expect(t.state().busy).toBe(false)

    // somebody looks in: as long again
    t.touch('person_active')
    advance(FORGOTTEN_AFTER_MS - 1)
    expect(t.state().reasons).toEqual(['dev_server'])
    advance(1)
    expect(t.state().busy).toBe(false)

    // so does one more of them; one fewer does not
    on.servers = 2
    expect(t.state().reasons).toEqual(['dev_server'])
    advance(FORGOTTEN_AFTER_MS)
    on.servers = 1
    expect(t.state().busy).toBe(false)
    on.debug = 1
    expect(t.state().reasons).toEqual(['debug_session'])
    advance(FORGOTTEN_AFTER_MS)
    expect(t.state().busy).toBe(false)
  })

  it('a task that works each hour does not keep a forgotten test server up', () => {
    let works = 0
    const { t, advance } = tracker({ devServers: () => 1, threadsWorking: () => works })
    for (let hour = 0; hour < 5; hour++) {
      works = 1
      expect(t.state().reasons).toContain('thread_working')
      advance(5 * MINUTE)
      works = 0
      expect(t.state().busy).toBe(hour < 2)
      advance(55 * MINUTE)
    }
  })

  it('a program that still writes or computes is a job: it counts for a day, in a shell too', () => {
    let signAt = 0
    const on = { servers: 1, shells: 0 }
    const { t, advance, at } = tracker({ devServers: () => on.servers, openShells: () => on.shells, jobSignAt: () => signAt })
    expect(t.state().reasons).toEqual(['dev_server'])
    advance(FORGOTTEN_AFTER_MS)
    expect(t.state().busy).toBe(false)
    signAt = at()
    advance(JOB_QUIET_MS - 1)
    expect(t.state().reasons).toEqual(['dev_server'])
    advance(1)
    expect(t.state().busy).toBe(false)
    advance(JOB_AT_MOST_MS - FORGOTTEN_AFTER_MS - JOB_QUIET_MS - 1)
    signAt = at()
    expect(t.state().reasons).toEqual(['dev_server'])
    advance(1)
    signAt = at()
    // a server that writes a line each minute is no job of somebody who has not been there for a day
    expect(t.state().busy).toBe(false)

    Object.assign(on, { servers: 0, shells: 1 })
    expect(t.state().reasons).toEqual(['terminal'])
    advance(JOB_QUIET_MS)
    // an open shell in which nothing goes on
    expect(t.state().busy).toBe(false)
  })

  it('a turn that only waits for somebody counts for eight hours, and is no work', () => {
    const on = { sessions: 1, threads: 0, working: 0 }
    const { t, advance } = tracker({ sessionsWaiting: () => on.sessions, threadsWaiting: () => on.threads, threadsWorking: () => on.working })
    t.sessionStarted()
    t.keepThreadsAwake(true)
    on.threads = 1
    expect(t.state().reasons).toEqual(['waits_for_answer'])
    advance(WAITS_FOR_ANSWER_MS - 1)
    expect(t.state().reasons).toEqual(['waits_for_answer'])
    advance(1)
    expect(t.state().busy).toBe(false)

    // beside it an agent works, and then it has its answer
    t.sessionStarted()
    expect(t.state().reasons).toEqual(['session_processing'])
    t.sessionStopped()
    expect(t.state().busy).toBe(false)
    Object.assign(on, { sessions: 0, threads: 0, working: 1 })
    expect(t.state().reasons).toEqual(['session_processing', 'thread_working'])
  })
})
