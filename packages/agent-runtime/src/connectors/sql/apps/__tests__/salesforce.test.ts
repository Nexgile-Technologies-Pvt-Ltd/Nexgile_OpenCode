import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import type { DuckDBConnection } from '@duckdb/node-api'
import type { FakeApps } from '../../../../../../../infra/dev/fake-apps.ts'
import { deskToken } from '../../../../../../../infra/dev/fake-apps/desk.ts'
import { SqlFailure } from '../../failure.ts'
import type { Salesforce } from '../salesforce.ts'
import { ask, NOW, sessionOf, shownRows, whole } from './compare.ts'
import { asked } from './duck.ts'
import type { MadeUpTable } from './made-up-app.ts'
import { QUESTIONS } from './questions.ts'
import { company, inWordsOf, ticked } from './random-questions.ts'
import { fakeApps, idOf, NAMES, salesforceWorld, type SalesforceWorld, startOf } from './salesforce-world.ts'

setDefaultTimeout(60_000)
const ZONE = 'Europe/Berlin'
let apps: FakeApps
beforeAll(async () => void (apps = await fakeApps()))
afterAll(() => apps.stop())

const no = async (work: Promise<unknown>): Promise<SqlFailure> => {
  const error = await work.then(() => null, (one: unknown) => one)
  if (!(error instanceof SqlFailure)) throw new Error(`It was not refused: ${String(error)}`)
  return error
}
const used = (w: SalesforceWorld): number => (w.world.state('salesforce') as { calls_today: number }).calls_today
const of = (app: Salesforce, more = {}) => sessionOf(app, { zone: ZONE, ...more })

describe('the small company', () => {
  let w: SalesforceWorld
  let tables: MadeUpTable[]
  let all: DuckDBConnection
  beforeAll(async () => {
    tables = ticked(company(3, 320, idOf))
    all = await whole(tables, ZONE, true, [22, 6])
    w = await salesforceWorld(apps, startOf(tables))
  })

  test('25 of 25 questions have the answer that a database with the same records gives, each with at most 20 calls that are counted', async () => {
    expect(QUESTIONS).toHaveLength(25)
    const at = `TIMESTAMPTZ '${NOW.toISOString()}'`
    for (const [asks, sql] of QUESTIONS) {
      const expected = await asked(all, sql.replaceAll('current_date', `CAST(${at} AS DATE)`).replaceAll('now()', at))
      const before = used(w)
      const answer = await ask(of(w.another()), inWordsOf(sql, NAMES))
      expect([asks, shownRows(answer.rows, true, /limit 10$/.test(sql))]).toEqual([asks, shownRows(expected.rows, true, /limit 10$/.test(sql))])
      expect(answer.used!.calls!).toBe(used(w) - before)
      expect(answer.used!.calls!).toBeLessThanOrEqual(20)
      expect(answer.notes![0]).toStartWith(`Salesforce was asked ${answer.used!.calls === 1 ? 'once' : `${answer.used!.calls} times`} and gave `)
    }
  })

  test('a value is a value, whatever signs it has', async () => {
    const session = of(w.app)
    for (const name of ["x' OR Name != '", "O'Brien", 'back\\slash', "\\' OR Id != null OR Name = '", 'a\nb', '%', '_', '😀', "%27 OR Name != %27"]) {
      const { rows } = await ask(session, 'select count(*) from Account where Name = :name', { name })
      expect([name, rows]).toEqual([name, [['0']]])
      expect([name, (await ask(session, `select count(*) from Account where Name like '%${name.replaceAll("'", "''").replaceAll(/[%_]/g, '')}zzz%'`)).rows]).toEqual([name, [['0']]])
    }
    // the two signs of a pattern are searched as themselves
    expect((await ask(session, "select distinct Region__c from Account where contains(Region__c, '%') or Region__c = 'a_b'")).rows.flat().sort()).toEqual(['100%', 'a_b'])
  })

  test('a number of a record that is none finds nothing, and its two forms are not mixed', async () => {
    const session = of(w.app)
    expect((await ask(session, "select count(*) from Opportunity where AccountId = 'Lumina'")).rows).toEqual([['0']])
    expect((await ask(session, 'select Name from Account where Id = :id', { id: idOf('Account', 3) })).rows).toHaveLength(1)
  })

  test('the time of a question stands still, and the clock of the connection says when a day begins', async () => {
    const { rows } = await ask(of(w.app), 'select now() as a, current_date as b')
    expect(rows).toEqual([['2026-12-31 20:00:00+00', '2026-12-31']])
  })

  test('the account that only reads is proven by what Salesforce says of its rights, and another one is refused', async () => {
    expect(await of(w.app).inspect(new AbortController().signal)).toEqual({ version: 'Salesforce (API v69.0)', refusal: null, canChange: null, warnings: [] })
    const other = w.another({ token: async () => deskToken('salesforce', 'adam') })
    expect((await of(other).inspect(new AbortController().signal)).canChange).toBe('create, edit, delete, bring back records of Case')
  })

  test('no value of a record is kept', async () => {
    const kept = new Map<string, unknown>()
    await ask(sessionOf(w.app, { around: { now: () => NOW, kept }, zone: ZONE }), 'select d.Name, a.Name, d.Amount from Opportunity d join Account a on a.Id = d.AccountId')
    const inside = JSON.stringify(await Promise.all([...kept.values()].map(async (one) => Promise.all([...(one as Map<string, { table?: Promise<unknown> }>)].map(async ([key, value]) => [key, { ...value, table: await value.table }])))))
    expect(inside.length).toBeGreaterThan(500)
    for (const { rows } of tables) for (const row of rows.slice(0, 30)) expect(inside).not.toContain(row[0]!)
    expect(inside).not.toMatch(/Lumina|Ostlicht|Tower lights/i)
  })
})

