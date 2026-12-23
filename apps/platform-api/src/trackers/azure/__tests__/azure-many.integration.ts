/**
 * JSY-4 (#1093): 45,000 made-up work items in one project of Azure DevOps, which is more than twice what one of its queries
 * finds, read completely by jobs, with a worker that is stopped in the middle and an answer that asks for time on the way.
 * The count is right, and no work item is there twice.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { add, azureProject, boards, closeWorld, connect, drain, get, nextJob, openWorld, runJob, server, w } from '../../__tests__/trackers-world.ts'

setDefaultTimeout(240_000)
beforeAll(() => openWorld('kazuremany'), 120_000)
afterAll(closeWorld)

const ITEMS = 45_000

test('45,000 work items: complete, in slices, with a stop and a wait on the way, and no doubles', async () => {
  const id = azureProject('Ten years')
  azureProject('Else')
  boards.fill('Else', { items: 500 })
  // the ids are of the whole organisation: other projects have the ones between
  const ids = boards.fill('Ten years', { items: ITEMS, step: 3 })
  const tracker = await add(await connect('azure'), id)
  const job = (await nextJob(tracker.id))!
  const stop = new AbortController()
  const began = performance.now()
  setTimeout(() => stop.abort(), 1_500)
  expect(await runJob(job, { signal: stop.signal })).toBe('lost')
  const { read } = (await get(tracker.id)).run!
  expect(read).toBeGreaterThan(0)
  expect(read).toBeLessThan(ITEMS)
  server.fail({ path: '/workitemsbatch', skip: 100 }, { kind: 'status', status: 429, retryAfter: 60 })
  const outcomes = [await runJob(job, { attempt: 2 }), ...(await drain(tracker.id))]
  const seconds = (performance.now() - began) / 1000
  expect(outcomes.filter((o) => o === 'waiting')).toHaveLength(1)
  expect(await get(tracker.id)).toMatchObject({ kind: 'azure_devops', key: 'Ten years', tickets: ITEMS, gone: 0, seen: ITEMS, run: { state: 'done', expected: ITEMS, read: ITEMS, added: ITEMS, changed: 0, unchanged: 0, gone: 0 } })
  const [counted] = (await w.t.admin`select count(*)::int as n, count(distinct external_id)::int as ids, count(distinct key)::int as keys, min(external_id::int) as first, max(external_id::int) as last from tracker_items`) as Array<Record<string, number>>
  expect(counted).toEqual({ n: ITEMS, ids: ITEMS, keys: ITEMS, first: ids[0]!, last: ids.at(-1)! })
  console.log(`[trackers] 45,000 work items of Azure DevOps: read in ${seconds.toFixed(1)} s with ${server.requests} requests`)

  // a day later the look for what is gone goes through all of them too
  boards.remove(ids[0]!)
  boards.remove(ids[30_000]!)
  boards.change(ids[44_000]!, { title: 'Changed' })
  w.clock.now += 86_400_000
  server.forget()
  await (await import('../../read.ts')).startDueReads((await import('../../__tests__/trackers-world.ts')).readDeps(), { db: w.t.db, log: (await import('../../__tests__/trackers-world.ts')).capture.logger, now: () => new Date(w.clock.now) })
  await drain(tracker.id)
  expect(await get(tracker.id)).toMatchObject({ tickets: ITEMS - 2, gone: 2, run: { state: 'done', changed: 1, gone: 2 } })
  // one query for what changed, and the slices; not every work item again
  expect(server.requests).toBeLessThan(60)
})
