import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { type FakeApps, startFakeApps } from '../../../../../../../infra/dev/fake-apps.ts'
import { uuidOf } from '../../../../../../../infra/dev/fake-apps/core.ts'
import type { Dynamics } from '../dynamics.ts'
import { ask, differences, expectSame, NOW, refusalOf as no, sessionOf, shownRows, TRAPS, upTo, whole } from './compare.ts'
import { asked } from './duck.ts'
import { asInDynamics, dynamicsWorld, idOf, NAMES, startOf } from './dynamics-world.ts'
import { QUESTIONS } from './questions.ts'
import { company, firstOnes, inWordsOf, question } from './random-questions.ts'

setDefaultTimeout(60_000)
const ZONE = 'Europe/Berlin'
const DIGITS = [22, 6] as const
const signal = new AbortController().signal
let apps: FakeApps
beforeAll(async () => void (apps = await startFakeApps({ port: 0, now: () => NOW })))
afterAll(() => apps.stop())
const of = (app: Dynamics, more = {}) => sessionOf(app, { zone: ZONE, ...more })
/** The addresses of its calls, as people read them. */
const listening = (then: (address: string, answer: Response) => Response | Promise<Response> = (_, answer) => answer) => {
  const log: string[] = []
  const by = (async (input: string | URL | Request, init?: RequestInit) => {
    const address = decodeURIComponent(String(input))
    log.push(`${init?.method ?? 'GET'} ${address.replace(/^.*?(?=\/api\/data)/, '')}`)
    return then(address, await fetch(input, init))
  }) as typeof fetch
  return { log, fetch: by }
}
/** What a question was, without what is asked about tables, rights and currencies. */
const queries = (log: readonly string[]): string[] => log.filter((one) => !/RetrieveMetadataChanges|WhoAmI|systemusers\(|\/transactioncurrencies\?/.test(one)).map((one) => one.replace('GET /api/data/v9.2/', '').replace(/(\$skiptoken=).*$/, '$1…'))
const again = async (answer: Response, change: (body: any) => unknown): Promise<Response> => Response.json(change(await answer.json()), { status: answer.status })
/** One table, as `begin` takes it. */
const table = (columns: Record<string, object>, rows: ReadonlyArray<Record<string, unknown>>, more: Record<string, unknown> = {}, beside: Record<string, unknown> = {}) => ({ dynamics: { ...beside, tables: { new_thing: { label: 'Thing', columns, rows, ...more } } } })
const guid = (name: string | number): string => uuidOf(`thing/${name}`)

describe('the small company', () => {
  const tables = asInDynamics(company(3, 320, idOf))

  test.each([
    ['as most companies have it', {}], ['where more records are to be added up than it takes at once', { most_added: 200 }], ['where amounts are in several currencies', { currencies: ['USD'] }],
  ] as const)('28 of 28 questions have the answer that a database with the same records gives, %s', async (_, more) => {
    const all = await whole(tables, ZONE, true, DIGITS)
    const w = dynamicsWorld(apps, startOf(tables, more))
    expect(QUESTIONS).toHaveLength(28)
    const at = `TIMESTAMPTZ '${NOW.toISOString()}'`
    for (const [asks, sql] of QUESTIONS) {
      const expected = await asked(all, sql.replaceAll('current_date', `CAST(${at} AS DATE)`).replaceAll('now()', at))
      const { log, fetch: by } = listening()
      const answer = await ask(of(w.another({ fetch: by })), inWordsOf(sql, NAMES))
      expect([asks, shownRows(answer.rows, true, /limit 10$/.test(sql))]).toEqual([asks, shownRows(expected.rows, true, /limit 10$/.test(sql))])
      expect(answer.used!.calls!).toBe(log.length)
      expect(log.length).toBeLessThanOrEqual(20)
      expect(log.every((one) => one.startsWith('GET /api/data/v9.2/'))).toBe(true)
    }
  })

  test('questions that a program made up have the answer of a database, also where a sum is asked for in parts', async () => {
    const connection = await whole(tables, ZONE, true, DIGITS)
    const { log, fetch: by } = listening()
    const w = dynamicsWorld(apps, startOf(tables, { most_added: 200 }))
    for (const made of [question, firstOnes]) expectSame(await differences({ seeds: upTo(300, 60), tables, connection, app: w.another({ fetch: by }), zone: ZONE, names: NAMES, ignoresCase: true, made }), 50)
    expect(log.filter((one) => /\$apply=.*createdon ge/.test(one)).length).toBeGreaterThanOrEqual(4)
    expect(log.filter((one) => /\$orderby=new_/.test(one)).length).toBeGreaterThan(5)
  })

  test('a value is a value, whatever signs it has', async () => {
    const w = dynamicsWorld(apps, startOf(tables))
    for (const name of [...TRAPS, "x') or (new_name ne '", "x'/groupby((new_name))", "'", "''", '[a-z]', '[^x]', '[', 'a"b', '"]&$filter=1', ' Lumina 3', 'y'.repeat(6_000)]) {
      const { log, fetch: by } = listening()
      const session = of(w.another({ fetch: by }))
      expect([name, (await ask(session, 'select count(*) from new_customer where new_name = :name', { name })).rows]).toEqual([name, [['0']]])
      expect([name, (await ask(session, 'select count(*) from new_customer where new_name in (:name, :other)', { name, other: 'x' })).rows]).toEqual([name, [['0']]])
      expect([name, (await ask(session, 'select count(*) from new_customer where contains(new_name, :name) or starts_with(new_name, :name) or ends_with(new_name, :name)', { name })).rows]).toEqual([name, [['0']]])
      expect([name, (await ask(session, 'select count(*) from new_customer where new_parent = :name', { name })).rows]).toEqual([name, [['0']]])
      // nothing of it is a part of the address of its own
      for (const one of queries(log)) expect([name, one]).toEqual([name, expect.stringMatching(/^new_customers\?\$select=[\w,]+(?:&\$filter=[\s\S]+)?(?:&\$count=true)?$/)])
    }
  })

  test('each of these texts finds the record that has it, and no other one', async () => {
    const texts = [...TRAPS, '100% sure', '100 sure', 'a_b', 'aXb', '[x]', 'x', 'Müller', 'Muller', 'MÜLLER', 'Straße', 'Strasse', 'ends ', "O''Brien", 'a]b[c', '^', 'a\\b', '🔥', 'a🔥'].filter((text) => text !== '')
    const w = dynamicsWorld(apps, table({ new_name: { most: 400 } }, texts.map((text, at) => ({ new_thingid: guid(at), new_name: text }))))
    const session = of(w.app)
    const all = await whole([{ schema: null, name: 'T', about: null, key: ['Id'], fields: [{ name: 'Id', type: 'text', said: '', about: null }, { name: 'Name', type: 'text', said: '', about: null }], rows: texts.map((text, at) => [guid(at), text]) } as never], ZONE, true)
    for (const value of texts) {
      const literal = `'${value.replaceAll("'", "''")}'`
      for (const where of ['= X', '<> X', 'in (X)', 'not in (X)']) {
        const expected = await asked(all, `select Id from T where Name ${where.replace('X', () => literal)} order by 1`)
        expect([value, where, (await ask(session, `select new_thingid from new_thing where new_name ${where.replace('X', () => literal)} order by 1`)).rows]).toEqual([value, where, expected.rows])
      }
      for (const how of ['contains', 'starts_with', 'ends_with']) {
        const expected = await asked(all, `select Id from T where ${how}(lower(Name), lower(${literal})) order by 1`)
        expect([value, how, (await ask(session, `select new_thingid from new_thing where ${how}(lower(new_name), lower(${literal})) order by 1`)).rows]).toEqual([value, how, expected.rows])
      }
    }
  })

  test('no value of a record is kept', async () => {
    const kept = new Map<string, unknown>()
    const w = dynamicsWorld(apps, startOf(tables))
    await ask(sessionOf(w.another({ kept }), { around: { now: () => NOW, kept }, zone: ZONE }), 'select d.new_name, a.new_name, d.new_amount from new_deal d join new_customer a on a.new_number = d.new_account')
    const plain = async (one: unknown): Promise<unknown> => { const it = await one; return it instanceof Map ? Promise.all([...it].map(async ([key, value]) => [key, await plain(value)])) : it instanceof Set ? [...it] : it !== null && typeof it === 'object' && !Array.isArray(it) ? Object.fromEntries(await Promise.all(Object.entries(it).map(async ([key, value]) => [key, await plain(value)]))) : it }
    const inside = JSON.stringify(await plain(kept))
    expect(inside.length).toBeGreaterThan(500)
    expect([...kept.keys()].sort()).toEqual(['counted', 'dynamics currencies', 'dynamics rights', 'tables'])
    for (const { rows } of tables) for (const row of rows.slice(0, 30)) expect(inside).not.toContain(row[0]!)
    expect(inside).not.toMatch(/Lumina|Ostlicht|Tower lights/i)
  })
})

describe('what it says about its tables', () => {
  test('the list has the tables of people that the account may read', async () => {
    const w = dynamicsWorld(apps, table({ new_name: {} }, []))
    const names = async () => (await w.another().objects(signal)).map(({ name }) => name)
    expect(await names()).toEqual(['account', 'annotation', 'contact', 'email', 'incident', 'incidentresolution', 'lead', 'new_machine', 'new_thing', 'opportunity', 'queue', 'systemuser', 'task', 'team', 'transactioncurrency'])
    expect((await w.app.objects(signal)).find(({ name }) => name === 'incident')).toEqual({ schema: 'dynamics', name: 'incident', about: 'Case' })
    await w.world.do('dynamics', 'role', { person: 'victor', table: 'opportunity', reads: 'none' })
    expect(await names()).not.toContain('opportunity')
    const { code, message } = await no(ask(of(w.another()), 'select count(*) from opportunity'))
    expect([code, message]).toEqual(['no_table', 'Dynamics 365 has no object "opportunity", or the account may not read it.'])
  })

  test('its columns have the names of its tables, and the words that people see', async () => {
    const { app } = dynamicsWorld(apps)
    const said = (await app.object({ schema: null, name: 'INCIDENT' }, signal))!
    expect([said.schema, said.name, said.about, said.key]).toEqual(['dynamics', 'incident', 'Case. One secured column of it may not be read by this account.', ['incidentid']])
    const field = (name: string) => said.fields.find((one) => one.name === name)
    expect(field('title')).toMatchObject({ type: 'text', said: 'String(200)', about: 'Case Title.' })
    expect(field('customerid')).toMatchObject({ type: 'text', property: '_customerid_value', said: 'Customer(account, contact)', to: [{ table: 'account', field: 'accountid' }, { table: 'contact', field: 'contactid' }] })
    expect(field('prioritycode')).toMatchObject({ type: 'whole', about: 'Priority. Shown to people as: 1 (High), 2 (Normal), 3 (Low).', choices: ['1', '2', '3'] })
    expect(field('new_refund')).toMatchObject({ type: 'decimal', digits: [19, 4], said: 'Money', about: 'Refund. In the currency of the record (transactioncurrencyid).' })
    expect(field('new_dueday')).toMatchObject({ type: 'day', said: 'DateTime(DateOnly)' })
    expect(field('createdon')).toMatchObject({ type: 'moment', said: 'DateTime(UserLocal)' })
    expect(field('new_margin')).toBeUndefined()
    for (const name of ['nothing', 'incidents', "incident' or '1' eq '1", '../WhoAmI', 'a b', '']) expect([name, await app.object({ schema: null, name }, signal)]).toEqual([name, null])
    expect(await app.object({ schema: 'salesforce', name: 'incident' }, signal)).toBeNull()
  })

  test('an exchange rate has twelve digits behind the point and an amount up to ten, when their columns say so', async () => {
    const columns = { new_sum: { type: 'Money' }, new_price: { type: 'Money', digits: 10 }, new_share: { type: 'Decimal', digits: 2 }, new_rate: { type: 'Decimal', digits: 12 } }
    const { app } = dynamicsWorld(apps, table(columns, [{ new_sum: 1_000_000_000, new_price: 0.0000012345, new_share: 0.5, new_rate: 0.006134969325 }]))
    const known = (await app.object({ schema: null, name: 'new_thing' }, signal))!.fields
    expect(Object.fromEntries(known.flatMap(({ name, digits }) => (digits ? [[name, digits]] : [])))).toEqual({ new_sum: [19, 4], new_price: [25, 10], new_share: [23, 10], new_rate: [25, 12] })
    expect((await ask(of(app), 'select new_price, new_rate, cast(new_sum * new_rate as decimal(20, 4)) as euros from new_thing')).rows).toEqual([['0.0000012345', '0.006134969325', '6134969.3250']])
    for (const [where, count] of [['new_rate = 0.006134969325', 1], ['new_rate > 0.006134969324', 1], ['new_price < 0.0000012346', 1]] as const) expect([where, (await ask(of(app), `select count(*) from new_thing where ${where}`)).rows]).toEqual([where, [[String(count)]]])
  })

  test('an amount that takes its digits from its currency or from the prices of the company is not rounded', async () => {
    const columns = { new_own: { type: 'Money', digits: 2 }, new_gram: { type: 'Money', digits: 2, digitsOf: 'currency' }, new_price: { type: 'Money', digits: 2, digitsOf: 'prices' }, new_count: { type: 'Integer' } }
    const rows = [{ new_own: 12.5, new_gram: 0.000125, new_price: 0.0000012345, new_count: 1_000_000 }, { new_own: 1, new_gram: 0.5, new_price: 2, new_count: 2 }]
    const digits = async (app: Dynamics) => Object.fromEntries((await app.object({ schema: null, name: 'new_thing' }, signal))!.fields.flatMap(({ name, digits: one }) => (one && name !== 'exchangerate' ? [[name, one[1]]] : [])))
    const start = (currencies: unknown[]) => { const { dynamics } = table(columns, rows) as { dynamics: object }; return { dynamics: { ...dynamics, currencies } } }

    const gold = dynamicsWorld(apps, start(['USD', { code: 'XAU', digits: 6 }]))
    expect(await digits(gold.app)).toEqual({ new_own: 4, new_gram: 6, new_price: 10 })
    const asked = 'select sum(new_gram * new_count) as gold, sum(new_price * new_count) as price, min(new_gram) as least from new_thing'
    expect((await ask(of(gold.app), asked)).rows.map((row) => row.map(Number))).toEqual([[126, 5.2345, 0.000125]])
    expect((await ask(of(gold.app), 'select count(*) from new_thing where new_gram = 0.000125')).rows).toEqual([['1']])

    // most companies have two digits, and read what they have read until now
    expect(await digits(dynamicsWorld(apps, start([])).app)).toEqual({ new_own: 4, new_gram: 4, new_price: 10 })
    // who may not read the currencies reads as many digits as there can be
    const closed = gold.another({ fetch: (async (input, init) => (/transactioncurrencies/.test(String(input instanceof Request ? input.url : input)) ? Response.json({ error: { code: '0x80040220', message: 'Principal user is missing prvReadTransactionCurrency privilege' } }, { status: 403 }) : fetch(input, init))) as typeof fetch })
    expect(await digits(closed)).toEqual({ new_own: 4, new_gram: 10, new_price: 10 })
    expect((await ask(of(closed), asked)).rows.map((row) => row.map(Number))).toEqual([[126, 5.2345, 0.000125]])
  })

  test('choices, lookups, yes and no, days and times are asked for in its own words', async () => {
    const people = [guid('ann'), guid('bob')]
    const columns = { new_kind: { type: 'Picklist', choices: { 1: 'Large', 2: 'Small' } }, new_kinds: { type: 'MultiSelectPicklist', choices: { 1: 'Red', 2: 'Blue' } }, new_who: { type: 'Lookup', to: 'contact' }, new_on: { type: 'Boolean' }, new_day: { type: 'DateTime', day: true }, new_at: { type: 'DateTime' }, new_wall: { type: 'DateTime', withoutZone: true }, new_rate: { type: 'Decimal', digits: 10 }, new_long: { type: 'BigInt' } }
    const w = dynamicsWorld(apps, table(columns, [
      { new_kind: 1, new_kinds: '1,2', new_who: people[0], new_on: true, new_day: '2026-12-31', new_at: '2026-12-31T22:59:59.700Z', new_wall: '2026-12-31T08:00:00Z', new_rate: 0.0000000012, new_long: 9_007_199_254 },
      { new_kind: 2, new_kinds: '2', new_who: people[1], new_on: false, new_day: '2027-01-01', new_at: '2026-12-31T23:00:00Z', new_wall: '2027-01-01T00:00:00Z', new_rate: 1.5 },
      {},
    ]))
    const { log, fetch: by } = listening()
    const session = of(w.another({ fetch: by }))
    expect((await ask(session, "select new_kind, new_kinds, new_on, new_day, new_at, new_wall, new_rate, new_long from new_thing where new_kind = 1")).rows).toEqual([['1', '1,2', 'true', '2026-12-31', '2026-12-31 22:59:59+00', '2026-12-31 08:00:00', '0.0000000012', '9007199254']])
    for (const [where, count, words] of [
      ['new_kind <> 1', 1, '(new_kind ne 1 and new_kind ne null)'], ['new_kind is null', 1, 'new_kind eq null'], [`new_who = '${people[0]!.toUpperCase()}'`, 1, `_new_who_value eq ${people[0]}`], ["new_who <> 'nobody'", 2, '_new_who_value ne null'],
      ['new_on', 1, 'new_on eq true'], ['not new_on', 1, 'new_on eq false'], ["new_day >= DATE '2027-01-01'", 1, 'new_day ge 2027-01-01'], ['new_rate > 1', 1, 'new_rate gt 1'], ['new_kind in (1, 2)', 2, '(new_kind eq 1 or new_kind eq 2)'],
      // what it shows as one second can have been a moment later
      ["new_at = TIMESTAMPTZ '2026-12-31 22:59:59+00'", 1, '(new_at ge 2026-12-31T22:59:59Z and new_at lt 2026-12-31T23:00:00Z)'], ["new_at <= TIMESTAMPTZ '2026-12-31 22:59:59+00'", 1, 'new_at lt 2026-12-31T23:00:00Z'],
      ["new_at > TIMESTAMPTZ '2026-12-31 22:59:59+00'", 1, 'new_at ge 2026-12-31T23:00:00Z'], ["new_at <> TIMESTAMPTZ '2026-12-31 23:00:00+00'", 1, '(new_at lt 2026-12-31T23:00:00Z or new_at ge 2026-12-31T23:00:01Z)'], ["new_wall < TIMESTAMP '2027-01-01 00:00:00'", 1, 'new_wall lt 2027-01-01T00:00:00Z'],
    ] as const) {
      log.length = 0
      expect([where, (await ask(session, `select count(*) from new_thing where ${where}`)).rows]).toEqual([where, [[String(count)]]])
      expect([where, queries(log)]).toEqual([where, [`new_things?$apply=filter(${words})/aggregate($count as nx0)`]])
    }
    // what it has no words for is looked at here
    for (const [where, count] of [["new_kinds = '1,2'", 1], ["new_day < DATE '1600-01-01'", 0], ["new_at > TIMESTAMPTZ '0099-01-01 00:00:00+00'", 2], ['new_long > 99999999999999999999', 0], ['new_kind < 3000000000', 2], ['new_rate < 1e30', 2]] as const) expect([where, (await ask(session, `select count(*) from new_thing where ${where}`)).rows]).toEqual([where, [[String(count)]]])
  })

  test('a table with 800 columns: those of the question are asked for, and with all of them the address is not too long', async () => {
    const names = Array.from({ length: 800 }, (_, at) => `new_more_${at}`)
    const w = dynamicsWorld(apps, table(Object.fromEntries(names.map((name) => [name, {}])), Array.from({ length: 30 }, (_, at) => ({ new_more_799: `v${at}` }))))
    const { log, fetch: by } = listening()
    const session = of(w.another({ fetch: by }))
    expect((await ask(session, 'select new_more_799 from new_thing where new_more_12 is null')).rows).toHaveLength(30)
    expect(queries(log).at(-1)).toBe('new_things?$select=new_more_12,new_more_799&$filter=new_more_12 eq null')
    const { rows, columns } = await ask(session, 'select * from new_thing')
    expect([rows.length, columns.length]).toEqual([30, 808])
  })

  test('old records in a store for long times are named, and a table of another system is read without a sum of its own', async () => {
    const w = dynamicsWorld(apps, { dynamics: { tables: { new_old: { columns: { new_n: { type: 'Integer' } }, isKept: true, rows: [] }, new_far: { kind: 'Virtual', columns: { new_n: { type: 'Integer' } }, rows: [{ new_n: 2 }, { new_n: 3 }] }, new_wide: { kind: 'Elastic', columns: { new_n: { type: 'Integer' } }, rows: Array.from({ length: 1_200 }, (_, at) => ({ new_n: at })) } } } })
    expect((await w.app.object({ schema: null, name: 'new_old' }, signal))!.about).toBe('Old records that were moved to the store for long times are not in it.')
    const { log, fetch: by } = listening()
    const session = of(w.another({ fetch: by }))
    expect((await ask(session, 'select sum(new_n), count(*) from new_far')).rows).toEqual([['5', '2']])
    expect((await ask(session, 'select sum(new_n), count(*) from new_wide')).rows).toEqual([['719400', '1200']])
    expect(log.filter((one) => one.includes('$apply'))).toEqual([])
    // how many there are it does not say before
    const size = (sql: string) => session.estimate({ kind: 'query', parts: [sql], values: new Map(), isRead: true } as never, [], signal)
    expect([await size('select sum(new_n) from new_far'), await size('select new_n from new_far')]).toEqual([null, 240_000])
  })
})

describe('what an account may see', () => {
  const secret = { new_name: {}, new_pay: { type: 'Money', secured: true } }
  const rows = [{ new_name: 'Ann', new_pay: 900 }, { new_name: 'Bob', new_pay: 100 }]

  test('a secured column is no column for who may not read it: not in the list, a condition, an order, a sum, under another name or in an error', async () => {
    const w = dynamicsWorld(apps, table(secret, rows))
    const session = of(w.app)
    for (const sql of ['select new_pay from new_thing', 'select new_name from new_thing where new_pay > 500', 'select new_name from new_thing order by new_pay limit 1', 'select sum(new_pay) from new_thing', 'select count(new_pay) from new_thing', 'select max(x.p) from (select new_pay as p from new_thing) x', 'select a.new_name from new_thing a join new_thing b on a.new_pay = b.new_pay']) {
      const { code, message } = await no(ask(session, sql))
      expect([sql, code, message]).toEqual([sql, 'no_column', 'There is no field "new_pay" in "new_thing" of Dynamics 365, or the account may not read it.'])
    }
    expect((await ask(session, 'select * from new_thing limit 1')).columns.map(({ name }) => name)).not.toContain('new_pay')
  })

  test('who may read a secured column has it, and what it may hide behind a mask is not searched by', async () => {
    const w = dynamicsWorld(apps, table(secret, rows))
    await w.world.do('dynamics', 'secure', { field: 'new_thing.new_pay', person: 'victor' })
    const { log, fetch: by } = listening()
    expect((await ask(of(w.another({ fetch: by })), 'select sum(new_pay) from new_thing where new_pay > 500')).rows).toEqual([['900.0000']])
    expect(queries(log)).toEqual(['new_things?$apply=filter(new_pay gt 500)/aggregate(new_pay with sum as nx0)'])
    const masked = listening((address, answer) => (address.includes('AttributePrivileges') ? again(answer, (body) => ({ ...body, AttributePrivileges: body.AttributePrivileges.map((one: object) => ({ ...one, CanReadUnmasked: 0 })) })) : answer))
    expect((await ask(of(w.another({ fetch: masked.fetch })), 'select sum(new_pay) from new_thing where new_pay > 500')).rows).toEqual([['900.0000']])
    expect(queries(masked.log).join('\n')).not.toMatch(/filter|apply|orderby/)
  })

  test('with the sign-in of a person, only what this person sees is counted, added up and shown', async () => {
    const w = dynamicsWorld(apps, table({ new_n: { type: 'Integer' } }, Array.from({ length: 30 }, (_, at) => ({ new_n: at }))))
    const mine = async (person: string) => (await ask(of(w.another({ person })), 'select count(*), sum(new_n), max(new_n) from new_thing')).rows
    expect(await mine('mia')).toEqual([['30', '435', '29']])
    await w.world.do('dynamics', 'role', { person: 'mia', table: 'new_thing', reads: 'own' })
    expect(await mine('mia')).toEqual([['0', null, null]])
    expect((await ask(of(w.another({ person: 'mia' })), 'select new_n from new_thing order by new_n desc limit 3')).rows).toEqual([])
    expect(await mine('olivia')).toEqual([['30', '435', '29']])
  })

  test('that an account only reads is shown by the rights of its roles, for a person and for a program', async () => {
    const w = dynamicsWorld(apps)
    const report = (person: string | null) => of(w.another({ person })).inspect(signal)
    expect(await report('victor')).toEqual({ version: 'Dynamics 365 (Web API v9.2)', refusal: null, canChange: null, warnings: [] })
    expect((await report('mia')).canChange).toBe('create, edit, delete, give away, share records of incident')
    expect((await report(null)).canChange).toBe('create, edit, delete, give away, share records of incident')
    await w.world.do('dynamics', 'role', { person: 'app', writes: false })
    expect((await report(null)).canChange).toBeNull()
    // where nothing says what it may do, nobody takes it for one that only reads
    const silent = listening((address, answer) => (address.includes('RetrieveUserPrivileges') ? Response.json({ error: { code: '0x80040220', message: 'missing prvReadRole' } }, { status: 403 }) : answer))
    expect((await of(w.another({ fetch: silent.fetch })).inspect(signal))).toMatchObject({ isUnproven: true, warnings: [expect.stringContaining('does not say what this account may do')] })
    const none = listening((address, answer) => (address.includes('RetrieveUserPrivileges') ? again(answer, (body) => ({ ...body, RolePrivileges: [] })) : answer))
    expect((await of(w.another({ fetch: none.fetch })).inspect(signal)).refusal).toBe('The account may not read any table of Dynamics 365. Give its user a role that reads.')
  })

  test('somebody without a user there, and a program whose user was taken away, are told so', async () => {
    const w = dynamicsWorld(apps)
    await w.world.do('dynamics', 'app_user', { on: false })
    for (const person of ['grace', null]) {
      const { code, message } = await no(ask(of(w.another({ person })), 'select count(*) from account'))
      expect([person, code, message]).toEqual([person, 'no_access', 'The account is no user of this Dynamics 365. Its administrator has to add it, and to give it a role that reads.'])
    }
    const { code, message } = await no(ask(of(w.another({ token: async () => 'ended' })), 'select count(*) from account'))
    expect([code, message]).toEqual(['no_login', 'Dynamics 365 does not take the sign-in of this connection any more.'])
  })
})

describe('the limits of Dynamics', () => {
  const many = (count: number, more: Record<string, unknown> = {}) => table({ new_n: { type: 'Integer' }, new_kind: { type: 'Picklist', choices: { 1: 'A', 2: 'B' } } }, Array.from({ length: count }, (_, at) => ({ new_thingid: guid(at), new_n: at, new_kind: 1 + (at % 2), createdon: new Date(Date.UTC(2026, 0, 1, 0, at)).toISOString() })), {}, more)

  test('7,100 records are two pages, and none is there twice', async () => {
    const { log, fetch: by } = listening()
    const w = dynamicsWorld(apps, many(7_100))
    const { rows, used } = await ask(of(w.another({ fetch: by })), 'select new_n from new_thing')
    expect([new Set(rows.map(([n]) => n)).size, rows.length, used!.calls]).toEqual([5_000, 5_000, log.length])
    expect((await ask(of(w.another()), 'select new_n from new_thing', {}, 10_000)).rows).toHaveLength(7_100)
    log.length = 0
    expect((await ask(of(w.another({ fetch: by })), 'select count(distinct new_n % 7000) from new_thing')).rows).toEqual([['7000']])
    // it has more groups than one answer holds
    expect(queries(log)).toEqual(['new_things?$apply=groupby((new_n))', 'new_things?$select=new_thingid&$count=true', 'new_things?$apply=aggregate($count as nx0)', 'new_things?$select=new_n', 'new_things?$select=new_n&$skiptoken=…'])
  })

  test('a list that grows while it is read has each record once', async () => {
    const w = dynamicsWorld(apps, many(900))
    let made = 0
    const { fetch: by } = listening(async (address, answer) => {
      if (/\$select=new_thingid,new_n/.test(address)) for (let at = 0; at < 10; at++, made++) await w.world.do('dynamics', 'make', { table: 'new_thing', fields: { new_n: 10_000 + made } })
      return answer
    })
    const small = (async (input: string, init: RequestInit) => by(input, { ...init, headers: { ...(init.headers as Record<string, string>), prefer: 'odata.maxpagesize=100' } })) as unknown as typeof fetch
    const { rows } = await ask(of(w.another({ fetch: small })), 'select new_thingid, new_n from new_thing')
    expect(made).toBeGreaterThan(50)
    expect(new Set(rows.map(([id]) => id)).size).toBe(rows.length)
    expect(rows.filter(([, n]) => Number(n) < 10_000)).toHaveLength(900)
  })

  test('more records than one question may have are counted and not read, and a sum of them is asked for', async () => {
    const { log, fetch: by } = listening()
    const w = dynamicsWorld(apps, many(10_001))
    const failure = await no(ask(of(w.another({ fetch: by })), 'select new_n from new_thing'.replace('new_n', 'distinct new_n % 3')))
    expect([failure.code, failure.message]).toEqual(['needs_calls', 'This question needs 10,001 records of Dynamics 365, most of them of "new_thing", and the connection allows 10,000 for one question. It was not asked. Say more in WHERE, such as a shorter time, or ask for a sum in place of each record.'])
    expect(queries(log)).toEqual(['new_things?$apply=groupby((new_n))', 'new_things?$select=new_thingid&$count=true', 'new_things?$apply=aggregate($count as nx0)'])
    log.length = 0
    expect((await ask(of(w.another({ fetch: by })), 'select new_kind, count(*), sum(new_n), avg(new_n) from new_thing group by 1 order by 1')).rows).toEqual([['1', '5001', '25005000', '5000'], ['2', '5000', '25000000', '5000']].map((row) => row))
    // how many of them have a number at all is a second question
    expect(queries(log)).toEqual(['new_things?$apply=groupby((new_kind),aggregate($count as nx0,new_n with sum as nx1))', 'new_things?$apply=filter(new_n ne null)/groupby((new_kind),aggregate($count as nx0))'])
    expect((await ask(of(w.another()), 'select new_n from new_thing order by new_n desc limit 2')).rows).toEqual([['10000'], ['9999']])
  })

  test('more records than it adds up at once are added up in parts, each of them once', async () => {
    const w = dynamicsWorld(apps, many(10_001, { most_added: 2_000 }))
    // as if each of them were 25 records
    const { log, fetch: by } = listening((address, answer) => (address.includes('RetrieveTotalRecordCount') ? again(answer, (body) => ({ ...body, EntityRecordCountCollection: { ...body.EntityRecordCountCollection, Values: [250_025] } })) : answer))
    const { rows, used } = await ask(of(w.another({ fetch: by })), 'select new_kind, count(*), sum(new_n), min(new_n), max(new_n) from new_thing where new_n >= 1 group by 1 order by 1')
    expect(rows).toEqual([['1', '5000', '25005000', '2', '10000'], ['2', '5000', '25000000', '1', '9999']])
    expect(used!.calls).toBe(log.length)
    expect(log.length).toBeLessThanOrEqual(20)
    // the first part has no beginning, and the last one no end
    const parts = queries(log).filter((one) => one.includes('createdon ') && one.includes('$apply'))
    expect(parts.filter((one) => one.includes('createdon eq null')).every((one) => !one.includes('createdon ge'))).toBe(true)
    expect(parts.some((one) => one.includes('createdon ge') && !one.includes('createdon lt'))).toBe(true)
    // all at the same moment: there is no part that is small enough
    const same = dynamicsWorld(apps, table({ new_n: { type: 'Integer' } }, Array.from({ length: 300 }, () => ({ new_n: 1, createdon: '2026-05-05T10:00:00Z' })), {}, { most_added: 100 }))
    expect((await ask(of(same.app), 'select count(*), sum(new_n) from new_thing')).rows).toEqual([['300', '300']])
  })

  test('amounts in several currencies are never one sum without a word, and by currency each has its own', async () => {
    const euro = uuidOf('dynamics/transactioncurrency/EUR')
    const dollar = uuidOf('dynamics/transactioncurrency/USD')
    const start = (currencies: string[]) => table({ new_worth: { type: 'Money' }, new_worth_base: { type: 'Money' }, transactioncurrencyid: { type: 'Lookup', to: 'transactioncurrency' } }, [[10, 10, euro], [20, 10, dollar], [6, 6, euro]].map(([new_worth, new_worth_base, transactioncurrencyid]) => ({ new_worth, new_worth_base, transactioncurrencyid })), {}, { currencies })
    const { log, fetch: by } = listening()
    const session = of(dynamicsWorld(apps, start(['USD'])).another({ fetch: by }))
    expect((await ask(session, 'select transactioncurrencyid, sum(new_worth) from new_thing group by 1 order by 2')).rows).toEqual([[euro, '16.0000'], [dollar, '20.0000']])
    expect((await ask(session, 'select sum(new_worth_base) from new_thing')).rows).toEqual([['26.0000']])
    expect(queries(log)).toEqual(['new_things?$apply=groupby((_transactioncurrencyid_value),aggregate(new_worth with sum as nx0))', 'new_things?$apply=aggregate(new_worth_base with sum as nx0)'])
    log.length = 0
    // what Dynamics does with both in one sum, no document says: the records are read
    expect((await ask(session, 'select sum(new_worth) from new_thing')).rows).toEqual([['36.0000']])
    expect(queries(log).join()).not.toContain('$apply')
  })

  test('a large table beside a small one is asked for by the keys of the small one', async () => {
    const people = Array.from({ length: 700 }, (_, at) => guid(`person ${at}`))
    const w = dynamicsWorld(apps, { dynamics: { tables: {
      new_person: { columns: { new_name: {}, new_group: { type: 'Integer' } }, rows: people.map((id, at) => ({ new_personid: id, new_name: `P${at}`, new_group: at % 7 })) },
      new_visit: { columns: { new_who: { type: 'Lookup', to: 'new_person' }, new_n: { type: 'Integer' } }, rows: Array.from({ length: 14_000 }, (_, at) => ({ new_who: people[at % 700], new_n: at })) },
    } } })
    const { log, fetch: by } = listening()
    const { rows } = await ask(of(w.another({ fetch: by })), 'select p.new_name, v.new_n from new_visit v join new_person p on p.new_personid = v.new_who where p.new_group = 3 and v.new_n % 2 = 0')
    expect(rows).toHaveLength(1_000)
    expect(queries(log).filter((one) => one.includes("Microsoft.Dynamics.CRM.In(PropertyName='new_who',PropertyValues=["))).toHaveLength(2)
    expect(Math.max(...log.map((one) => encodeURI(one).length))).toBeLessThan(31_000)
  })

  test('"too many calls" in the middle passes, one that stays away is told, and a sum that it refuses is worked out here', async () => {
    const w = dynamicsWorld(apps, many(40))
    let calls = 0
    const { fetch: by } = listening((_, answer) => (++calls === 5 ? Response.json({ error: { code: '0x80072322', message: 'Number of requests exceeded the limit of 6000' } }, { status: 429, headers: { 'retry-after': '1' } }) : answer))
    const { rows, used } = await ask(of(w.another({ fetch: by })), 'select count(*) from new_thing')
    expect([rows, used!.calls]).toEqual([[['40']], calls])
    const { fetch: away } = listening((address, answer) => (address.includes('/new_things?') ? new Response('<html>oh</html>', { status: 500 }) : answer))
    const failure = await no(ask(of(w.another({ fetch: away })), 'select count(*) from new_thing'))
    expect([failure.code, failure.message]).toEqual(['bad_query', 'Dynamics 365 did not take the question (HTTP 500).'])
    const { fetch: refuses } = listening((address, answer) => (address.includes('$apply') ? Response.json({ error: { code: '0x80060888', message: 'The query is not supported' } }, { status: 400 }) : answer))
    expect((await ask(of(w.another({ fetch: refuses })), 'select count(*), sum(new_n) from new_thing')).rows).toEqual([['40', '780']])
  })

  test('a source that lies: an address elsewhere is never called, the same page again and again ends, and a group under another name is no empty one', async () => {
    const w = dynamicsWorld(apps, many(5_200))
    const links = (next: (link: string) => unknown) => listening((address, answer) => (/new_things\?\$select=new_n/.test(address) ? again(answer, (body) => ({ ...body, '@odata.nextLink': next(body['@odata.nextLink'] ?? '') })) : answer))
    // another host gets no call and no token: only what stands behind it is used
    const other = links((link) => (link === '' ? undefined : link.replace(/^https:\/\/[^/]+/, 'https://evil.example.test')))
    expect((await ask(of(w.another({ fetch: other.fetch })), 'select new_n from new_thing where new_n < 9999', {}, 9_000)).rows).toHaveLength(5_200)
    expect(other.log.filter((one) => one.includes('evil'))).toEqual([])
    for (const link of ['https://evil.example.test/steal?$skiptoken=1', '/api/data/v9.2/new_things/%2e%2e/accounts?$skiptoken=1', '/api/data/v9.2/accounts?$skiptoken=1', '/api/data/v9.2/new_things?$select=new_n', 7, {}]) expect([link, (await no(ask(of(w.another({ fetch: links(() => link).fetch })), 'select new_n from new_thing where new_n < 9999', {}, 9_000))).code]).toEqual([link, 'bad_answer'])
    const same = links(() => 'https://x/api/data/v9.2/new_things?$skiptoken=%3Ccookie%3E')
    const failure = await no(ask(of(w.another({ fetch: (async (input: string, init: RequestInit) => same.fetch(input.replace(/new_things\?\$skiptoken=.*$/, 'new_things?$select=new_n&$top=1'), init)) as never })), 'select new_n from new_thing where new_n < 9999', {}, 9_000))
    expect([failure.code, failure.message]).toEqual(['bad_answer', 'Dynamics 365 gives the same records of "new_thing" again and again.'])
    const renamed = listening((address, answer) => (address.includes('groupby') ? again(answer, (body) => ({ ...body, value: body.value.map(({ new_kind: kind, ...one }: Record<string, unknown>) => ({ ...one, thing_kind: kind })) })) : answer))
    expect((await ask(of(w.another({ fetch: renamed.fetch })), 'select new_kind, count(*) from new_thing group by 1 order by 1')).rows).toEqual([['1', '2600'], ['2', '2600']])
    for (const count of [-1, 1.5, 'many', null]) expect([count, (await no(ask(of(w.another({ fetch: listening((address, answer) => (address.includes('$count=true') ? again(answer, (body) => ({ ...body, '@odata.count': count })) : answer)).fetch })), 'select distinct new_n % 2 from new_thing'))).code]).toEqual([count, 'bad_answer'])
  })

  test('an answer in another form is none, and no value of the question is in what goes wrong', async () => {
    const w = dynamicsWorld(apps, many(12))
    const answers = (body: unknown, status = 200) => listening((address, answer) => (address.includes('/new_things?') ? Response.json(body, { status }) : answer)).fetch
    const failure = async (body: unknown, status = 200, sql = 'select new_n from new_thing limit 3') => no(ask(of(w.another({ fetch: answers(body, status) })), sql))
    for (const body of [{}, { value: 'x' }, { value: [null] }, [], { value: [{ new_kind: 1 }] }, { value: [{ new_n: 'many' }] }]) expect([JSON.stringify(body), (await failure(body)).code]).toEqual([JSON.stringify(body), expect.stringMatching(/^(?:bad_answer|no_column)$/)])
    const page = listening((address, answer) => (address.includes('/new_things?') ? new Response('<!DOCTYPE html><title>Sign in</title>', { headers: { 'content-type': 'text/html' } }) : answer))
    expect((await no(ask(of(w.another({ fetch: page.fetch })), 'select new_n from new_thing limit 3'))).message).toBe('Dynamics 365 answers with a page for people. Its address ends in ".dynamics.com", and nothing stands behind it.')
    for (const [status, code, message] of [[400, '0x80060888', "Syntax error at position 9 in 'new_name eq <b>Kim Kunde</b>'"], [403, '0x80095ffe', 'Kim Kunde'], [400, '0x80044151', 'Kim Kunde'], [404, '0x80060888', "Resource not found for the segment 'Kim Kunde'."], [400, '<script>', 'Kim Kunde']] as const) {
      const one = await failure({ error: { code, message } }, status)
      expect([code, one.message]).toEqual([code, expect.not.stringMatching(/Kim|<|position/)])
    }
    expect((await failure({ error: { code: '0x80044151', message: 'SQL timeout expired' } }, 400)).code).toBe('timeout')
  })
})
