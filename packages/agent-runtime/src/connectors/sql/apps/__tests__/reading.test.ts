import { describe, expect, test } from 'bun:test'
import type { SqlFailure } from '../../failure.ts'
import { ask, sessionOf, whole } from './compare.ts'
import { MadeUpApp, type Ways } from './made-up-app.ts'
import { asked } from './duck.ts'
import { company } from './random-questions.ts'

const tables = company(1)
const appOf = async (ways: Partial<Ways> = {}): Promise<MadeUpApp> => new MadeUpApp(await whole(tables, 'Europe/Berlin', ways.ignoresCase ?? true), tables, { ignoresCase: true, ...ways })
/** What the system is asked for one statement. */
async function askedFor(sql: string, { most, ...ways }: Partial<Ways> & { most?: number } = {}): Promise<string[]> {
  const app = await appOf(ways)
  await ask(sessionOf(app, { zone: 'Europe/Berlin', ...(most !== undefined && { mostCalls: most }) }), sql)
  return app.log
}
const no = async (work: Promise<unknown>): Promise<Pick<SqlFailure, 'code' | 'message' | 'kind'>> => {
  try {
    await work
  } catch (error) {
    return error as SqlFailure
  }
  throw new Error('It was not refused')
}

describe('what goes to the system', () => {
  test('only the fields that the statement looks at, and the conditions that it can look at itself', async () => {
    expect(await askedFor("select Name from Opportunity where Amount > 800 and length(Name) > 3")).toEqual(['SELECT count(*) FROM "Opportunity" WHERE "Amount" > \'800\''])
    expect((await askedFor("select Name from Opportunity where Amount > 600 and length(Name) > 3"))[1]).toBe('SELECT "Name", "Amount" FROM "Opportunity" WHERE "Amount" > \'600\' ORDER BY "Id" LIMIT 100 OFFSET 0')
  })

  test('a condition that it cannot look at is left to the engine, and the rows come', async () => {
    const log = await askedFor("select Notes from Opportunity where Notes like '%3%' and StageName = 'Won'")
    expect(log[0]).toBe('SELECT count(*) FROM "Opportunity" WHERE "StageName" = \'Won\'')
  })

  test('sums, without one record', async () => {
    expect(await askedFor("select StageName, sum(Amount) as s, avg(Amount) as a from Opportunity where CloseDate >= DATE '2026-01-01' group by StageName order by s desc limit 3"))
      .toEqual(['SELECT "StageName", sum("Amount"), count("Amount") FROM "Opportunity" WHERE "CloseDate" >= \'2026-01-01\' GROUP BY "StageName"'])
  })

  test('sums over one of two tables, one row for each key of the other one', async () => {
    const log = await askedFor("select a.Region__c, sum(d.Amount) from Opportunity d join Account a on a.Id = d.AccountId where a.Region__c = 'Ulm' and d.CloseDate between DATE '2026-01-01' and DATE '2026-06-30' group by a.Region__c")
    expect(log).toContain('SELECT "AccountId", sum("Amount") FROM "Opportunity" WHERE ("CloseDate" >= \'2026-01-01\' AND "CloseDate" <= \'2026-06-30\') GROUP BY "AccountId"')
    expect(log).toHaveLength(3)
  })

  test('"the ten largest" are ten records, and nobody counts all of them', async () => {
    expect(await askedFor('select Name, Amount from Opportunity order by Amount desc limit 10')).toEqual(['SELECT "Name", "Amount" FROM "Opportunity" ORDER BY "Amount" DESC NULLS LAST, "Id" LIMIT 10 OFFSET 0'])
  })

  test('but not when a part of the condition is left: the first ten of too many are not the first ten', async () => {
    const log = await askedFor("select Name, Amount from Opportunity where Notes like '%3%' order by Amount desc limit 10")
    expect(log[0]).toBe('SELECT count(*) FROM "Opportunity"')
    expect(log.some((one) => one.includes('LIMIT 10 '))).toBe(false)
  })

  test('a day is one of the zone of the connection, also when its clocks change', async () => {
    expect((await askedFor("select count(*) from Opportunity where cast(CreatedDate as date) = DATE '2026-03-29'"))[0]).toBe('SELECT count(*) FROM "Opportunity" WHERE ("CreatedDate" >= \'2026-03-28T23:00:00Z\' AND "CreatedDate" < \'2026-03-29T22:00:00Z\')')
  })

  test('with more groups than it gives at once, the records are read', async () => {
    const log = await askedFor('select StageName, count(*) as n from Opportunity group by StageName', { mostGroups: 2 })
    expect(log.slice(0, 2)).toEqual(['SELECT "StageName", count(*) FROM "Opportunity" GROUP BY "StageName"', 'SELECT count(*) FROM "Opportunity"'])
    expect(log).toHaveLength(5)
  })

  test('the keys of the few say which of the many are of use, when all of them are too many', async () => {
    const log = await askedFor("select d.Name from Opportunity d join Account a on a.Id = d.AccountId where a.Name = 'Lumina 5'", { most: 6, page: 50 })
    expect(log.some((one) => /^SELECT "Name", "AccountId" FROM "Opportunity" WHERE "AccountId" IN \('A\d+'(?:, 'A\d+')*\)/.test(one))).toBe(true)
    const among = await askedFor("select Name from Opportunity where AccountId in (select Id from Account where Name = 'Lumina 5')", { most: 6, page: 50 })
    expect(among.some((one) => one.includes('WHERE "AccountId" IN ('))).toBe(true)
  })
})

