/** The last item of a long list costs as much as the first one: no step looks through those that were there before it. */
import { SQL } from 'bun'
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { flow } from '../../interpreter/__tests__/made-up.ts'
import { readsMoreThan } from '../../store/testing/history.ts'
import { MemoryGateway } from '../../testing/index.ts'
import { RunsWorld } from './world.ts'

const ITEMS = 1_000
/** Rows of one table of the Runtime, or entries of one index, for one item: its step begins and ends. It was 500 when each step looked through the others. */
const MOST = 50

let w: RunsWorld
let owner: SQL
beforeAll(async () => {
  w = await RunsWorld.open()
  owner = new SQL(w.t.ownerUrl, { max: 1 })
}, 60_000)
afterAll(async () => {
  await owner?.close()
  await w?.drop()
})

const look = flow(`- { id: all, title: All, kind: each, items: "\${input.list}", at_once: 10, max: ${ITEMS}, steps: [{ id: look, title: Look, kind: read, read: get-invoice, with: { invoiceId: "\${item}" } }] }`)
const over = async (items: number) => {
  const runId = await w.start(look, { list: Array.from({ length: items }, (_, at) => `R-${at}`) })
  while ((await w.engine.result(runId)) === null) await Bun.sleep(50)
  expect(await w.over(runId)).toMatchObject({ result: 'done' })
}

test(`each of ${ITEMS.toLocaleString('en')} items reads no more than ${MOST} rows of a table`, async () => {
  w.outside.gateway = new MemoryGateway({ reads: { 'get-invoice': { run: ({ invoiceId }) => ({ invoiceId: invoiceId!, amount: '40.00', status: 'paid' }) } } })
  await over(100)
  // PostgreSQL does this by itself after a minute; before, it chooses an index without knowing how many rows there are
  await owner`analyze`
  const reads = await readsMoreThan(MOST, { owner, store: w.t.store, connections: 10, calls: ITEMS }, () => over(ITEMS))
  // the engine's own tables are nearly empty here, and PostgreSQL reads a small table as a whole: that says nothing about a large one
  expect(Object.entries(reads).filter(([name]) => name.startsWith('public.'))).toEqual([])
}, 120_000)
