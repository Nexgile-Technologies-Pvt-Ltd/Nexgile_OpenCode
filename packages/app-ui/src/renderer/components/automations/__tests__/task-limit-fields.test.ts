/** AUT-5: what somebody types into "At most", and what the page says of a limit. */
import { describe, expect, test } from 'bun:test'
import { TASK_LIMIT_STANDARDS, type TaskLimits, type TaskLimitsView } from '@nexgile/shared/automations/task-limits'
import { nextEndOf } from '@/hooks/useTaskLimits'
import { amountOf, changedMeanwhile, fieldText, fullChip, momentOf, raisedOf, readDraft, readField, same, type LimitsDraft } from '../task-limit-fields'

const limits: TaskLimits = { runUsd: 2, perHour: 6, perDay: 20, monthUsd: 60, atOnce: 2, offAfter: 100, whenFull: 'skip' }
const draft = (numbers: LimitsDraft['numbers'], more: Partial<LimitsDraft> = {}): LimitsDraft => ({ base: limits, numbers, ...more })

describe('a field', () => {
  test('empty is no limit, 0 lets nothing start', () => {
    expect(readField('perHour', '  ')).toEqual({ value: null })
    expect(readField('perHour', '0')).toEqual({ value: 0 })
    expect(readField('runUsd', '0')).toEqual({ value: 0 })
  })
  test('money as people write it, to the cent; never a hundred times what was meant', () => {
    expect(['2', '2.5', '$2.50', '1,000', '0.129', '.5', '2,50', '0,5'].map(text => readField('monthUsd', text))).toEqual([2, 2.5, 2.5, 1000, 0.13, 0.5, 2.5, 0.5].map(value => ({ value })))
    expect(readField('monthUsd', '1.500')).toEqual({ problem: { key: 'dollars', typed: '1.500' } })
    for (const wrong of ['2,5,0', '-1', 'two', '1e3x', '2 €', 'NaN', 'Infinity']) expect(readField('monthUsd', wrong)).toEqual({ problem: { key: 'dollars' } })
  })
  test('runs are whole numbers', () => {
    expect(readField('perDay', ' 1,200 ')).toEqual({ value: 1200 })
    for (const wrong of ['2.5', '-3', '1e2', '0x10', '１２', '12,00', 'six']) expect(readField('perDay', wrong)).toEqual({ problem: { key: 'number' } })
  })
  test('no more than the workspace takes', () => {
    expect(readField('perHour', '10,001')).toEqual({ problem: { key: 'most', max: 10_000 } })
    expect(readField('perHour', '10000')).toEqual({ value: 10_000 })
    expect(readField('offAfter', '0')).toEqual({ problem: { key: 'least' } })
    expect(readField('offAfter', '1')).toEqual({ value: 1 })
  })
  test('a limit reads as it is typed', () => {
    expect([fieldText('runUsd', 2), fieldText('monthUsd', 60), fieldText('monthUsd', 60.5), fieldText('perHour', 6), fieldText('perDay', null)]).toEqual(['2.00', '60', '60.50', '6', ''])
    for (const name of ['runUsd', 'perHour', 'perDay', 'monthUsd', 'atOnce', 'offAfter'] as const) for (const kind of ['schedule', 'outside', 'event'] as const) {
      expect(readField(name, fieldText(name, TASK_LIMIT_STANDARDS[kind][name]))).toEqual({ value: TASK_LIMIT_STANDARDS[kind][name] })
    }
  })
})

describe('what was typed', () => {
  test('only the fields that were touched change; the others follow the workspace', () => {
    const now = { ...limits, perDay: 30 }
    expect(readDraft(now, draft({ perHour: '8' })).next).toEqual({ ...now, perHour: 8 })
    expect(readDraft(now, null)).toEqual({ next: now, problems: {}, isChanged: false })
  })
  test('what says the same is no change', () => {
    expect(readDraft(limits, draft({ runUsd: '2', perHour: '6 ' }, { whenFull: 'skip' })).isChanged).toBe(false)
    expect(readDraft(limits, draft({}, { whenFull: 'wait' }))).toMatchObject({ isChanged: true, next: { whenFull: 'wait' } })
  })
  test('one that means nothing is named, and nothing of it is taken', () => {
    expect(readDraft(limits, draft({ perHour: 'x', perDay: '3' }))).toMatchObject({ isChanged: true, problems: { perHour: { key: 'number' } }, next: { perHour: 6, perDay: 3 } })
  })
  test('what somebody else changed meanwhile is told only for the fields that were typed in', () => {
    const now: TaskLimits = { ...limits, perHour: 9, perDay: 5, whenFull: 'wait' }
    expect(changedMeanwhile(now, draft({ perHour: '8' }))).toEqual(['perHour'])
    expect(changedMeanwhile(now, draft({ runUsd: '1' }, { whenFull: 'skip' }))).toEqual(['whenFull'])
    expect(changedMeanwhile(limits, draft({ perHour: '8' }))).toEqual([])
  })
  test('the same limits, in whatever order', () => {
    expect(same(limits, { whenFull: 'skip', ...Object.fromEntries(Object.entries(limits).reverse()) } as TaskLimits)).toBe(true)
    expect(same(limits, { ...limits, offAfter: null })).toBe(false)
  })
})

