import { expect, test } from 'bun:test'
import { settled, untoldUsd } from '../reading.ts'
import type { EndedJob, ReadingRow } from '../reading-store.ts'

const at = new Date(Date.UTC(2027, 0, 1, 1))
const reading = (over: Partial<ReadingRow> = {}): ReadingRow =>
  ({ id: 'r1', position: 1, kind: 'compare', repositoryId: null, commitSha: null, part: {}, state: 'running', agentJobId: 'j1', maxCostUsd: 0.88, costUsd: 0, tries: 0, error: null, startedAt: at, endedAt: null, model: null, ...over }) as ReadingRow
const job = (over: Partial<EndedJob> = {}): EndedJob => ({ id: 'j1', status: 'failed', error: 'runner_unavailable', detail: null, costUsd: null, began: true, endedAt: at, ...over })

test('what counts for a piece whose cost nobody can say: three times the dearest of its run, five cents at least, its limit at most', () => {
  expect(untoldUsd(0.88, [0.01, 0.03, 0.02])).toBe(0.09)
  expect(untoldUsd(0.88, [0.002])).toBe(0.05)
  expect(untoldUsd(0.88, [0.5])).toBe(0.88)
  expect(untoldUsd(0.04, [0.002])).toBe(0.04)
  // nothing is finished, or the prices of its model are not known: its limit counts
  expect(untoldUsd(0.88, [])).toBe(0.88)
  expect(untoldUsd(0.88, [0, 0])).toBe(0.88)
})

test('a machine that is lost takes no more than that of the budget; a cost that was said counts as it is', () => {
  const finished = [0.03]
  expect(settled(reading(), job(), at, finished).reading).toMatchObject({ state: 'waiting', costUsd: 0.09, maxCostUsd: null })
  // the job is not there any more
  expect(settled(reading(), null, at, finished).reading).toMatchObject({ state: 'waiting', costUsd: 0.09, error: 'lost' })
  // the cost of its earlier try stays
  expect(settled(reading({ costUsd: 0.02 }), job(), at, finished).reading.costUsd).toBe(0.11)
  expect(settled(reading(), job({ costUsd: 0.4 }), at, finished).reading.costUsd).toBe(0.4)
  // it never began, or somebody ended it: it cost nothing that it did not say
  expect(settled(reading(), job({ began: false }), at, finished).reading.costUsd).toBe(0)
  expect(settled(reading(), job({ status: 'canceled', error: null }), at, finished).reading.costUsd).toBe(0)
})
