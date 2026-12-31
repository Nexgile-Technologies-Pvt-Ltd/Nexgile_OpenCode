/**
 * How well the pages of the made-up test are read in an area (BLD-4). Several Runtimes can go on with a test, and one of them holds it at a time: until a
 * moment that it puts off while it is at it. What is read stays, so whoever goes on after a crash begins behind it.
 */
import type { Decimal, JsonObject } from '../contracts/index.ts'
import { all, one, partOf, sqlOf, type AreaTx } from './internal.ts'

/** `away`: whoever reads the pages gave no answer. `no_money`: the limit of the day is reached. `reader`: the area has another reader by now, or none. */
export type WhyNoTest = 'away' | 'no_money' | 'reader'

export interface ReadingTestRow {
  id: string
  state: 'running' | 'done' | 'stopped' | 'failed'
  /** `here`, the role of the model, or the service. */
  reader: string
  model: string | null
  /** So many are to be read, and so many are. */
  pages: number
  done: number
  /** What is right, out of how many, for each kind, and what was made up. */
  score: JsonObject
  /** Of all pages together. */
  ms: number
  costUsd: Decimal
  /** What the whole test can cost at the most. Null: it costs nothing. */
  mostUsd: Decimal | null
  why: WhyNoTest | null
  begunBy: string
  begunAt: Date
  endedAt: Date | null
}

const columnsOf = (tx: AreaTx) => partOf(tx)`
  id, state, reader, model, pages, done, score, ms::float8 as ms, trim_scale(cost_usd)::text as "costUsd", trim_scale(most_usd)::text as "mostUsd", why, begun_by as "begunBy", begun_at as "begunAt", ended_at as "endedAt"`

/** Null: one runs already. */
export async function addReadingTest(tx: AreaTx, { id, reader, model, pages, mostUsd, begunBy, at }: Pick<ReadingTestRow, 'id' | 'reader' | 'model' | 'pages' | 'mostUsd' | 'begunBy'> & { at: Date }): Promise<ReadingTestRow | null> {
  return one(await sqlOf(tx)<ReadingTestRow>`
    insert into page_reading_tests (area_id, id, state, reader, model, pages, most_usd, begun_by, begun_at) values (${tx.area}, ${id}, 'running', ${reader}, ${model}, ${pages}, ${mostUsd}::numeric, ${begunBy}, ${at})
    on conflict (area_id) where state = 'running' do nothing returning ${columnsOf(tx)}`)
}

export async function getReadingTest(tx: AreaTx, id: string): Promise<ReadingTestRow | null> {
  return one(await sqlOf(tx)<ReadingTestRow>`select ${columnsOf(tx)} from page_reading_tests where area_id = ${tx.area} and id = ${id}`)
}

/** The newest first. */
export async function listReadingTests(tx: AreaTx, limit: number): Promise<ReadingTestRow[]> {
  return all(await sqlOf(tx)<ReadingTestRow>`select ${columnsOf(tx)} from page_reading_tests where area_id = ${tx.area} order by begun_at desc, id desc limit ${limit}`)
}

/** The test of the area that runs, held until `until`. Null: there is none, or somebody else is at it. */
export async function takeReadingTest(tx: AreaTx, { now, until }: { now: Date; until: Date }): Promise<ReadingTestRow | null> {
  return one(await sqlOf(tx)<ReadingTestRow>`
    update page_reading_tests set busy_until = ${until} where area_id = ${tx.area} and state = 'running' and (busy_until is null or busy_until <= ${now}) returning ${columnsOf(tx)}`)
}
export async function keepReadingTest(tx: AreaTx, { id, was, until }: { id: string; was: Date; until: Date | null }): Promise<boolean> {
  return (await sqlOf(tx)`update page_reading_tests set busy_until = ${until} where area_id = ${tx.area} and id = ${id} and state = 'running' and busy_until = ${was} returning id`).length > 0
}

/** Some more pages are read. `from`: so many were before. False: somebody has ended the test, or another program has read them. */
export async function putReadingTest(tx: AreaTx, { id, from }: { id: string; from: number }, { done, score, ms, costUsd }: { done: number; score: JsonObject; ms: number; costUsd: Decimal }): Promise<boolean> {
  return (await sqlOf(tx)`
    update page_reading_tests set done = ${done}, score = ${JSON.stringify(score)}::text::jsonb, ms = ms + ${Math.round(ms)}::bigint, cost_usd = cost_usd + ${costUsd}::numeric
    where area_id = ${tx.area} and id = ${id} and state = 'running' and done = ${from} returning id`).length > 0
}

/** Null: it was over already. */
export async function endReadingTest(tx: AreaTx, id: string, { state, why = null, at }: { state: 'done' | 'stopped' | 'failed'; why?: WhyNoTest | null; at: Date }): Promise<ReadingTestRow | null> {
  return one(await sqlOf(tx)<ReadingTestRow>`
    update page_reading_tests set state = ${state}, why = ${why}, ended_at = ${at}, busy_until = null where area_id = ${tx.area} and id = ${id} and state = 'running' returning ${columnsOf(tx)}`)
}

/** Only the newest are kept. */
export async function forgetReadingTests(tx: AreaTx, kept: number): Promise<void> {
  await sqlOf(tx)`
    delete from page_reading_tests where area_id = ${tx.area} and state <> 'running'
      and id not in (select id from page_reading_tests where area_id = ${tx.area} order by begun_at desc, id desc limit ${kept})`
}

/**
 * Sets aside what a page of a test can cost at the most, out of the same money of the day as for pages of files (`holdPageMoney`, `settlePageMoney`).
 * `isAgain`: the page was counted before. False: the day would cost more with it than it may.
 */
export async function holdTestMoney(tx: AreaTx, { day, usd, isAgain, mostADay }: { day: string; usd: Decimal; isAgain: boolean; mostADay: Decimal }): Promise<boolean> {
  const sql = sqlOf(tx)
  await sql`insert into page_reading_costs (area_id, day) values (${tx.area}, ${day}::text::date) on conflict do nothing`
  return (await sql`
    update page_reading_costs set usd = usd + ${usd}::numeric, pages = pages + ${isAgain ? 0 : 1} where area_id = ${tx.area} and day = ${day}::text::date and usd + ${usd}::numeric <= ${mostADay}::numeric returning day`).length > 0
}
