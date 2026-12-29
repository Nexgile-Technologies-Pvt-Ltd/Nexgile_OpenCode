import { expect, test } from 'bun:test'
import type { RunGroup, UsedInRuns } from '../../store/run-compare.ts'
import { compareTimes, type OneTime } from '../reasons.ts'

const AT = new Date('2026-12-28T12:00:00Z')
const workflow = (name: string, runs: number, seconds: number): RunGroup => ({ package: 'mail', name, runs, errors: 0, costUsd: '0', timed: runs, workedMs: runs * seconds * 1000, half: seconds * 1000, p95: seconds * 1000, firstAt: AT, lastAt: AT })
/** One call of a run. */
const tool = (name: string, runs: number, seconds: number): UsedInRuns => {
  const ms = seconds * 1000
  return { package: 'mail', kind: 'read', name, runs, times: runs, errors: 0, refused: 0, tookMs: runs * ms, costUsd: '0', low: ms, half: ms, high: ms }
}
const time = (workflows: RunGroup[], uses: UsedInRuns[]): OneTime => ({ days: 7, groups: { workflow: workflows, error: [], release: [], start: [], model: [], tool: [] } as unknown as OneTime['groups'], uses })

test('more runs of the slow workflow are the reason, and not the calls that come with them', () => {
  const { before, after, reasons } = compareTimes('time', time([workflow('note', 90, 1), workflow('scan', 10, 10)], [tool('read-note', 90, 1), tool('read-scan', 10, 10)]), time([workflow('note', 50, 1), workflow('scan', 50, 10)], [tool('read-note', 50, 1), tool('read-scan', 50, 10)]))
  expect([before, after]).toEqual([1900, 5500])
  expect(reasons.map((reason) => reason.why)).toEqual(['mix', 'how_often'])
  expect(reasons[0]).toMatchObject({ workflow: { package: 'mail', name: 'scan' }, before: 0.1, after: 0.5, part: 1 })
  // larger than the whole change, because the calls for notes became fewer
  expect(reasons[1]).toMatchObject({ use: { name: 'read-scan' }, part: expect.closeTo(10 / 9, 6) })
})

test('a workflow without a run before is as slow as it is now, and makes the whole change', () => {
  const { reasons } = compareTimes('time', time([workflow('note', 100, 1)], []), time([workflow('note', 50, 1), workflow('scan', 50, 10)], []))
  expect(reasons).toEqual([{ why: 'mix', workflow: { package: 'mail', name: 'scan' }, before: 0, after: 0.5, part: 1 }])
  const { reasons: back } = compareTimes('time', time([workflow('note', 50, 1), workflow('scan', 50, 10)], []), time([workflow('note', 100, 1)], []))
  expect(back).toMatchObject([{ why: 'mix', workflow: { name: 'scan' }, before: 0.5, after: 0, part: 1 }])
})
