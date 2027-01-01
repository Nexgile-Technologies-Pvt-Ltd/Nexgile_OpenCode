/**
 * A hosted Runtime with much in it goes back to a moment (RDY-7): every row of its database is as it was then, the record of each area proves itself, and every file is there. A run of the tests takes a small one.
 *
 * For the numbers of the issue: `TEST_COPIES_RUNS=10000 TEST_COPIES_MINUTES=60 bun test ./<this file>`. So many runs, and so long people work on after the moment.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { SQL } from 'bun'
import { countRows, differences } from '../../../../../../../agent-runtime/src/hosted/copies/counts.ts'
import { passwordsOf } from '../../../../../../../agent-runtime/src/hosted/database.ts'
import { openSecrets } from '../../keys.ts'
import { ADA, BO, copiesSteps, type Refunds, refundsWorld } from '../../__tests__/real-hosted-world.ts'

const RUNS = Number(process.env.TEST_COPIES_RUNS ?? 200)
const AFTER_MS = Number(process.env.TEST_COPIES_MINUTES ?? 0) * 60_000
/** Every so many-th one waits for a person. */
const LARGE_EACH = 20
const FILES = 20
/** So that all of them together stay below the 5,000 euros that may be booked in a day. */
const SMALL = '0.10'
const LIMIT = 60 * 60_000 + AFTER_MS
/** What a Runtime notes about itself when it begins, and where it says that it was brought back: in the record of its areas too, which goes on from where it was. */
const NOTES: ReadonlySet<string> = new Set([
  'agent_engine.workers', ...['areas', 'area_events', 'installation', 'receivers', 'recoveries', 'run_news', 'run_news_areas', 'sign_ins', 'studio_link', 'troubles'].map((table) => `public.${table}`),
])
let all: Refunds
beforeAll(async () => {
  all = await refundsWorld({ hasCopies: true, invoices: { many: RUNS, later: 50 } })
}, 120_000)
afterAll(() => all?.close(), 60_000)

const { change, copies, restoreIs, signedInNow, until } = copiesSteps(() => all.world, () => all.id)

/** The administrator's login of the database that lies on this volume. */
async function databaseOf(space: string): Promise<string> {
  const { c, env, folder } = all.world
  const seed = await env.db.withOrg(c.orgA.id, async (tx) => {
    const [row] = await tx.named('test.hosted_secrets')<{ sealed: Uint8Array }>`select secrets_encrypted as sealed from studio_hosted where id = ${all.id}`
    return (await openSecrets(env, tx, all.id, { kind: 'ours' }, row!.sealed)).seed
  }, { name: 'test' })
  const [, , , port] = (await readFile(join(folder, space, 'pg/postmaster.pid'), 'utf8')).split('\n')
  return `postgres://hosted_admin:${passwordsOf(seed).admin}@127.0.0.1:${port}/hosted`
}

/** The last entry in the record of each area. Each one holds the digest of the one before. */
async function recordsIn(url: string, of?: ReadonlyArray<{ id: string; number: number }>): Promise<Array<{ id: string; number: number; digest: string }>> {
  const sql = new SQL(url, { max: 1 })
  try {
    if (!of) return [...await sql`select id, event_count as number, event_digest as digest from areas where event_count > 0 order by id`]
    return (await Promise.all(of.map(({ id, number }) => sql`select area_id as id, number, digest from area_events where area_id = ${id} and number = ${number}`))).flatMap((rows) => [...rows])
  } finally {
    await sql.close()
  }
}

/** With so many at a time. */
async function inTurn<T>(count: number, atOnce: number, work: (n: number) => Promise<T>): Promise<T[]> {
  const done: T[] = []
  let next = 0
  await Promise.all(Array.from({ length: atOnce }, async () => {
    for (let n = next++; n < count; n = next++) done[n] = await work(n)
  }))
  return done
}

