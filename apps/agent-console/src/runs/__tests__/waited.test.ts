import { describe, expect, test } from 'bun:test'
import { beganAfterWait } from '../waited.ts'

describe('when a run began that had to wait', () => {
  const created = '2026-12-31T20:32:11.430Z'
  const started = (at: string) => [{ event: { type: 'run.started' as const }, at }, { event: { type: 'step.started' as const }, at: '2026-12-31T21:10:27.100Z' }]

  test('one that a budget held back began later than somebody started it', () => {
    expect(beganAfterWait(created, started('2026-12-31T21:10:27.072Z'))).toBe('2026-12-31T21:10:27.072Z')
  })
  test('the way through the queue is no wait', () => {
    expect(beganAfterWait(created, started('2026-12-31T20:32:11.500Z'))).toBeNull()
    expect(beganAfterWait(created, started('2026-12-31T20:32:16.430Z'))).toBeNull()
  })
  test('nobody knows it before it has begun, or when its record is gone', () => {
    expect(beganAfterWait(created, [])).toBeNull()
    expect(beganAfterWait(created, [{ event: { type: 'step.started' }, at: '2026-12-31T21:10:27.100Z' }])).toBeNull()
  })
})
