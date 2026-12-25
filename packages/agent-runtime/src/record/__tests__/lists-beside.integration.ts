/** The hourly signing beside the work of the program: after an hour with 100,000 runs it goes on for minutes (#1479). */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import type { Store } from '../../store/index.ts'
import { RecordLists, verifyArea } from '../index.ts'
import { createRecordSigner, createRecordVerifier } from '../signing.ts'
import { type RecordWorld, recordWorld, step } from './db.ts'

const RUNS = 400

let w: RecordWorld
beforeAll(async () => {
  w = await recordWorld()
})
afterAll(() => w?.drop())

const signer = createRecordSigner(new Uint8Array(32).fill(3))
const addRuns = async () => {
  for (let i = 0; i < RUNS; i += 20) await Promise.all(Array.from({ length: 20 }, async () => w.record.append(step(await w.newRun(), 'one'))))
}
/** The lists on a store that says how long it was at work, one call after the other. */
function watched(onCall: () => void = () => {}): { lists: RecordLists; busyMs: () => number } {
  let busy = 0
  const store = new Proxy(w.t.store, {
    get(of, name) {
      const value = Reflect.get(of, name, of)
      if (typeof value !== 'function') return value
      if (name !== 'inArea') return value.bind(of)
      return async (...args: Parameters<Store['inArea']>) => {
        const from = performance.now()
        onCall()
        try {
          return await of.inArea(...args)
        } finally {
          busy += performance.now() - from
        }
      }
    },
  })
  return { lists: new RecordLists({ store, clock: w.clock, signer }), busyMs: () => busy }
}

test('to sign many runs leaves most of the time to the runs that are at work', async () => {
  await addRuns()
  const { lists, busyMs } = watched()
  const from = performance.now()
  expect(await lists.sign('finance')).toEqual({ lists: [1], problems: [] })
  const share = busyMs() / (performance.now() - from)
  // a quarter, and a little more for the list itself
  expect(share).toBeLessThan(0.6)
}, 60_000)

test('when the program ends, what was looked at is signed, and the next program signs the rest', async () => {
  await addRuns()
  const ending = new AbortController()
  let calls = 0
  const { lists } = watched(() => void (++calls === 100 && ending.abort()))
  expect(await lists.sign('finance', ending.signal)).toEqual({ lists: [2], problems: [] })
  // to look at a run is one call or two, and to sign a list is a handful
  expect(calls).toBeLessThan(110)
  const [{ signed }] = await w.sql`select run_count as signed from record_lists where number = 2`
  expect(signed).toBeGreaterThan(40)
  expect(signed).toBeLessThan(100)

  expect(await watched().lists.sign('finance')).toEqual({ lists: [3], problems: [] })
  const [onLists] = await w.sql`select count(*)::int as runs, count(distinct run_id)::int as different from record_list_runs`
  expect(onLists).toEqual({ runs: 2 * RUNS, different: 2 * RUNS })
  expect(await verifyArea({ store: w.t.store, verifier: createRecordVerifier([signer.publicKey]) }, 'finance')).toMatchObject({ runs: 2 * RUNS, notListed: 0, problems: [] })
}, 60_000)
