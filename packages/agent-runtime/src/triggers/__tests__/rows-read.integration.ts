/** A start costs the same in an area with a long history as in a new one (#1479). */
import { SQL } from 'bun'
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { addHistory, readsMoreThan } from '../../store/testing/history.ts'
import { StartsWorld, type TestArea } from './world.ts'

const HISTORY = 20_000
const CALLS = 30
/** Rows of one table, or entries of one index, for one start with a round of the keeper after it. */
const MOST = 40

let w: StartsWorld
let area: TestArea
let owner: SQL
beforeAll(async () => {
  w = await StartsWorld.open()
  area = await w.area()
  const release = await area.activate()
  owner = new SQL(w.t.ownerUrl, { max: 1 })
  await addHistory(owner, { area: area.id, release, runs: HISTORY })
}, 120_000)
afterAll(async () => {
  await owner?.close()
  await w?.drop()
})

test(`a start, and the round after it, look at no more than ${MOST} rows of a table after ${HISTORY.toLocaleString('en')} runs`, async () => {
  const reads = await readsMoreThan(MOST, { owner, store: w.t.store, connections: 10, calls: CALLS }, async () => {
    for (let at = 0; at < CALLS; at++) {
      await area.started({ order: `4711-${at}` })
      await area.pass(1000)
    }
  })
  expect(area.program.given).toHaveLength(CALLS)
  expect(reads).toEqual({})
}, 120_000)
