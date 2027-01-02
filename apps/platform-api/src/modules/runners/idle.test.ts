/**
 * The idle rule (PLT-07 step 8) and the activity source registry. The idle check against PostgreSQL (stops, audit,
 * `last_active_at`, races) is in test/runner-housekeeping.integration.ts.
 */
import { describe, expect, test } from 'bun:test'
import { AGENT_NETWORK_REST_MINUTES, ALONE_STOP_MINUTES, IDLE_CHECK_SECONDS, IDLE_WAKE_GUARD_SECONDS, WAKES_BY_ITSELF, idleMinutes, idleVerdict, registerWorkspaceActivitySource, workspaceActivitySource, type IdleInputs } from './idle.ts'

const T0 = new Date('2026-11-29T10:00:00.000Z')
const minutes = (n: number) => new Date(T0.getTime() + n * 60_000)
const base: IdleInputs = { openConnections: 0, busy: false, lastActiveAt: null, runningSince: T0, idleStopMinutes: 5, now: minutes(5) }

describe('idleVerdict', () => {
  test('no connection, not busy and the idle time passed since it became running: idle', () => {
    expect(idleVerdict(base)).toBe('idle')
    expect(idleVerdict({ ...base, now: minutes(4.99) })).toBe('wait')
    expect(idleVerdict({ ...base, idleStopMinutes: 30, now: minutes(29) })).toBe('wait')
    expect(idleVerdict({ ...base, idleStopMinutes: 30, now: minutes(30) })).toBe('idle')
  })

  test('the idle time counts from the later of the last activity and the start', () => {
    // Active an hour before this start (before the last stop): the start counts.
    expect(idleVerdict({ ...base, lastActiveAt: minutes(-60), now: minutes(1) })).toBe('wait')
    // Active two minutes after the start: five minutes from then.
    expect(idleVerdict({ ...base, lastActiveAt: minutes(2), now: minutes(6) })).toBe('wait')
    expect(idleVerdict({ ...base, lastActiveAt: minutes(2), now: minutes(7) })).toBe('idle')
  })

  test('an open connection or busy: true is activity, whatever the time; null (unknown) keeps it running', () => {
    expect(idleVerdict({ ...base, openConnections: 1, now: minutes(600) })).toBe('active')
    expect(idleVerdict({ ...base, busy: true, now: minutes(600) })).toBe('active')
    expect(idleVerdict({ ...base, openConnections: 2, busy: null })).toBe('active')
    expect(idleVerdict({ ...base, busy: null, now: minutes(600) })).toBe('unknown')
  })

  test('a scheduled wake that is due holds the stop: the workspace would be started again at once, and its task could come first', () => {
    const idle = { ...base, now: minutes(30) }
    expect(idleVerdict({ ...idle, nextWakeAt: null })).toBe('idle')
    // The wake of a task one minute after it (the runner asks to be woken 60 s before): in 30 s, now, and 20 s ago
    // (the runner's next heartbeat, which says it is busy for the task, has not come yet)
    for (const seconds of [30, 0, -20]) expect(idleVerdict({ ...idle, nextWakeAt: new Date(idle.now.getTime() + seconds * 1000) })).toBe('wait')
    expect(idleVerdict({ ...idle, nextWakeAt: new Date(idle.now.getTime() + IDLE_WAKE_GUARD_SECONDS * 1000) })).toBe('wait')
    // A wake that is further away stops nothing: the workspace sleeps until then
    expect(idleVerdict({ ...idle, nextWakeAt: new Date(idle.now.getTime() + IDLE_WAKE_GUARD_SECONDS * 1000 + 1) })).toBe('idle')
    expect(idleVerdict({ ...idle, nextWakeAt: minutes(24 * 60) })).toBe('idle')
    // Somebody connected, or a busy runner, is activity as before
    expect(idleVerdict({ ...idle, openConnections: 1, nextWakeAt: idle.now })).toBe('active')
  })

  test('the check runs every minute, and a wake holds the stop for two checks', () => {
    expect(IDLE_CHECK_SECONDS).toBe(60)
    expect(IDLE_WAKE_GUARD_SECONDS).toBe(120)
  })
})

describe('idleMinutes', () => {
  const ws = { idleStopMinutes: 30, desiredReason: 'connect', oldNetwork: false }

  test('the time that the workspace is set to, and five minutes for one that woke up by itself', () => {
    for (const desiredReason of ['connect', 'api_start', 'created', 'platform_call', null]) expect(idleMinutes({ ...ws, desiredReason })).toBe(30)
    for (const desiredReason of WAKES_BY_ITSELF) expect(idleMinutes({ ...ws, desiredReason })).toBe(ALONE_STOP_MINUTES)
  })

  test('never longer than it is set to; an old list of hosts goes first', () => {
    expect(idleMinutes({ ...ws, idleStopMinutes: 3, desiredReason: 'scheduled' })).toBe(3)
    expect(idleMinutes({ ...ws, desiredReason: 'scheduled', oldNetwork: true })).toBe(AGENT_NETWORK_REST_MINUTES)
  })
})

describe('the activity source', () => {
  test('defaults: no connections (no gateway yet) and busy unknown, so nothing is idle-stopped', async () => {
    const s = workspaceActivitySource()
    expect(await s.openConnections('w', 'o')).toBe(0)
    expect(await s.runnerBusy('w', 'o')).toBeNull()
  })

  test('PLT-08 and PLT-15 register a half each; a later registration replaces; the remover takes back only its own', async () => {
    const removeGateway = registerWorkspaceActivitySource({ openConnections: async (id) => (id === 'busy' ? 3 : 0) })
    const removeHeartbeat = registerWorkspaceActivitySource({ runnerBusy: async () => false })
    try {
      const s = workspaceActivitySource()
      expect(await s.openConnections('busy', 'o')).toBe(3)
      expect(await s.runnerBusy('x', 'o')).toBe(false)
      const removeLater = registerWorkspaceActivitySource({ runnerBusy: async () => true })
      expect(await workspaceActivitySource().runnerBusy('x', 'o')).toBe(true)
      removeHeartbeat() // no longer the registered one: changes nothing
      expect(await workspaceActivitySource().runnerBusy('x', 'o')).toBe(true)
      removeLater()
      expect(await workspaceActivitySource().runnerBusy('x', 'o')).toBeNull()
      expect(await workspaceActivitySource().openConnections('busy', 'o')).toBe(3)
    } finally {
      removeGateway()
      removeHeartbeat()
    }
    expect(await workspaceActivitySource().openConnections('busy', 'o')).toBe(0)
  })
})
