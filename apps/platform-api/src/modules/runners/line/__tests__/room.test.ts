import { describe, expect, test } from 'bun:test'
import { restVerdict, SILENT_MS } from '../room.ts'

const NOW = Date.parse('2026-12-30T12:00:00Z')
const ago = (seconds: number) => new Date(NOW - seconds * 1000)
type Input = { active?: number | null; running?: number; began?: number; ended?: number | null; open?: number; heartbeat?: number | null; reasons?: string[]; connections?: number; busy?: boolean | null; wake?: number }
const verdict = (i: Input) =>
  restVerdict(
    { lastActiveAt: i.active === null ? null : ago(i.active ?? 20), stateChangedAt: ago(i.running ?? 3600), nextWakeAt: i.wake === undefined ? null : ago(-i.wake) },
    { workspaceId: 'w', begunAt: i.ended == null ? null : ago(i.began ?? i.ended + 60), endedAt: i.ended == null ? null : ago(i.ended), openRows: i.open ?? 0, heartbeatAt: i.heartbeat === null ? null : ago(i.heartbeat ?? 1), reasons: i.reasons ?? [] },
    { openConnections: i.connections ?? 0, busy: i.busy === undefined ? false : i.busy },
    NOW,
  )

describe("whether an agent's workspace only waits for its sleep", () => {
  test('its work ended, and the runner said after it that nothing goes on: at once', () => {
    expect(verdict({ ended: 5, heartbeat: 4, active: 20 })).toBe('rests')
  })
  test('the runner said it a moment before the end was written down: the same', () => {
    expect(verdict({ ended: 5, heartbeat: 6, active: 20 })).toBe('rests')
    // That word is from before the work began: a short piece of work.
    expect(verdict({ began: 6, ended: 5, heartbeat: 7, active: 6 })).toBe('works')
  })
  test('the runner said nothing since the work ended: not before it was quiet for a while', () => {
    expect(verdict({ ended: 5, heartbeat: 12, active: 20 })).toBe('works')
    expect(verdict({ ended: 50, heartbeat: 60, active: 60 })).toBe('rests')
  })
  test('something else used it after its work', () => {
    expect(verdict({ ended: 30, heartbeat: 1, active: 10 })).toBe('works')
    expect(verdict({ ended: 60, heartbeat: 1, active: 46 })).toBe('rests')
  })
  test('work that is open in it, a person, a terminal, a wake that is due: never', () => {
    expect(verdict({ open: 1, ended: 5, heartbeat: 4 })).toBe('works')
    expect(verdict({ open: 1, active: 100 })).toBe('works')
    expect(verdict({ connections: 1, ended: 500, active: 500 })).toBe('works')
    expect(verdict({ busy: true, reasons: ['terminal'], ended: 5, heartbeat: 1 })).toBe('works')
    expect(verdict({ ended: 5, heartbeat: 4, wake: 60 })).toBe('works')
  })
  test('work that never said that it ended holds it no longer than it did before', () => {
    expect(verdict({ open: 1, active: 121 })).toBe('rests')
  })
  test('one that hangs is given up after ten minutes, a clone is not', () => {
    const long = SILENT_MS / 1000
    expect(verdict({ busy: null, heartbeat: long - 5, active: long + 60, ended: long + 60 })).toBe('works')
    expect(verdict({ busy: null, heartbeat: long, active: long + 60, ended: long + 60 })).toBe('hangs')
    expect(verdict({ busy: null, heartbeat: null, active: null, running: 60 })).toBe('works')
    expect(verdict({ busy: true, reasons: ['session_processing'], active: 1, ended: long })).toBe('hangs')
    expect(verdict({ busy: true, reasons: ['session_processing'], active: 1, ended: long, open: 1 })).toBe('works')
    expect(verdict({ busy: true, reasons: ['clone'], active: 1, ended: null, running: long * 3 })).toBe('works')
    expect(verdict({ busy: true, reasons: ['terminal'], active: 1, ended: long * 3 })).toBe('works')
  })
  test('one that has just started for work that was taken back', () => {
    expect(verdict({ active: 3, running: 2, ended: null })).toBe('works')
    expect(verdict({ active: 60, running: 50, ended: null })).toBe('rests')
  })
})
