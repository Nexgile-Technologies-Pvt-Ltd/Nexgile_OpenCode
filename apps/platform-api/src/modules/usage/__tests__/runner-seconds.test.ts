/** Runner time per UTC hour (PLT-11 step 4): splitting, the heartbeat rule, edges. */
import { describe, expect, test } from 'bun:test'
import { closedHours, countedEnd, hourStartOf, runnerSecondsKey, secondsBetween, secondsInHour, type InstanceTimes } from '../runner-seconds.ts'

const t = (s: string) => new Date(`2026-11-30T${s}Z`)
const run = (o: Partial<InstanceTimes>): InstanceTimes => ({ startedAt: null, stoppedAt: null, lastHeartbeatAt: null, ...o })

describe('secondsInHour', () => {
  test('10:20 to 12:10 UTC gives 2400, 3600 and 600', () => {
    const i = run({ startedAt: t('10:20:00'), stoppedAt: t('12:10:00'), lastHeartbeatAt: t('12:09:30') })
    const now = t('13:05:00')
    expect([t('10:00:00'), t('11:00:00'), t('12:00:00'), t('13:00:00')].map((h) => secondsInHour(i, h, now))).toEqual([2400, 3600, 600, 0])
  })

  test('heartbeats stop at 10:30 with no stopped_at: counted until 10:31, also seen much later', () => {
    const i = run({ startedAt: t('10:00:00'), lastHeartbeatAt: t('10:30:00') })
    const now = t('11:05:00')
    expect(countedEnd(i, now)).toEqual(t('10:31:00'))
    expect(secondsInHour(i, t('10:00:00'), now)).toBe(1860)
    expect(secondsInHour(i, t('11:00:00'), now)).toBe(0)
  })

  test('the heartbeat rule at its boundary: 3 minutes old still runs, 3 minutes and 1 ms old has stopped', () => {
    const i = run({ startedAt: t('10:00:00'), lastHeartbeatAt: t('10:30:00') })
    expect(countedEnd(i, t('10:33:00'))).toEqual(t('10:33:00'))
    expect(countedEnd(i, new Date(t('10:33:00').getTime() + 1))).toEqual(t('10:31:00'))
    // no heartbeat at all: the start counts as the last sign
    expect(countedEnd(run({ startedAt: t('10:00:00') }), t('10:10:00'))).toEqual(t('10:01:00'))
  })

  test('edges: inside one hour; exact hour bounds; never started; clock skew; still running now', () => {
    expect(secondsInHour(run({ startedAt: t('10:20:00'), stoppedAt: t('10:25:00') }), t('10:00:00'), t('12:00:00'))).toBe(300)
    const whole = run({ startedAt: t('10:00:00'), stoppedAt: t('11:00:00') })
    expect([secondsInHour(whole, t('10:00:00'), t('12:00:00')), secondsInHour(whole, t('11:00:00'), t('12:00:00'))]).toEqual([3600, 0])
    expect(secondsInHour(run({}), t('10:00:00'), t('12:00:00'))).toBe(0)
    expect(secondsInHour(run({ startedAt: t('10:30:00'), stoppedAt: t('10:20:00') }), t('10:00:00'), t('12:00:00'))).toBe(0)
    const live = run({ startedAt: t('10:20:00'), lastHeartbeatAt: t('10:49:30') })
    expect(secondsBetween(live, t('10:00:00'), t('11:00:00'), t('10:50:00'))).toBe(1800)
  })

  test('a time zone or a DST change never moves UTC hours: every hour of a DST day is 3600 seconds', () => {
    // 2026-03-29 is the DST change in Europe; UTC has 24 hours of 3600 s that day
    const i = run({ startedAt: new Date('2026-03-29T00:00:00Z'), stoppedAt: new Date('2026-03-30T00:00:00Z') })
    const total = Array.from({ length: 24 }, (_, h) => secondsInHour(i, new Date(Date.UTC(2026, 2, 29, h)), new Date('2026-03-31T00:00:00Z'))).reduce((a, b) => a + b, 0)
    expect(total).toBe(86_400)
  })
})

describe('helpers', () => {
  test('the last 6 closed hours, oldest first; the hour of a moment; the idempotency key', () => {
    expect(closedHours(t('13:05:00')).map((d) => d.toISOString())).toEqual(['07', '08', '09', '10', '11', '12'].map((h) => `2026-11-30T${h}:00:00.000Z`))
    expect(closedHours(t('13:00:00'), 1)).toEqual([t('12:00:00')])
    expect(hourStartOf(t('10:59:59.999'))).toEqual(t('10:00:00'))
    expect(runnerSecondsKey('i-1', t('10:00:00'))).toBe('runner:i-1:2026-11-30T10:00:00.000Z')
  })
})