test('everything of it is as it was at the moment, row by row', async () => {
  const { ada, bo, signIn, start, world: { c } } = all
  const isLarge = (n: number): boolean => n % LARGE_EACH === 0
  await inTurn(RUNS, 40, (n) => start(`many-${n}`, isLarge(n) ? '500.01' : SMALL))
  const files = await inTurn(FILES, 4, async (n) => {
    const text = `File ${n}\n${'a line of it\n'.repeat(1_000 * (n + 1))}`
    const { status, text: said } = await ada.browser.go(`${all.address}/api/v1/areas/service/files?size=${text.length}&name=${encodeURIComponent(`Rechnung ${n} „Süd“.txt`)}`, {
      method: 'POST', headers: { accept: 'application/json', origin: all.address, 'content-type': 'application/octet-stream' }, body: new TextEncoder().encode(text),
    })
    expect([status, said]).toEqual([201, expect.any(String)])
    return { id: (JSON.parse(said) as { id: string }).id, text }
  })
  const url = await databaseOf(all.id)
  await until('a whole copy', async () => (await copies()).whole !== null, LIMIT)
  // the engine closes its rows some time after the runs are over: before and after the moment the database says the same
  const began = performance.now()
  let [then, moment] = [await countRows(url), '']
  for (let isQuiet = false; !isQuiet; ) {
    await Bun.sleep(3_000)
    moment = new Date().toISOString()
    await Bun.sleep(1_500)
    const now = await countRows(url)
    const moving = differences(then, now).filter((table) => !NOTES.has(table))
    isQuiet = moving.length === 0
    if (!isQuiet && performance.now() - began > 15 * 60_000) throw new Error(`these never come to rest: ${moving.join(', ')}`)
    then = now
  }
  const records = await recordsIn(url)
  expect(then['public.runs']!.rows).toBeGreaterThanOrEqual(RUNS)
  await Bun.sleep(1_500)

  const later = await inTurn(50, 10, (n) => start(`later-${n}`, SMALL))
  for (const { id } of ((await bo.here('GET', '/inbox')).entries as Array<{ id: string }>).slice(0, 5)) await bo.here('POST', `/approvals/${id}/decide`, { answer: 'yes' })
  await all.allDone(later, 120_000)
  await Bun.sleep(AFTER_MS)
  const doneAt = new Date().toISOString()
  await until('everything is copied', async () => (await copies()).copiedUntil! > doneAt)

  await signedInNow()
  const askedAt = performance.now()
  const asked = await change('POST', '/restores', { hostedId: all.id, to: { at: moment }, reason: 'A large one.' })
  const { restore } = await change('POST', `/restores/${asked.restore!.id}/answer`, { yes: true }, c.members.A.admin)
  const ready = await restoreIs(['ready'], LIMIT)
  const took = Math.round(performance.now() - askedAt)
  const there = await databaseOf(restore!.id)
  const now = await countRows(there)
  const differs = differences(then, now)
  const bytes = (await copies()).whole!.bytes!
  console.log(`${then['public.runs']!.rows} runs, ${Object.values(then).reduce((sum, { rows }) => sum + rows, 0)} rows, a whole copy of ${Math.round(bytes / 1e6)} MB: beside it after ${took} ms. What differs: ${differs.join(', ')}`)
  expect(differs.filter((table) => !NOTES.has(table))).toEqual([])
  expect(records.length).toBeGreaterThan(0)
  expect(await recordsIn(there, records)).toEqual(records)

  const [adaThere, boThere] = [await signIn(ADA, ready.address!), await signIn(BO, ready.address!)]
  for (const { id, text } of files) {
    const { text: content } = await adaThere.browser.go(`${ready.address}/api/v1/areas/service/files/${id}/content`, { headers: { accept: '*/*' } })
    expect(content).toBe(text)
  }
  expect((await boThere.here('GET', '/inbox')).entries.length).toBeGreaterThan(0)
}, LIMIT + 600_000)

