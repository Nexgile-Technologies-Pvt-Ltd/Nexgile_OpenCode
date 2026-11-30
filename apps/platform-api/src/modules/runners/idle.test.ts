/**
 * The idle rule (PLT-07 step 8) and the activity source registry. The idle check against PostgreSQL (stops, audit,
 * `last_active_at`, races) is in test/runner-housekeeping.integration.ts.
 */
import { describe, expect, test } from 'bun:test'
import { IDLE_CHECK_SECONDS, idleVerdict, registerWorkspaceActivitySource, workspaceActivitySource, type IdleInputs } from './idle.ts'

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

  test('the check runs every minute', () => {
    expect(IDLE_CHECK_SECONDS).toBe(60)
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
