/**
 * OPS-04's task durability ledger (turn-ledger.ts): turns are counted when they start, a turn the previous process left
 * open is cut, and a cut turn is lost when no later turn of its session ended within 24 hours.
 */
import { afterEach, describe, expect, it } from 'bun:test'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { MetricsRegistry } from '../metrics.ts'
import { LEDGER_MAX, LOST_AFTER_MS, TURN_LEDGER_FILE, TurnLedger } from '../turn-ledger.ts'

const dirs: string[] = []
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})

function setup(start = 1_000_000) {
  const configDir = mkdtempSync(join(tmpdir(), 'turn-ledger-'))
  dirs.push(configDir)
  const clock = { now: start }
  const logs: Array<[string, Record<string, unknown>]> = []
  const make = () => {
    const registry = new MetricsRegistry()
    const ledger = new TurnLedger({ configDir, registry, now: () => clock.now, log: (e, f) => logs.push([e, f]) })
    return { registry, ledger }
  }
  return { configDir, clock, logs, make }
}

describe('TurnLedger', () => {
  it('counts every start; an ended turn leaves nothing behind', () => {
    const { make } = setup()
    const { registry, ledger } = make()
    expect(ledger.start()).toBe(0)
    ledger.started('s1')
    ledger.started('s2')
    ledger.ended('s1')
    expect(registry.value('runner_turns_started_total')).toBe(2)
    expect(ledger.snapshot()).toEqual({ open: 1, cut: 0 })
  })

  it('a turn the previous process left open is cut at the next start, and lost 24 hours after it started', () => {
    const { make, clock, logs } = setup()
    const first = make()
    first.ledger.start()
    first.ledger.started('s1')
    // The process dies here (no ended). The next one starts an hour later.
    clock.now += 60 * 60_000
    const second = make()
    expect(second.ledger.start()).toBe(1)
    expect(second.ledger.snapshot()).toEqual({ open: 0, cut: 1 })
    expect(second.registry.value('runner_turns_lost_total')).toBeUndefined()
    expect(logs.map(([e]) => e)).toContain('turn_ledger.cut')
    // 23 hours after the turn started: not lost yet
    clock.now += 22 * 60 * 60_000
    expect(second.ledger.checkLost()).toBe(0)
    // 24 hours after it started: lost, counted once
    clock.now += 60 * 60_000
    expect(second.ledger.checkLost()).toBe(1)
    expect(second.ledger.checkLost()).toBe(0)
    expect(second.registry.value('runner_turns_lost_total')).toBe(1)
    expect(second.ledger.snapshot()).toEqual({ open: 0, cut: 0 })
  })

  it('a cut turn whose session later finishes a turn (a resume, the person\'s next message) is not lost', () => {
    const { make, clock } = setup()
    const first = make()
    first.ledger.start()
    first.ledger.started('s1')
    first.ledger.started('s2')
    clock.now += 5 * 60_000
    const second = make()
    expect(second.ledger.start()).toBe(2)
    // RUN-08 resumes s1's thread: a new turn starts and ends
    second.ledger.started('s1')
    second.ledger.ended('s1')
    clock.now += LOST_AFTER_MS
    expect(second.ledger.checkLost()).toBe(1)
    expect(second.registry.value('runner_turns_lost_total')).toBe(1)
  })

  it('a runner that stays stopped for days counts the loss at its next start', () => {
    const { make, clock } = setup()
    const first = make()
    first.ledger.start()
    first.ledger.started('s1')
    clock.now += 3 * LOST_AFTER_MS
    const second = make()
    second.ledger.start()
    expect(second.registry.value('runner_turns_lost_total')).toBe(1)
  })

  it('cut turns survive a second restart, and keep their first start', () => {
    const { make, clock } = setup()
    const a = make()
    a.ledger.start()
    a.ledger.started('s1')
    clock.now += 60_000
    make().ledger.start()
    clock.now += LOST_AFTER_MS - 2 * 60_000
    const c = make()
    c.ledger.start()
    expect(c.ledger.snapshot().cut).toBe(1)
    clock.now += 2 * 60_000
    expect(c.ledger.checkLost()).toBe(1)
  })

  it('holds session ids and times only, and an unreadable file counts nothing', () => {
    const { make, configDir } = setup()
    const { ledger } = make()
    ledger.start()
    ledger.started('session-abc')
    const text = readFileSync(join(configDir, TURN_LEDGER_FILE), 'utf8')
    expect(JSON.parse(text)).toEqual({ version: 1, open: { 'session-abc': 1_000_000 }, cut: {} })
    writeFileSync(join(configDir, TURN_LEDGER_FILE), '{not json')
    const next = make()
    expect(next.ledger.start()).toBe(0)
    expect(next.ledger.snapshot()).toEqual({ open: 0, cut: 0 })
  })

  it('keeps at most LEDGER_MAX turns; dropped cut turns count as lost', () => {
    const { make, configDir } = setup()
    const cut: Record<string, number> = {}
    for (let i = 0; i < LEDGER_MAX + 5; i++) cut[`s${i}`] = 1_000_000 + i
    writeFileSync(join(configDir, TURN_LEDGER_FILE), JSON.stringify({ version: 1, open: {}, cut }))
    const { ledger, registry } = make()
    ledger.start()
    ledger.started('new')
    expect(ledger.snapshot()).toEqual({ open: 1, cut: LEDGER_MAX })
    expect(registry.value('runner_turns_lost_total')).toBe(5)
  })

  it('a ledger it cannot write logs once and never throws', () => {
    const { configDir, logs } = setup()
    // A folder under a file can be made on no system (/proc/… can on Windows, as C:\proc\…)
    const file = join(configDir, 'a-file')
    writeFileSync(file, '')
    const ledger = new TurnLedger({ configDir: join(file, 'ledger'), registry: new MetricsRegistry(), log: (e, f) => logs.push([e, f]) })
    expect(() => ledger.start()).not.toThrow()
    expect(() => ledger.started('s1')).not.toThrow()
    expect(logs.filter(([e]) => e === 'turn_ledger.unwritable')).toHaveLength(1)
  })
})
