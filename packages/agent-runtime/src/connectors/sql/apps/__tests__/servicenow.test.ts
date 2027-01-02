import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { type FakeBusiness, startFakeBusiness } from '../../../../../../../infra/dev/fake-business.ts'
import { sysId } from '../../../../../../../infra/dev/fake-business/servicely.ts'
import { ask, differences, expectSame, NOW, refusalOf as no, sessionOf, shownRows, TRAPS, upTo, whole } from './compare.ts'
import { asked } from './duck.ts'
import { QUESTIONS } from './questions.ts'
import { company, firstOnes, inWordsOf, question } from './random-questions.ts'
import { idOf, NAMES, serviceNowWorld, startOf } from './servicenow-world.ts'

setDefaultTimeout(60_000)
const ZONE = 'Europe/Berlin'
const DIGITS = [24, 6] as const
const signal = new AbortController().signal
let business: FakeBusiness
beforeAll(async () => void (business = await startFakeBusiness({ port: 0, now: () => NOW })))
afterAll(() => business.stop())
const of = (app: ReturnType<typeof serviceNowWorld>['app'], more = {}) => sessionOf(app, { zone: ZONE, ...more })
/** The addresses of its calls, as people read them. */
const listening = (then: (address: string, answer: Response) => Response | Promise<Response> = (_, answer) => answer) => {
  const log: string[] = []
  const by = (async (input: string | URL | Request, init?: RequestInit) => {
    const address = decodeURIComponent(String(input))
    log.push(`${init?.method ?? 'GET'} ${address.replace(/^.*?(?=\/api\/now)/, '')}`)
    return then(address, await fetch(input, init))
  }) as typeof fetch
  return { log, fetch: by }
}
/** What a question was, without what is asked about the tables. */
const queries = (log: readonly string[]): string[] => log.filter((one) => !/\/sys_(?:db_object|dictionary|choice)\?/.test(one)).map((one) => one.replace(/^GET \/api\/now\/table\//, '').replace(/&sysparm_display.*?(?=&sysparm_limit)/, '').replaceAll('sysparm_', ''))
/** The same answer with other headers, or with another body. */
const again = async (answer: Response, change: { total?: string | null; body?: (body: any) => unknown }): Promise<Response> => {
  const headers = new Headers(answer.headers)
  headers.delete('content-length')
  if (change.total === null) headers.delete('x-total-count')
  else if (change.total !== undefined) headers.set('x-total-count', change.total)
  return new Response(change.body ? JSON.stringify(change.body(await answer.json())) : await answer.text(), { status: answer.status, headers })
}

describe('the small company', () => {
  const start = (times_in_queries = 'user') => { const tables = company(3, 320, idOf); return { tables, start: startOf(tables, { times_in_queries }) } }

  // it does not say in which zone it reads a time
  test.each([['utc', 'eddie.editor'], ['user', 'victor.viewer'], ['user', 'rita.requester']] as const)('28 of 28 questions have the answer that a database with the same records gives, where a time is read in the zone "%s" of %s', async (times, user) => {
    const { tables, start: begin } = start(times)
    const all = await whole(tables, ZONE, true, DIGITS)
    const w = serviceNowWorld(business, begin)
    expect(QUESTIONS).toHaveLength(28)
    const at = `TIMESTAMPTZ '${NOW.toISOString()}'`
    for (const [asks, sql] of QUESTIONS) {
      const expected = await asked(all, sql.replaceAll('current_date', `CAST(${at} AS DATE)`).replaceAll('now()', at))
      const { log, fetch: by } = listening()
      const answer = await ask(of(w.another({ fetch: by, user })), inWordsOf(sql, NAMES))
      expect([asks, shownRows(answer.rows, true, /limit 10$/.test(sql))]).toEqual([asks, shownRows(expected.rows, true, /limit 10$/.test(sql))])
      expect(answer.used!.calls!).toBe(log.length)
      expect(log.length).toBeLessThanOrEqual(20)
      expect(log.every((one) => one.startsWith('GET /api/now/table/'))).toBe(true)
    }
    // it takes no notice of what it does not understand, and there was nothing like that
    expect(w.ignored()).toEqual([])
  })

  test('a value is a value, whatever signs it has', async () => {
    const w = serviceNowWorld(business, start().start)
    for (const name of [...TRAPS, 'x^ORu_nameISNOTEMPTY', 'x^NQsys_idISNOTEMPTY', 'a,b', 'JavaScript : gs.getUserID()', 'x,javascript:gs.getUserID()', ' Lumina 3', 'Lumina 3 ', 'ISEMPTY', 'y'.repeat(6_000)]) {
      const { log, fetch: by } = listening()
      const session = of(w.another({ fetch: by }))
      expect([name, (await ask(session, 'select count(*) from u_customer where u_name = :name', { name })).rows]).toEqual([name, [['0']]])
      expect([name, (await ask(session, 'select count(*) from u_customer where u_name in (:name, :other)', { name, other: 'x' })).rows]).toEqual([name, [['0']]])
      expect([name, (await ask(session, 'select count(*) from u_customer where contains(u_name, :name)', { name })).rows]).toEqual([name, [['0']]])
      for (const one of queries(log)) expect([name, one]).toEqual([name, expect.stringMatching(/^u_customer\?query=[\s\S]*&limit=\d+(?:&fields=[\w,]+)?$/)])
      // nothing of it began another condition or a program
      expect(queries(log).filter((one) => /javascript|\^(?!ORDERBYsys_id&|ORu_name=|sys_id>)/i.test(one.replace(/u_nameISEMPTY\^(?:OR)?u_nameISNOTEMPTY&/, '')))).toEqual([])
    }
    expect(w.ignored()).toEqual([])
  })

  test('no value of a record is kept', async () => {
    const { tables, start: begin } = start()
    const w = serviceNowWorld(business, begin)
    const kept = new Map<string, unknown>()
    await ask(sessionOf(w.app, { around: { now: () => NOW, kept }, zone: ZONE }), 'select d.u_name, a.u_name, d.u_amount from u_deal d join u_customer a on a.sys_id = d.u_account')
    const inside = JSON.stringify(await Promise.all([...kept.values()].map(async (one) => Promise.all([...(one as Map<string, { table?: Promise<unknown> }>)].map(async ([key, value]) => [key, { ...value, table: await value.table }])))))
    expect(inside.length).toBeGreaterThan(500)
    for (const { rows } of tables) for (const row of rows.slice(0, 30)) for (const value of [row[0]!, row[1]!]) expect(inside).not.toContain(`"${value}"`)
    expect(inside).not.toMatch(/Lumina|Ostlicht|Tower lights/i)
  })

  test('"the ten largest" are asked for, those without a value come where the question wants them, and after an "or" nothing is missing', async () => {
    const tables = company(5, 200, idOf)
    const connection = await whole(tables, ZONE, true, DIGITS)
    const w = serviceNowWorld(business, startOf(tables))
    const { log, fetch: by } = listening()
    expectSame(await differences({ seeds: upTo(1, 80), tables, connection, app: w.another({ fetch: by }), zone: ZONE, names: NAMES, ignoresCase: true, made: firstOnes }), 75)
    expect(log.filter((one) => /ORDERBY(?:DESC)?u_/.test(one)).length).toBeGreaterThan(20)
    expect(w.ignored()).toEqual([])
  })
})

describe('what an account may not search by', () => {
  const closed = (right: string, gives: string, ...columns: string[]) => columns.map((column) => ({ table: 'u_deal', column, right, gives }))
  const tables = company(6, 200, idOf)

  test('where a condition is left out without a word, the answer is the same', async () => {
    const connection = await whole(tables, ZONE, true, DIGITS)
    const w = serviceNowWorld(business, startOf(tables, { closed_columns: [...closed('query_match', 'all', 'u_stage', 'u_seats', 'u_is_won'), ...closed('query_range', 'all', 'u_amount', 'u_closes')] }))
    for (const made of [question, firstOnes]) expectSame(await differences({ seeds: upTo(500, 60), tables, connection, app: w.another({}), zone: ZONE, names: NAMES, ignoresCase: true, made }), 50)
    expect(w.ignored().length).toBeGreaterThan(20)
  })

  test('where nothing comes back, nobody is told that there is nothing', async () => {
    const connection = await whole(tables, ZONE, true, DIGITS)
    const w = serviceNowWorld(business, startOf(tables, { closed_columns: [...closed('query_match', 'none', 'u_stage'), ...closed('query_range', 'none', 'u_amount')] }))
    const { asked: count, different } = await differences({ seeds: upTo(700, 100), tables, connection, app: w.another({}), zone: ZONE, names: NAMES, ignoresCase: true })
    expect([count > 50, different.length > 3]).toEqual([true, true])
    for (const { ours } of different) expect(ours).toMatch(/^SqlFailure: The account may not search "u_deal" by "(?:u_stage|u_amount)" in ServiceNow/)
    const failure = await no(ask(of(w.another({})), "select count(*) from u_deal where u_stage = 'Won'"))
    expect([failure.code, failure.message]).toEqual(['no_access', 'The account may not search "u_deal" by "u_stage" in ServiceNow: a condition that holds for every record finds none either. So nobody knows whether there is such a record. The role of the account needs the right "query_match" for this column.'])
    // an order that gives nothing: every record is read, and the order is made here
    expect((await ask(of(w.another({})), 'select u_amount from u_deal where u_amount is not null order by u_amount desc limit 1')).rows).toEqual((await asked(connection, 'select max(Amount) from Opportunity')).rows)
  })

  test('without the right to sort by sys_id no page can follow, and this is said', async () => {
    for (const gives of ['all', 'none']) {
      const w = serviceNowWorld(business, { own_tables: { u_thing: { fields: { u_at: { type: 'integer' } }, records: Array.from({ length: 2_300 }, (_, at) => ({ u_at: String(at) })) } }, closed_columns: [{ table: 'u_thing', column: 'sys_id', right: 'query_range', gives }] })
      const { code } = await no(ask(of(w.app), 'select count(*) from u_thing'))
      expect([gives, code]).toEqual([gives, gives === 'none' ? 'no_access' : 'bad_answer'])
    }
  })
})

describe('what an account may see', () => {
  test('with the sign-in of a person, only what this person sees is counted, added up and shown, and that something is left out is said', async () => {
    const w = serviceNowWorld(business)
    const count = async (user: 'olivia.owner' | 'mia.member') => ask(of(w.another({ user })), 'select count(*) as n, count(distinct caller_id) as callers from incident')
    const [all, mine] = [await count('olivia.owner'), await count('mia.member')]
    expect([all.rows, mine.rows]).toEqual([[['12', '3']], [['5', '1']]])
    expect(all.notes).toEqual(['ServiceNow was asked 5 times and gave 12 rows for this answer.'])
    expect(mine.notes).toEqual(['ServiceNow was asked 5 times and gave 5 rows for this answer.', 'ServiceNow left out records of "incident" that the account may not read.'])
    expect((await ask(of(w.another({ user: 'mia.member' })), 'select number from incident order by opened_at desc limit 20')).rows).toHaveLength(5)
  })

  test('a page on which the account may read nothing is not the end', async () => {
    const rows = Array.from({ length: 900 }, (_, at) => ({ sys_id: String(at).padStart(32, '0'), caller_id: at < 880 ? 'rita.requester' : 'mia.member', short_description: `${at}` }))
    const w = serviceNowWorld(business, { incident: rows })
    const { log, fetch: by } = listening()
    const { rows: seen } = await ask(of(w.another({ user: 'mia.member', fetch: by })), 'select short_description from incident limit 10')
    expect(seen.map(([text]) => Number(text)).every((at) => at >= 880)).toBe(true)
    expect(seen).toHaveLength(10)
    expect(queries(log).map((one) => one.replace(/&fields.*$/, ''))).toEqual(['incident?query=ORDERBYsys_id&limit=10', 'incident?query=ORDERBYsys_id&limit=40&offset=10', 'incident?query=ORDERBYsys_id&limit=160&offset=50', 'incident?query=ORDERBYsys_id&limit=640&offset=210', 'incident?query=ORDERBYsys_id&limit=2000&offset=850'])
  })

  test('a field that the account may not read is no empty one: not in an answer, a condition, an order, a sum or under another name', async () => {
    const w = serviceNowWorld(business)
    const app = () => of(w.another({ user: 'mia.member' }))
    for (const sql of ['select mobile_phone from sys_user', "select name from sys_user where mobile_phone like '+00%'", 'select name from sys_user order by mobile_phone limit 3', 'select count(mobile_phone) from sys_user', 'select max(x.p) from (select mobile_phone as p from sys_user) x', 'select u.name from sys_user u join incident i on i.caller_id = u.sys_id where length(u.mobile_phone) > 3']) {
      const { code, message } = await no(ask(app(), sql))
      expect([sql, code, message]).toEqual([sql, 'no_column', 'The account may not read "mobile_phone" of "sys_user" in ServiceNow, or not in every record. Leave it out of the question.'])
    }
    expect((await ask(of(w.another({ user: 'olivia.owner' })), "select count(*) from sys_user where mobile_phone like '+00%'")).rows).toEqual([['7']])
    // what people write about a record is no field of it, and a name that nobody has is not asked for
    for (const name of ['work_notes', 'comments', 'salary', 'caller_id.name']) expect([name, (await no(ask(app(), `select "${name}" from incident`))).code]).toEqual([name, 'no_column'])
    expect(w.ignored()).toEqual([])
  })

  test('that an account only reads is shown by its role', async () => {
    const w = serviceNowWorld(business)
    const report = (user: 'victor.viewer' | 'olivia.owner' | 'adam.admin' | 'mia.member') => of(w.another({ user })).inspect(signal)
    expect(await report('victor.viewer')).toEqual({ version: 'ServiceNow (Table API)', refusal: null, canChange: null, warnings: [] })
    expect((await report('olivia.owner')).canChange).toBe('with the roles itil, because it does not have the role snc_read_only')
    expect((await report('adam.admin')).canChange).toBe('with the roles admin, because it does not have the role snc_read_only')
    // one without a role can make an incident all the same
    const { canChange, isUnproven, warnings } = await report('mia.member')
    expect([canChange, isUnproven, warnings]).toEqual([null, true, ['ServiceNow does not say which roles this account has, so nobody can tell whether it may change something. Nothing of this connection can send a change. Give the account the role snc_read_only.']])
    // and the roles of others are not taken for its own
    const { fetch: by } = listening(async (address, answer) => (address.includes('sys_user_has_role') ? again(answer, { body: () => ({ result: [{ user: 'a', 'role.name': 'snc_read_only' }, { user: 'b', 'role.name': 'itil' }] }) }) : answer))
    expect((await of(w.another({ fetch: by })).inspect(signal)).isUnproven).toBe(true)
  })
})

describe('what ServiceNow says about its tables', () => {
  test('a table has the fields of those that it extends, with the words that people see', async () => {
    const { app } = serviceNowWorld(business)
    const table = (await app.object({ schema: null, name: 'INCIDENT' }, signal))!
    expect([table.schema, table.name, table.about, table.key]).toEqual(['servicenow', 'incident', 'Incident. Not in it: what people wrote under Additional comments, Work notes.', ['sys_id']])
    const field = (name: string): Record<string, unknown> => { const { glide: _, ...one } = table.fields.find((each) => each.name === name) as unknown as Record<string, unknown>; return one }
    expect(field('short_description')).toEqual({ name: 'short_description', type: 'text', said: 'string(160)', about: 'Short description.' })
    expect(field('caller_id')).toEqual({ name: 'caller_id', type: 'text', said: 'reference(sys_user)', about: 'Caller.', keepsCase: true, to: [{ table: 'sys_user', field: 'sys_id' }] })
    expect(field('state')).toEqual({ name: 'state', type: 'whole', said: 'integer', about: 'State. Shown to people as: 1 (New), 2 (In Progress), 3 (On Hold), 6 (Resolved), 7 (Closed), 8 (Canceled).', choices: ['1', '2', '3', '6', '7', '8'] })
    expect(field('opened_at')).toMatchObject({ type: 'moment' })
    expect(field('active')).toMatchObject({ type: 'yes_no' })
    expect(table.fields.filter(({ name }) => name === 'comments' || name === 'work_notes')).toEqual([])
    for (const name of ['nothing', 'incident^ORname=task', '../sys_user', 'a b', '']) expect([name, await app.object({ schema: null, name }, signal)]).toEqual([name, null])
    expect(await app.object({ schema: 'salesforce', name: 'incident' }, signal)).toBeNull()
  })

  test('the list has the tables of the company and not those of the program', async () => {
    const { app } = serviceNowWorld(business, { own_tables: { u_customer: { label: 'Customer' } } })
    expect(await app.objects(signal)).toEqual([['incident', 'Incident'], ['kb_knowledge', 'Knowledge'], ['sc_request', 'Request'], ['sys_user', 'User'], ['sys_user_group', 'Group'], ['sysapproval_approver', 'Approval'], ['task', 'Task'], ['u_customer', 'Customer']].map(([name, about]) => ({ schema: 'servicenow', name: name!, about: about! })))
  })

  test('an exchange rate keeps all digits that its field has, and what a question works out with it is not rounded before', async () => {
    const fields = { u_plain: { type: 'decimal' }, u_rate: { type: 'decimal', attributes: 'edge_encryption_enabled=true, scale=9' }, u_long: { type: 'decimal', attributes: 'scale=40' }, u_strange: { type: 'decimal', attributes: 'scale=,no_scale=9' } }
    const { app } = serviceNowWorld(business, { own_tables: { u_bill: { label: 'Bill', fields, records: [{ u_plain: '5643120.25', u_rate: '0.006134969' }, { u_plain: '-0.123456', u_rate: '-163.5' }] } } })
    const known = (await app.object({ schema: null, name: 'u_bill' }, signal))!.fields
    expect(Object.fromEntries(known.flatMap(({ name, digits }) => (digits ? [[name, digits]] : [])))).toEqual({ u_plain: [24, 6], u_rate: [27, 9], u_long: [33, 15], u_strange: [24, 6] })
    expect((await ask(of(app), 'select u_rate, u_plain * u_rate as euros from u_bill order by u_rate desc')).rows).toEqual([['0.006134969', '34620.367797022250000'], ['-163.500000000', '20.185056000000000']])
    for (const [where, count] of [['u_rate = 0.006134969', 1], ['u_rate < 0.006135', 2], ['u_rate > 0.006134968', 1]] as const) expect([where, (await ask(of(app), `select count(*) from u_bill where ${where}`)).rows]).toEqual([where, [[String(count)]]])
  })

  test('durations, amounts, secrets, lists and times of a day', async () => {
    const fields = { u_took: { type: 'glide_duration' }, u_cost: { type: 'currency' }, u_secret: { type: 'password2' }, u_watchers: { type: 'glide_list' }, u_opens: { type: 'glide_time' }, u_share: { type: 'float' }, u_kind: { choices: { a: 'Large', b: 'Small, or none' } } }
    const w = serviceNowWorld(business, { own_tables: { u_thing: { label: 'Thing', fields, records: [
      { u_took: '1970-01-02 00:16:40', u_cost: '12.5', u_secret: 'made-up', u_watchers: 'a,b', u_opens: '1970-01-01 08:05:09', u_share: '0.1', u_kind: 'a' }, { u_took: '1970-01-01 00:00:20', u_cost: '-3' },
    ] } } })
    const session = of(w.app)
    expect((await ask(session, 'select u_took, u_cost, u_watchers, u_opens, u_share, u_kind from u_thing order by u_took desc')).rows).toEqual([['87400', '12.500000', 'a,b', '08:05:09', '0.1', 'a'], ['20', '-3.000000', null, null, null, null]])
    for (const [where, count] of [['u_took > 60', 1], ['u_cost < 0', 1], ['u_cost = 12.5', 1], ["u_opens = TIME '08:05:09'", 1], ['u_share > 0.05', 1], ["u_kind = 'A'", 1], ["u_kind <> 'b'", 1], ['u_took = 99999999999', 0]] as const) expect([where, (await ask(session, `select count(*) from u_thing where ${where}`)).rows]).toEqual([where, [[String(count)]]])
    expect((await ask(session, 'select avg(u_took) from u_thing')).rows).toEqual([['43710']])
    const { fields: known } = (await w.app.object({ schema: null, name: 'u_thing' }, signal))!
    expect(known.map(({ name }) => name)).not.toContain('u_secret')
    expect(known.filter(({ name }) => name === 'u_took' || name === 'u_cost').map(({ about }) => about)).toEqual(['In the currency of the account that asks, as ServiceNow works it out.', 'In seconds.'])
  })

  test('a table that extends one that extends another has the fields of them all, and a field that is no longer used is none', async () => {
    const w = serviceNowWorld(business, { own_tables: {
      u_thing: { fields: { u_a: { label: 'Above' } } }, u_lamp: { extends: 'u_thing', fields: { u_b: {} } }, u_tower: { extends: 'u_lamp', fields: { u_c: {} } }, u_high: { extends: 'u_tower', fields: { u_d: {} } }, u_higher: { extends: 'u_high', fields: { u_e: {}, u_old: {} }, records: [{ u_a: '1', u_e: '5' }] },
    } })
    const { log, fetch: by } = listening(async (address, answer) => (address.includes('sys_dictionary') ? again(answer, { body: ({ result }) => ({ result: result.map((row: Record<string, string>) => (row.element === 'u_old' ? { ...row, active: 'false' } : row)) }) }) : answer))
    const names = (await w.another({ fetch: by }).object({ schema: null, name: 'u_higher' }, signal))!.fields.map(({ name }) => name)
    expect(names.filter((name) => name.startsWith('u_')).sort()).toEqual(['u_a', 'u_b', 'u_c', 'u_d', 'u_e'])
    // two questions about five tables, one about their fields and one about their choices
    expect(log).toHaveLength(4)
  })

  test('without the right to read what the fields are, nothing is asked, and the sentence says why', async () => {
    const w = serviceNowWorld(business)
    const { fetch: by } = listening((address, answer) => (address.includes('/sys_dictionary?') ? again(answer, { total: '0', body: () => ({ result: [] }) }) : answer))
    const failure = await no(ask(of(w.another({ fetch: by })), 'select count(*) from incident'))
    expect([failure.code, failure.message]).toEqual(['no_access', 'The account may not read which fields "incident" has ("sys_dictionary"). Without them ServiceNow would take no notice of a wrong name, so nothing was asked.'])
    // the words that people see are not needed for a question
    const { fetch: silent } = listening((address, answer) => (address.includes('/sys_choice?') ? Response.json({ error: { message: 'User Not Authorized' }, status: 'failure' }, { status: 403 }) : answer))
    expect((await ask(of(w.another({ fetch: silent })), 'select count(*) from incident')).rows).toEqual([['12']])
    const { fetch: none } = listening((address, answer) => (address.includes('/sys_db_object?') ? again(answer, { total: '0', body: () => ({ result: [] }) }) : answer))
    expect((await of(w.another({ fetch: none })).inspect(signal)).refusal).toBe('The account may not read which tables there are ("sys_db_object"). Give its role the right to read "sys_db_object" and "sys_dictionary".')
  })
})

describe('the limits of ServiceNow', () => {
  const many = (count: number, fields: Record<string, unknown> = {}) => ({ own_tables: { u_thing: { fields: { u_at: { type: 'integer' }, u_kind: {}, ...fields }, records: Array.from({ length: count }, (_, at) => ({ sys_id: sysId(`thing ${at}`), u_at: String(at), u_kind: ['Won', 'Lost'][at % 2] })) } } })

  test('3,391 records are two pages and one call that counts them, and none is there twice', async () => {
    const { log, fetch: by } = listening()
    const w = serviceNowWorld(business, many(3_391))
    const { rows } = await ask(of(w.another({ fetch: by })), 'select sys_id from u_thing')
    expect([new Set(rows.map(([id]) => id)).size, rows.length]).toEqual([3_391, 3_391])
    expect(queries(log)).toEqual(['u_thing?query=&limit=1&fields=sys_id', 'u_thing?query=ORDERBYsys_id&limit=2000&fields=sys_id', expect.stringMatching(/^u_thing\?query=sys_id>[0-9a-f]{32}\^ORDERBYsys_id&limit=2000&fields=sys_id$/)])
  })

  test('a list that grows while it is read has each record once', async () => {
    const w = serviceNowWorld(business, { incident: Array.from({ length: 900 }, (_, at) => ({ sys_id: sysId(`one ${at}`), short_description: 'x' })) })
    let made = 0
    const headers = { authorization: `Basic ${Buffer.from('adam.admin:made-up-servicely-adam-password').toString('base64')}`, 'content-type': 'application/json' }
    const { log, fetch: by } = listening(async (address, answer) => {
      // a server that gives 200 at once, and somebody who makes ten more each time
      if (!address.includes('ORDERBYsys_id') || address.includes('/sys_')) return answer
      for (let at = 0; at < 10; at++, made++) await fetch(`${w.world.urls.servicely}/api/now/table/incident`, { method: 'POST', headers, body: '{"short_description":"new"}' })
      return answer
    })
    const small = (async (input: string, init: RequestInit) => by(input.replace('sysparm_limit=2000', 'sysparm_limit=200'), init)) as unknown as typeof fetch
    const { rows } = await ask(of(w.another({ fetch: small })), 'select sys_id, short_description from incident')
    expect(made).toBeGreaterThan(5)
    expect(new Set(rows.map(([id]) => id)).size).toBe(rows.length)
    expect(log.length).toBeLessThanOrEqual(20)
  })

  test('more records than one question may have are counted and not read, and a sum is no way around it', async () => {
    const { log, fetch: by } = listening()
    const w = serviceNowWorld(business, many(10_001))
    const failure = await no(ask(of(w.another({ fetch: by })), 'select u_kind, count(*) from u_thing group by 1'))
    expect([failure.code, failure.message]).toEqual(['needs_calls', 'This question needs 10,001 records of ServiceNow, most of them of "u_thing", and the connection allows 10,000 for one question. It was not asked. Say more in WHERE, such as a shorter time.'])
    expect(queries(log)).toEqual(['u_thing?query=&limit=1&fields=sys_id'])
    expect((await ask(of(w.another({})), 'select u_kind, count(*) from u_thing where u_at < 10000 group by 1 order by 1')).rows).toEqual([['Lost', '5000'], ['Won', '5000']])
    expect((await ask(of(w.another({})), 'select u_at from u_thing order by u_at desc limit 2')).rows).toEqual([['10000'], ['9999']])
  })

  test('a table with 800 fields: those of the question are asked for, and with all of them the address is not too long', async () => {
    const w = serviceNowWorld(business, many(30, Object.fromEntries(Array.from({ length: 800 }, (_, at) => [`u_more_of_the_company_${at}`, {}]))))
    expect((await ask(of(w.app), 'select u_at, u_more_of_the_company_799 from u_thing where u_more_of_the_company_12 is null')).rows).toHaveLength(30)
    const { log, fetch: by } = listening()
    const { rows, columns } = await ask(of(w.another({ fetch: by })), 'select * from u_thing')
    expect([rows.length, columns.length]).toEqual([30, 808])
    expect(Math.max(...log.map((one) => one.length))).toBeLessThan(2_000)
  })

  test('"too many calls" in the middle passes, and a service that stays away is told', async () => {
    const w = serviceNowWorld(business)
    let calls = 0
    const { fetch: by } = listening((_, answer) => (++calls === 4 ? Response.json({ error: { message: 'Rate limit exceeded' }, status: 'failure' }, { status: 429, headers: { 'retry-after': '1' } }) : answer))
    const { rows, used } = await ask(of(w.another({ fetch: by })), 'select count(*) from incident')
    expect([rows, used!.calls]).toEqual([[['12']], 6])
    const { fetch: away } = listening((address, answer) => (address.includes('/incident?') ? new Response('<html>oh</html>', { status: 500 }) : answer))
    const failure = await no(ask(of(w.another({ fetch: away })), 'select count(*) from incident'))
    expect([failure.code, failure.message]).toEqual(['bad_query', 'ServiceNow did not take the question (HTTP 500).'])
  })

  test('an account that is locked ends the question, and a page for people is no answer', async () => {
    const w = serviceNowWorld(business)
    const wrong = await no(ask(of(w.another({ password: 'wrong' })), 'select count(*) from incident'))
    expect([wrong.code, wrong.message]).toEqual(['no_login', 'ServiceNow does not take the sign-in of this connection any more.'])
    const { fetch: by } = listening((_, answer) => (answer.ok ? new Response('<html><body>Your instance is hibernating</body></html>', { headers: { 'content-type': 'text/html' } }) : answer))
    expect((await no(ask(of(w.another({ fetch: by })), 'select count(*) from incident'))).message).toMatch(/^ServiceNow gave a page in place of an answer\./)
  })

  test('a source that lies: an address elsewhere is never called, the same page again and again ends, and a number that is none is no number', async () => {
    const w = serviceNowWorld(business, many(4_500))
    const isPage = (address: string) => address.includes('/u_thing?') && address.includes('ORDERBYsys_id')
    const linked = listening(async (address, answer) => {
      if (isPage(address)) answer.headers.set('link', '<https://evil.example.test/api/now/table/u_thing?sysparm_offset=1>;rel="next"')
      return answer
    })
    expect((await ask(of(w.another({ fetch: linked.fetch })), 'select u_at from u_thing')).rows).toHaveLength(4_500)
    expect(linked.log.filter((one) => one.includes('evil'))).toEqual([])
    let first: string | null = null
    const same = listening(async (address, answer) => { if (!isPage(address)) return answer; first ??= await answer.text(); return new Response(first, { headers: { 'x-total-count': '4500' } }) })
    const failure = await no(ask(of(w.another({ fetch: same.fetch })), 'select u_at from u_thing'))
    expect([failure.code, failure.message]).toEqual(['bad_answer', 'ServiceNow gives the same records of "u_thing" again and again.'])
    // it says that there are three, and gives more than anybody may read
    const large = serviceNowWorld(business, many(12_500))
    const few = listening((address, answer) => (address.includes('sysparm_query=&') ? again(answer, { total: '3' }) : answer))
    expect((await no(ask(of(large.another({ fetch: few.fetch })), 'select u_at from u_thing', {}, 50_000))).code).toBe('needs_calls')
    for (const total of ['-1', '1.5', 'many', null]) expect([total, (await no(ask(of(w.another({ fetch: listening((address, answer) => (address.includes('/u_thing?') ? again(answer, { total }) : answer)).fetch })), 'select u_at from u_thing'))).code]).toEqual([total, 'bad_answer'])
  })

  test('an answer in another form is none, one that was cut off is not used, and no value of the question is in what goes wrong', async () => {
    const w = serviceNowWorld(business)
    const answers = (body: unknown, status = 200) => listening((address, answer) => (address.includes('/incident?') ? Response.json(body, { status, headers: { 'x-total-count': '12' } }) : answer)).fetch
    const code = async (body: unknown, sql = 'select number from incident') => (await no(ask(of(w.another({ fetch: answers(body) })), sql))).code
    for (const body of [{}, { result: 'x' }, { result: [null] }, [], { result: [{ number: 'INC1' }] }]) expect([JSON.stringify(body), await code(body)]).toEqual([JSON.stringify(body), 'bad_answer'])
    const row = (more: object) => ({ result: [{ sys_id: 'a'.repeat(32), ...more }] })
    for (const [name, value] of [['state', 'New'], ['opened_at', '01.12.2026 08:00'], ['active', 'maybe']] as const) expect([name, await code(row({ [name]: value }), `select ${name} from incident`)]).toEqual([name, 'bad_answer'])
    expect(await code({ result: [{ sys_id: 'a'.repeat(32), number: 'INC1' }], error: { message: 'Transaction cancelled: maximum execution time exceeded' }, status: 'failure' })).toBe('timeout')
    // some instances answer so for an empty list
    expect((await ask(of(w.another({ fetch: answers({ error: { message: 'No Record found' }, status: 'failure' }, 404) })), 'select count(*) from incident')).rows).toEqual([['0']])
    const failure = await no(ask(of(w.another({ fetch: answers({ error: { message: 'Invalid value "Geheim" <b>x</b>' }, status: 'failure' }, 400) })), "select number from incident where category = 'Geheim'"))
    expect(failure.message).toBe('ServiceNow did not take the question (HTTP 400).')
  })
})