describe('what is refused before anything is asked', () => {
  const refusedOf = async (sql: string, options: { mostCalls?: number; mostRecords?: number } = {}) => {
    const app = await appOf({ page: 50 })
    const failure = await no(ask(sessionOf(app, options), sql))
    return { ...failure, message: failure.message, log: app.log }
  }

  test('a field that nobody has, with its name', async () => {
    const { code, message, log } = await refusedOf('select Nope, Name from Opportunity')
    expect([code, log]).toEqual(['no_column', []])
    expect(message).toBe('There is no field "Nope" in "Opportunity" of Madeup, or the account may not read it.')
  })

  test('an object that nobody has', async () => {
    const { code, message, log } = await refusedOf('select * from Nope')
    expect([code, log, message]).toEqual(['no_table', [], 'Madeup has no object "Nope", or the account may not read it.'])
  })

  test('a question that needs too many calls, with how many, after one call that counts', async () => {
    const { code, message, log } = await refusedOf('select Name from Opportunity', { mostCalls: 5 })
    expect([code, log]).toEqual(['needs_calls', ['SELECT count(*) FROM "Opportunity"']])
    expect(message).toBe('This question needs 7 calls to Madeup, for 260 records, most of them of "Opportunity". It was not asked. The connection allows 5 calls for one question, so that the other programs of the company keep theirs. Say more in WHERE, such as a shorter time, or ask for a sum in place of each record.')
  })

  test('a question that needs too many records', async () => {
    const { code, message, log } = await refusedOf('select Name from Opportunity', { mostRecords: 100 })
    expect([code, log]).toEqual(['needs_calls', ['SELECT count(*) FROM "Opportunity"']])
    expect(message).toContain('needs 260 records of Madeup, most of them of "Opportunity", and the connection allows 100 for one question. It was not asked.')
  })

  test('two statements, and one that is no statement', async () => {
    expect((await refusedOf('select 1; select 2')).code).toBe('bad_query')
    expect((await refusedOf('selekt Name')).code).toBe('bad_query')
  })
})

describe('what goes to the system for a person who gets only some of the rows', () => {
  /** As the platform writes them (ACR-5): each column of a row that is not theirs is empty, and then there is no such row. */
  const IS_THEIRS = `nx_rows."StageName" IN ('Won', 'Open')`
  const theirs = (...columns: string[]): string => `(SELECT ${columns.map((name) => `CASE WHEN ${IS_THEIRS} THEN nx_rows."${name}" END AS "${name}"`).join(', ')} FROM "main"."Opportunity" AS nx_rows WHERE (${IS_THEIRS}))`

  test('their condition goes along with the others, and a sum is still worked out there', async () => {
    expect(await askedFor(`select count(*), sum(o.Amount) from ${theirs('Amount', 'CloseDate', 'StageName')} as o where o.CloseDate >= DATE '2026-01-01'`))
      .toEqual(['SELECT count(*), sum("Amount") FROM "Opportunity" WHERE ("StageName" IN (\'Won\', \'Open\') AND "CloseDate" >= \'2026-01-01\')'])
  })

  test('with the same answer as a database with these rules', async () => {
    const all = await whole(tables, 'Europe/Berlin', true)
    for (const sql of [
      `select o.StageName, count(*) as n, sum(o.Amount) as s from ${theirs('Amount', 'CloseDate', 'StageName')} as o group by o.StageName order by 1`,
      `select o.Name, o.Amount from ${theirs('Name', 'Amount')} as o order by o.Amount desc nulls last, o.Name limit 5`,
    ]) {
      const app = await appOf()
      const { rows } = await ask(sessionOf(app, { zone: 'Europe/Berlin' }), sql)
      expect(rows.map((row) => row.map(String))).toEqual((await asked(all, sql)).rows.map((row) => row.map(String)))
      expect(app.log.every((one) => one.includes(`"StageName" IN ('Won', 'Open')`))).toBe(true)
    }
  })

  test('a column that is empty for some rows is not the column', async () => {
    const log = await askedFor(`select sum(x) from (select case when o.StageName = 'Won' then o.Amount end as x from Opportunity o where o.StageName in ('Won', 'Open')) y`)
    expect(log[0]).toBe('SELECT count(*) FROM "Opportunity" WHERE "StageName" IN (\'Won\', \'Open\')')
  })
})

test('the calls of an estimate and of the question after it are those of one question, and the estimate says how many there will be', async () => {
  const sql = 'select Name from Opportunity'
  const query = { kind: 'query', parts: [sql], values: new Map(), isRead: true } as const
  const signal = new AbortController().signal
  const taken: { calls: number; needs: number | null } = { calls: 0, needs: null }
  const app = await appOf({ page: 50 })
  const session = sessionOf(app, { mostCalls: 7 })
  const read = () => session.read({ question: query, limit: 1_000, label: { area: 'a', agent: null, run: null }, person: null, timeoutMs: 5_000, withinMs: 5_000, taken }, signal)
  await session.estimate(query, [], signal, undefined, taken)
  // one that counted them, and six pages to come
  expect(taken).toEqual({ calls: 1, needs: 7 })
  expect((await read()).rows).toHaveLength(260)
  expect([taken.calls, app.log.length]).toEqual([7, 7])
  // the seven are used up, whoever tries the same question once more
  expect((await no(read())).code).toBe('needs_calls')
  expect(app.log.length).toBe(7)
  // a question of its own begins anew
  taken.calls = 0
  expect((await read()).rows).toHaveLength(260)
})