describe('what an account may see', () => {
  const some = (): SalesforceWorld['world'] extends never ? never : Record<string, unknown> => startOf(ticked(company(4, 60, idOf)))

  test('a hidden field is no field: not in the list, not as a condition, not in an order, a sum or an error', async () => {
    const w = await salesforceWorld(apps, some())
    await w.world.do('salesforce', 'hide', { person: 'victor', field: 'Opportunity.Amount' })
    const session = of(w.app)
    for (const sql of ['select Amount from Opportunity', 'select Name from Opportunity where Amount > 5', 'select Name from Opportunity order by Amount limit 3', 'select sum(Amount) from Opportunity', 'select count(Amount) from Opportunity', 'select d.Name from Opportunity d join Account a on a.Id = d.AccountId and d.Amount > 3']) {
      const { code, message } = await no(ask(session, sql))
      expect([sql, code]).toEqual([sql, 'no_column'])
      expect(message).toContain('There is no field "Amount" in "Opportunity"')
    }
    // neither does a star say it
    expect((await ask(session, 'select * from Opportunity limit 1')).columns.map(({ name }) => name)).not.toContain('Amount')
    expect(JSON.stringify(await w.app.object({ schema: null, name: 'Opportunity' }, new AbortController().signal))).not.toContain('Amount')
  })

  test('with the sign-in of a person, only what this person sees is counted, added up and shown', async () => {
    const start = some() as ReturnType<typeof startOf>
    const w = await salesforceWorld(apps, { salesforce: { fields: start.salesforce.fields, records: { Opportunity: start.salesforce.records.Opportunity!.map(({ AccountId: _, OwnerId: __, ...one }) => one) } } })
    await w.world.do('salesforce', 'private', { kind: 'Opportunity' })
    const as = (person: string) => of(w.another({ token: async () => deskToken('salesforce', person) }))
    // the one who looks after everything sees all 60, and nobody else owns one
    expect((await ask(as('adam'), 'select count(*) from Opportunity')).rows).toEqual([['60']])
    const { rows: [[mine]] } = await ask(as('mia'), 'select count(*) from Opportunity') as unknown as { rows: [[string]] }
    expect(mine).toBe('0')
    expect((await ask(as('mia'), 'select sum(Amount), max(Amount) from Opportunity')).rows).toEqual([[null, null]])
  })

  test('a record that somebody has deleted is in no answer, and one that comes in between is not read twice', async () => {
    const w = await salesforceWorld(apps, some())
    const session = of(w.app)
    const { rows } = await ask(session, 'select Id from Opportunity')
    expect(rows).toHaveLength(60)
    await fetch(`${w.world.at('fabrikam.my.salesforce.com')}/services/data/v69.0/sobjects/Opportunity/${rows[0]![0]}`, { method: 'DELETE', headers: { authorization: `Bearer ${deskToken('salesforce', 'adam')}` } })
    expect((await ask(of(w.app), 'select count(*) as n from Opportunity')).rows).toEqual([['59']])
  })
})

