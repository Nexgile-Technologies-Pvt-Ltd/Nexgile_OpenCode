/** A run costs the same in an area with a long history, and beside many that wait, as in a new one (#1479). */
import { SQL } from 'bun'
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { flow } from '../../interpreter/__tests__/made-up.ts'
import { addHistory, readsMoreThan } from '../../store/testing/history.ts'
import { MemoryGateway } from '../../testing/index.ts'
import { RunsWorld } from './world.ts'

const HISTORY = 20_000
const CALLS = 30
/**
 * Rows of one table, or entries of one index, for one run. The engine looks around fifty times a second here, which counts too. The most is
 * 200 on PostgreSQL 16 and 330 on 17 and 18, the same after 5,000 runs as after 80,000.
 */
const MOST = 400

let w: RunsWorld
let owner: SQL
beforeAll(async () => {
  w = await RunsWorld.open({ putAsideAfterMs: 100 })
  owner = new SQL(w.t.ownerUrl, { max: 1 })
}, 60_000)
afterAll(async () => {
  await owner?.close()
  await w?.drop()
})

const refund = flow(`- { id: why, title: Why, kind: ask, to: role:finance-lead, question: Why?, form: [{ id: why, label: Why, kind: text }], deadline: 1d }
- { id: pay, title: Pay, kind: action, action: book-refund, with: { invoiceId: inv-1, amount: "40.00" } }`)

test(`a run that asks a person, is put aside and books reads no more than ${MOST} rows of a table after ${HISTORY.toLocaleString('en')} runs`, async () => {
  w.outside.gateway = new MemoryGateway({ reads: {}, actions: { 'book-refund': { key: ['invoiceId'], run: async () => ({ refundId: 'G-1' }) } } })
  // the release is there after the first run
  const first = await w.start(refund)
  await w.question(first)
  await addHistory(owner, { area: 'finance', release: (await w.row(first)).releaseId, runs: HISTORY })
  const reads = await readsMoreThan(MOST, { owner, store: w.t.store, connections: 10, calls: CALLS }, async () => {
    const runs: string[] = []
    for (let at = 0; at < CALLS; at++) runs.push(await w.start(refund))
    for (const runId of runs) {
      const { questionId } = await w.question(runId)
      await Bun.sleep(100)
      expect(await w.questions.answer({ areaId: 'finance', questionId, person: 'lea', answer: { why: 'Broken.' } })).toMatchObject({ kind: 'taken' })
      expect(await w.over(runId)).toMatchObject({ result: 'done' })
    }
  })
  expect(reads).toEqual({})
}, 120_000)
