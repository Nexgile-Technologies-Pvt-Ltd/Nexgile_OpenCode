/**
 * JSY-1.1 (#1087): ten years of Jira: 40,000 tickets in 12 projects, read completely by jobs, with a worker that is stopped
 * in the middle and an answer that asks for time on the way. Each project's count is right, no ticket is there twice, and
 * the space the tickets take in the database is measured. The texts are of the lengths real tickets have: most a few
 * hundred characters, one in fifty several thousand.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { jiraText } from '../../../test/fakes/fake-jira.ts'
import { add, closeWorld, cloud, connect, drain, get, nextJob, openWorld, runJob, server, w } from './trackers-world.ts'

setDefaultTimeout(240_000)
beforeAll(() => openWorld('ktrackmany'), 120_000)
afterAll(closeWorld)

const TICKETS = [12_000, 9_000, 6_000, 4_000, 3_000, 2_000, 1_500, 1_000, 700, 500, 200, 100]
/** Under this for 40,000 tickets, tables and indexes together. */
const MOST_BYTES = 1024 ** 3
const WORDS = 'the customer cannot finish the order when the voucher was used twice and the page shows no reason while the basket is kept for thirty days after the last visit of the shop'.split(' ')

/** The same text for the same number; no two alike, so that nothing is saved by repeating it. */
function textOf(i: number) {
  const words = i % 50 === 0 ? 900 : 40 + (i % 90)
  const all = Array.from({ length: words }, (_, k) => (k % 11 === 3 ? ((i * 2_654_435_761 + k * 40_503) >>> 0).toString(36) : WORDS[(i * 7 + k * 13) % WORDS.length]))
  const at = Math.ceil(words / 3)
  return jiraText(all.slice(0, at).join(' '), all.slice(at, 2 * at).join(' '), all.slice(2 * at).join(' '))
}

test('40,000 tickets of 12 projects: complete with a stop and a limit on the way, no doubles, and under 1 GB', async () => {
  expect(TICKETS.reduce((n, t) => n + t, 0)).toBe(40_000)
  const projects = TICKETS.map((tickets, i) => {
    const project = cloud.project(`P${i}`, `Project ${i}`)
    project.fill({ tickets, text: (k) => textOf(i * 100_000 + k) })
    return project
  })
  const connectionId = await connect()
  const trackers: Array<{ id: string }> = []
  for (const p of projects) trackers.push(await add(connectionId, p.id))

  const began = performance.now()
  // the first project: the worker is stopped after some pages, and its job given to another one
  const job = (await nextJob(trackers[0]!.id))!
  const stop = new AbortController()
  setTimeout(() => stop.abort(), 1_500)
  expect(await runJob(job, { signal: stop.signal })).toBe('lost')
  const { read } = (await get(trackers[0]!.id)).run!
  expect(read).toBeGreaterThan(0)
  expect(read).toBeLessThan(TICKETS[0]!)
  // the second: Jira asks for a minute in the middle of it
  server.fail({ path: '/search/jql', skip: 40 }, { kind: 'status', status: 429, retryAfter: 60 })
  const outcomes = []
  for (const [i, { id }] of trackers.entries()) {
    if (i === 0) outcomes.push(await runJob(job, { attempt: 2 }))
    outcomes.push(...(await drain(id)))
  }
  const seconds = (performance.now() - began) / 1000
  expect(outcomes.filter((o) => o === 'waiting')).toHaveLength(1)

  for (const [i, { id }] of trackers.entries()) {
    expect(await get(id)).toMatchObject({ tickets: TICKETS[i]!, gone: 0, seen: TICKETS[i]!, run: { state: 'done', expected: TICKETS[i]!, read: TICKETS[i]!, added: TICKETS[i]!, changed: 0, unchanged: 0, gone: 0 } })
  }
  const [counted] = (await w.t.admin`select count(*)::int as n, count(distinct (tracker_id, external_id))::int as ids, count(distinct (tracker_id, key))::int as keys from tracker_items`) as Array<{ n: number; ids: number; keys: number }>
  expect(counted).toEqual({ n: 40_000, ids: 40_000, keys: 40_000 })
  const [size] = (await w.t.admin`
    select pg_total_relation_size('tracker_items')::float8 as total, pg_relation_size('tracker_items')::float8 as rows, pg_indexes_size('tracker_items')::float8 as indexes, sum(octet_length(body))::float8 as text from tracker_items`) as Array<Record<'total' | 'rows' | 'indexes' | 'text', number>>
  const mb = (bytes: number) => (bytes / 1024 ** 2).toFixed(1)
  console.log(`[trackers] 40,000 tickets: ${mb(size!.total)} MB (rows ${mb(size!.rows)}, indexes ${mb(size!.indexes)}; ${mb(size!.text)} MB of text), read in ${seconds.toFixed(1)} s with ${server.requests} requests`)
  expect(size!.total).toBeLessThan(MOST_BYTES)
})