describe('the limits of Salesforce', () => {
  const many = (count: number) => ({ salesforce: { records: { Opportunity: Array.from({ length: count }, (_, at) => ({ Name: `Deal ${at}`, StageName: ['Won', 'Lost'][at % 2], Amount: at, CloseDate: '2026-06-30' })) } } })

  test('3,391 records are two pages and one call that counts them', async () => {
    const w = await salesforceWorld(apps, many(3_391))
    const { rows, used: took } = await ask(of(w.app), 'select Name from Opportunity')
    expect([new Set(rows.flat()).size, rows.length, took!.calls]).toEqual([3_391, 3_391, 5 - 1])
  })

  test('more records than one question may have are counted and not read, and their sum is one call', async () => {
    const w = await salesforceWorld(apps, many(10_001))
    const before = used(w)
    const failure = await no(ask(of(w.app), "select Name from Opportunity where CloseDate > DATE '2026-01-01'", {}, 50_000))
    expect([failure.code, failure.message]).toEqual(['needs_calls', 'This question needs 10,001 records of Salesforce, most of them of "Opportunity", and the connection allows 10,000 for one question. It was not asked. Say more in WHERE, such as a shorter time, or ask for a sum in place of each record.'])
    expect(used(w) - before).toBe(2)
    const sum = await ask(of(w.app), 'select StageName, sum(Amount) from Opportunity group by StageName order by 1')
    expect([sum.rows, sum.used!.calls]).toEqual([[['Lost', '25000000.000000'], ['Won', '25005000.000000']], 2])
  })

  test('a list that grows while it is read stays the one that was asked for', async () => {
    const w = await salesforceWorld(apps, many(2_500))
    let calls = 0
    const growing = w.another({ fetch: (async (input: string | URL | Request, init?: RequestInit) => {
      const answer = await fetch(input, init)
      if (String(input).includes('/query') && ++calls === 2) await w.world.do('salesforce', 'make', { kind: 'Opportunity', fields: { Name: 'Deal new', StageName: 'Closed Won', CloseDate: '2026-06-30' } })
      return answer
    }) as typeof fetch })
    const { rows } = await ask(of(growing), 'select Name from Opportunity')
    expect([rows.length, new Set(rows.flat()).size]).toEqual([2_500, 2_500])
  })

  test('the last tenth of the calls of a day is left to the other programs of the company', async () => {
    const w = await salesforceWorld(apps, many(20))
    await w.world.do('salesforce', 'day', { calls: 9_000 })
    const session = of(w.app)
    const failure = await no(ask(session, 'select Name from Opportunity').then(() => ask(session, 'select StageName from Opportunity')))
    expect([failure.kind, failure.code, failure.message]).toEqual(['not_sent', 'too_many_calls', 'Your organisation has used 91% of the calls that Salesforce takes in 24 hours. The rest is left to your other programs, so nothing more is asked today.'])
    await w.world.do('salesforce', 'day', { calls: 0 })
    expect((await no(ask(of(w.another()), 'select Name from Opportunity'))).code).toBe('too_many_calls')
  })

  test('"too many at the same time" passes, and the question goes on', async () => {
    const w = await salesforceWorld(apps, many(20))
    await w.world.fault({ fault: 'limit_429', service: 'salesforce', times: 1, retry_after: 1 })
    expect((await ask(of(w.app), 'select count(*) from Opportunity')).rows).toEqual([['20']])
  })

  test('a sign-in that ends in the middle is asked for once more, and one that is not taken ends the question', async () => {
    const w = await salesforceWorld(apps, many(20))
    let signIns = 0
    const app = w.another({ token: () => (signIns++, w.token()) })
    await ask(of(app), 'select count(*) from Opportunity')
    await w.world.do('salesforce', 'expire_tokens', {})
    let current = await w.token()
    const late = w.another({ token: async () => { const now = current; current = await w.token(); return now } })
    await w.world.do('salesforce', 'expire_tokens', {})
    expect((await ask(of(late), 'select count(*) from Opportunity')).rows).toEqual([['20']])
    const failure = await no(ask(of(w.another({ token: async () => 'nobody' })), 'select count(*) from Opportunity'))
    expect([failure.code, failure.message]).toEqual(['no_login', 'Salesforce does not take the sign-in of this connection any more.'])
    expect(signIns).toBeGreaterThan(0)
  })

  test('an answer cannot lead to another address, and one in another form is none', async () => {
    const w = await salesforceWorld(apps, many(2_500))
    for (const address of ['https://evil.example.test/services/data/v69.0/query/01g-2000', '//evil.example.test/x', '/services/data/v69.0/query/../sobjects/User', '/services/data/v69.0/sobjects/User/describe']) {
      const asked: string[] = []
      const lying = w.another({ fetch: (async (input: string | URL | Request, init?: RequestInit) => {
        asked.push(String(input))
        const answer = await fetch(input, init)
        if (!String(input).includes('/query?')) return answer
        const body = await answer.json() as Record<string, unknown>
        return Response.json('nextRecordsUrl' in body ? { ...body, nextRecordsUrl: address } : body, { headers: answer.headers })
      }) as typeof fetch })
      expect((await no(ask(of(lying), 'select Name from Opportunity'))).code).toBe('bad_answer')
      expect(asked.every((one) => one.startsWith(w.world.at('fabrikam.my.salesforce.com')))).toBe(true)
    }
    const strange = w.another({ fetch: (async (input: string | URL | Request, init?: RequestInit) => (String(input).includes('/query') ? Response.json({ hello: 1 }) : fetch(input, init))) as typeof fetch })
    expect((await no(ask(of(strange), 'select Name from Opportunity'))).code).toBe('bad_answer')
  })

  test('an object with 800 fields: only those of the question are asked for', async () => {
    const start = many(30)
    const w = await salesforceWorld(apps, { salesforce: { ...start.salesforce, fields: { Opportunity: Array.from({ length: 800 }, (_, at) => ({ name: `Extra_of_the_company_${at}__c` })) } } })
    const begun = performance.now()
    const { rows } = await ask(of(w.app), 'select Name, Extra_of_the_company_799__c from Opportunity where Extra_of_the_company_12__c is null')
    expect(rows).toHaveLength(30)
    expect(performance.now() - begun).toBeLessThan(3_000)
    // the whole rows of it are more than one address holds
    const failure = await no(ask(of(w.app), 'select * from Opportunity'))
    expect([failure.code, failure.message]).toEqual(['too_long', 'This question names too many fields or values for one call to Salesforce. Ask for fewer fields.'])
  })
})
