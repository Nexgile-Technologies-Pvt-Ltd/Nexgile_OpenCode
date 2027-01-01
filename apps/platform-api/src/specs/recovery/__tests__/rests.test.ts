/** How long a run rests after tries that failed (work-store.ts): a fault that passes costs few tries, and nobody waits longer than that needs. */
import { describe, expect, test } from 'bun:test'
import { FAILED_WAIT_MS, restsUntil } from '../work-store.ts'

const at = (minute: number) => new Date(minute * 60_000)
const job = (state: 'done' | 'failed' | 'running', from: number, to: number | null, error: string | null = state === 'failed' ? 'no_documents' : null) => ({ state, error, startedAt: at(from), finishedAt: to === null ? null : at(to) })
/** The minutes after the last end. */
const rest = (failures: number, jobs: Array<ReturnType<typeof job>>, end: number) => (restsUntil(failures, jobs) - at(end).getTime()) / FAILED_WAIT_MS

describe('the rest after failed tries', () => {
  test('none without a failure, also when old ones stand in the list', () => {
    expect(restsUntil(0, [])).toBe(0)
    expect(restsUntil(0, [job('failed', 0, 1)])).toBe(0)
    expect(restsUntil(2, [])).toBe(0)
  })
  test('a minute after the first, longer after each that follows it', () => {
    expect(rest(1, [job('failed', 0, 5)], 5)).toBe(1)
    expect(rest(2, [job('failed', 0, 5), job('failed', 6, 9)], 9)).toBe(2)
    expect(rest(3, [job('failed', 0, 5), job('failed', 6, 9), job('failed', 9, 12)], 12)).toBe(3)
  })
  test('three that worked at the same time are one, in whatever order they ended', () => {
    const together = [job('failed', 0, 5), job('failed', 1, 3), job('failed', 2, 9)]
    for (const jobs of [together, together.toReversed()]) expect(rest(3, jobs, 9)).toBe(1)
    expect(rest(5, [...together, job('failed', 10, 12), job('failed', 10, 13)], 13)).toBe(2)
  })
  test('never more than the run counts, and nothing of before something worked', () => {
    expect(rest(1, [job('failed', 0, 5), job('failed', 6, 9)], 9)).toBe(1)
    expect(rest(1, [job('failed', 0, 1), job('failed', 2, 3), job('done', 3, 4), job('failed', 5, 6)], 6)).toBe(1)
    expect(restsUntil(1, [job('failed', 0, 1), job('done', 1, 2)])).toBe(0)
    // one ended at the moment when another worked: the run counts it, so it holds
    expect(rest(1, [job('done', 0, 5), job('failed', 0, 5)], 5)).toBe(1)
  })
  test('what a person stopped, and what still works, makes it no longer', () => {
    expect(rest(1, [job('failed', 0, 5), job('failed', 6, 9, 'canceled')], 5)).toBe(1)
    expect(rest(1, [job('failed', 0, 5), job('running', 4, null)], 5)).toBe(1)
  })
})