describe('the limit that holds a task back', () => {
  const view = (full: TaskLimitsView['full'], more: Partial<TaskLimitsView> = {}) => ({
    full, skipped: { hour: 3, day: 7, month: 11 }, platformSkips: 5,
    use: { hour: { runs: 6, until: '2026-12-31T11:00:00Z' }, day: { runs: 9, until: '2026-12-31T23:00:00Z' }, month: { runs: 9, usd: 1, until: '2027-01-01T00:00:00Z' }, working: 1, waiting: 2 }, ...more,
  })
  const until = '2026-12-31T11:00:00Z'
  test('counts what was skipped in its own time', () => {
    expect(fullChip(view(null), 9)).toBeNull()
    expect(fullChip(view({ by: 'hour', until, waits: false }), null)).toEqual({ by: 'hour', count: 3, waits: false, until })
    expect(fullChip(view({ by: 'day', until, waits: false }), null)?.count).toBe(7)
    expect(fullChip(view({ by: 'month', until, waits: false }), null)?.count).toBe(11)
  })
  test('with what the platform skipped since the workspace heard of it last', () => {
    expect(fullChip(view({ by: 'hour', until, waits: false }), 9)?.count).toBe(7)
    expect(fullChip(view({ by: 'hour', until, waits: false }), 5)?.count).toBe(3)
    // an answer of the platform that is older than the one of the workspace
    expect(fullChip(view({ by: 'hour', until, waits: false }), 2)?.count).toBe(3)
  })
  test('those that wait are counted, here and at the platform', () => {
    expect(fullChip(view({ by: 'hour', until, waits: true }), 9, 4)).toEqual({ by: 'hour', count: 6, waits: true, until })
  })
  test('one that is 0 is called so', () => {
    for (const by of ['run', 'hour', 'day', 'month', 'at_once'] as const) expect(fullChip(view({ by, until: null, waits: false }), null)?.by).toBe('zero')
    expect(fullChip(view({ by: 'at_once', until: null, waits: true }), null)?.by).toBe('at_once')
    expect(fullChip(view({ by: 'unknown', until: null, waits: false }), null)?.by).toBe('unknown')
  })
  test('the page looks again at the next end', () => {
    expect(nextEndOf({ ...view(null), raised: null })).toBe(Date.parse(until))
    expect(nextEndOf({ ...view({ by: 'hour', until: '2026-12-31T10:30:00Z', waits: false }), raised: { until: '2026-12-31T10:20:00Z' } })).toBe(Date.parse('2026-12-31T10:20:00Z'))
  })
})

describe('raise for today', () => {
  test('only what is more than the limit', () => {
    expect(raisedOf(limits, { perHour: '12', perDay: '20', monthUsd: '50' })).toEqual({ perHour: 12 })
    expect(raisedOf(limits, { perHour: '', perDay: '40', monthUsd: '90.5555' })).toEqual({ perHour: null, perDay: 40, monthUsd: 90.56 })
    // three digits behind the point are two amounts: 90,555 or a little more than 90
    expect(raisedOf(limits, { perHour: '12', perDay: '40', monthUsd: '90.555' })).toEqual({ perHour: 12, perDay: 40 })
    expect(raisedOf(limits, { perHour: '6', perDay: '1', monthUsd: 'x' })).toBeNull()
  })
  test('nothing for what has no limit', () => {
    expect(raisedOf({ ...limits, perHour: null, perDay: null, monthUsd: null }, { perHour: '12', perDay: '', monthUsd: '5' })).toBeNull()
  })
})

describe('amounts and times', () => {
  test('beside the words "US dollars"', () => {
    expect([0, 21.4, 60, 1234.5, 0.0042].map(value => amountOf(value, 'en'))).toEqual(['0', '21.40', '60', '1,234.50', '0.0042'])
  })
  test('today by its time alone', () => {
    const now = new Date(2026, 11, 31, 10, 5).getTime()
    expect(momentOf(new Date(2026, 11, 31, 11, 0).toISOString(), 'en-GB', now)).toBe('11:00')
    expect(momentOf(new Date(2027, 0, 1, 0, 0).toISOString(), 'en-GB', now)).toMatch(/1 Jan.*00:00/)
  })
})
