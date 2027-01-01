/**
 * What a change of a number does that is made of several sources (ACR-7 #2462, CMP-7): its value before and after, out of two real databases that know nothing of each other. What is right is
 * worked out here from the lists, in whole cents.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { CompanyMapValues, type CompanyMapValueOf } from '@nexgile/platform-client'
import type { Person } from '../../../../test/helpers/two-orgs.ts'
import { type AcrossWorld, acrossWorld, accountNo, CUSTOMERS, debtorNo, euros, INVOICES } from '../../across/__tests__/across-world.ts'
import { companyMapValueHandlers, companyMapVersionHandlers, numberEnv } from '../routes.ts'

/** So the last month is December 2026, and the last year is 2026. */
const NOW = Date.parse('2027-01-10T09:00:00Z')
const LATER = { at: '2099-01-01T00:00:00.000Z' }
const may = (...agents_may: string[]) => ({ agents_may })
const TEXT = { type: 'string', description: 'A text.', ...may('show', 'group', 'join') }
const inSource = (connection: string) => ({ connection, time_zone: 'Europe/Berlin', rows: [{ who: 'role:sales', all: true }] })

/** Calls of customers in the CRM: every customer has one to three, and each has its month. */
const CALLS = Array.from({ length: CUSTOMERS }, (_, at) => at + 1).flatMap((n) => Array.from({ length: 1 + (n % 3) }, (_, at) => ({ customer: n, month: 1 + ((Math.floor(n / 3) + at) % 12) })))
const monthOf = (no: number): number => 1 + (no % 12)
/** In each month there are some of the North and some of elsewhere. */
const isNorth = (customer: number): boolean => customer % 3 === 0
const centsOf = (isIn: (customer: number) => boolean, month?: number): number => INVOICES.filter(({ no, customer }) => isIn(customer) && (month === undefined || monthOf(no) === month)).reduce((sum, { cents }) => sum + cents, 0)
const callsOf = (isIn: (customer: number) => boolean, month?: number): number => CALLS.filter((call) => isIn(call.customer) && (month === undefined || call.month === month)).length
const everybody = (): boolean => true
const DECEMBER = 12

const ENTRIES: Record<string, Record<string, unknown>> = {
  'object/call': { title: 'Call', table: 'sales.calls', key: ['id'], questions: inSource('crm'), fields: { id: { type: 'integer', description: 'Its number.', ...may('show') }, account_no: TEXT, called_on: { type: 'string', format: 'date', description: 'A day.', ...may('show', 'group') } } },
  'link/call-account': { title: 'was with', from: { object: 'call', fields: ['account_no'] }, to: { object: 'account', fields: ['account_no'] }, many: 'from' },
  'number/calls': { title: 'Calls', object: 'call', formula: 'count()', unit: 'calls', day: 'called_on' },
  // the region is in the CRM, and the invoices are in the ERP
  'number/north': { title: 'Turnover in the North', thing: 'customer', formula: 'sum(invoice.amount)', where: 'customer.region == "North"', unit: 'EUR', day: 'invoice.sent_on' },
  'number/per-call': { title: 'Euros of the North for each call', thing: 'customer', formula: 'north / calls', unit: 'EUR' },
}

let a: AcrossWorld
beforeAll(async () => {
  a = await acrossWorld(async ({ crmShop }) => {
    await crmShop.admin.query(`create table sales.calls (id int primary key, account_no text, called_on date); grant select on sales.calls to ${crmShop.reader}`)
    await crmShop.admin.query(`update sales.accounts set region = case when substr(account_no, 3)::int % 3 = 0 then 'North' else 'South' end`)
    await crmShop.admin.query('insert into sales.calls select * from unnest($1::int[], $2::text[], $3::date[])', [CALLS.map((_, at) => at + 1), CALLS.map(({ customer }) => accountNo(customer)), CALLS.map(({ month }) => `2026-${String(month).padStart(2, '0')}-03`)])
  }, (deps, env) => ({ ...companyMapVersionHandlers(deps), ...companyMapValueHandlers(deps, { ...numberEnv(deps), ...env, now: () => NOW }, 6_000) }))
  for (const [key, content] of Object.entries(ENTRIES)) { await a.write(key, content); await a.approve(key) }
}, 120_000)
afterAll(async () => { await a?.close() }, 60_000)
beforeEach(async () => { await a.reset() })

const send = (id: string, before: CompanyMapValueOf, after: CompanyMapValueOf, who: Person = a.admin) => a.x.api.call(who, 'POST', `/api/v1/orgs/${a.x.A}/company-map/values`, { id, before, after })
async function values(id: string, before: CompanyMapValueOf, after: CompanyMapValueOf, who?: Person): Promise<CompanyMapValues> {
  const answer = await send(id, before, after, who)
  expect([answer.status, answer.text.slice(0, 800)]).toEqual([200, expect.any(String)])
  return CompanyMapValues.parse(answer.body)
}
/** Each period with both values, or why there is none. */
const short = async (...of: Parameters<typeof values>): Promise<string[]> => (await values(...of)).periods.map(({ period, before, after }) => `${period}: ${[before, after].map(({ value, why }) => why ?? value ?? 'none').join(' -> ')}`)
const both = (before: readonly [string, string], after: readonly [string, string]): string[] => [`month: ${before[0]} -> ${after[0]}`, `year: ${before[1]} -> ${after[1]}`]
const north = [euros(centsOf(isNorth, DECEMBER)), euros(centsOf(isNorth))] as const
const south = [euros(centsOf((n) => !isNorth(n), DECEMBER)), euros(centsOf((n) => !isNorth(n)))] as const
/** A text that waits for approval. Its revision. */
async function waits(key: string, content: Record<string, unknown>): Promise<CompanyMapValueOf> {
  const now = await a.map(a.editor, 'GET', `/entries/${key}`)
  return { revision: (await a.map(a.editor, 'PUT', `/entries/${key}`, { revision: now.revision, content: { ...now.content, ...content } })).entry.revision }
}
const revisionOf = async (key: string): Promise<CompanyMapValueOf> => ({ revision: (await a.map(a.admin, 'GET', `/entries/${key}`)).revision })
/** The moment of the version that counts now. */
const moment = async (): Promise<CompanyMapValueOf> => ({ at: (await a.sql`select max(made_at) as at from company_map_versions where org_id = ${a.x.A}`)[0].at.toISOString() })
/** An amount of money, as an answer shows one that was divided. */
const money = (value: number): string => String(Number(value.toFixed(2)))
const inRecord = async () => ((await a.sql`select id, user_id as who, title, state, reason, map_version_at as version, question from data_questions_across where org_id = ${a.x.A} order by asked_at, id`) as unknown as Array<{ id: string; who: string; title: string; state: string; reason: string | null; version: Date | null; question: string }>).map((row) => ({ ...row }))

describe('a number that is made of several sources', () => {
  test('has the values that somebody counts by hand, with the text that counts and with the one that waits', async () => {
    const waiting = await waits('number/north', { where: 'customer.region != "North"' })
    const answer = await values('north', LATER, waiting)
    expect(answer.periods).toEqual([
      { period: 'month', from: '2026-12-01', until: '2026-12-31', before: { value: north[0], unit: 'EUR', why: null, message: null }, after: { value: south[0], unit: 'EUR', why: null, message: null } },
      { period: 'year', from: '2026-01-01', until: '2026-12-31', before: { value: north[1], unit: 'EUR', why: null, message: null }, after: { value: south[1], unit: 'EUR', why: null, message: null } },
    ])
    expect(answer.isOwnRows).toBe(false)
    const record = await inRecord()
    expect(record.map(({ who, title, state }) => [who, title, state])).toEqual(Array.from({ length: 4 }, () => [a.admin.userId, 'Before and after: Turnover in the North', 'ok']))
    // what was asked with a text that waits is of no version
    expect(record.filter(({ version }) => version === null)).toHaveLength(2)
    expect(record.flatMap(({ question }) => question)).toContain("SELECT north() WHERE during('2026-12-01 to 2026-12-31')")
    await waits('number/north', { where: 'customer.region == "North"' })
  })

  test('is compared between two versions in which a number inside of it has changed', async () => {
    const before = await moment()
    const perCall = (isIn: (customer: number) => boolean, month?: number): string => money(centsOf(isIn, month) / 100 / callsOf(everybody, month))
    await a.change('number/north', { title: 'Turnover elsewhere', where: 'customer.region != "North"' })
    expect(await short('per-call', before, await moment())).toEqual(both([perCall(isNorth, DECEMBER), perCall(isNorth)], [perCall((n) => !isNorth(n), DECEMBER), perCall((n) => !isNorth(n))]))
    await a.change('number/north', { title: 'Turnover in the North', where: 'customer.region == "North"' })
    expect(await short('per-call', before, await moment())).toEqual(both([perCall(isNorth, DECEMBER), perCall(isNorth)], [perCall(isNorth, DECEMBER), perCall(isNorth)]))
  })

  test('is asked once for each period where only words changed, in it or in what it goes over', async () => {
    const before = await moment()
    await a.change('thing/customer', { title: 'Client', description: 'Whoever buys.' })
    await a.change('object/invoice', { title: 'Bill' })
    const waiting = await waits('number/north', { description: 'Said in other words.', also: ['the upper half'] })
    expect(await short('north', before, waiting)).toEqual(both(north, north))
    expect(await inRecord()).toHaveLength(2)
  })

  test('goes by the key rule that counted then, and by the one that counts now', async () => {
    const before = await moment()
    const { content } = await a.map(a.admin, 'GET', '/entries/thing/customer')
    // without the sign in front no account has a partner in the ERP: a sum of 0 would look right, so there is none, as in every question
    await a.change('thing/customer', { in: { ...content.in, crm: { object: 'account', key: 'account_no' } } })
    const { periods } = await values('north', before, LATER)
    expect(periods.map(({ before, after }) => [before.value, after.value, after.why, after.message])).toEqual(north.map((value) => [value, null, 'other', expect.stringMatching(/^None of [\d,]+ rows of "\w+" in "ERP" has a "Account" in "CRM"/)]))
    await a.change('thing/customer', { in: content.in })
    expect(await short('north', LATER, await moment())).toEqual(both(north, north))
  })

  test('that nobody has approved can go over things, links and numbers that nobody has approved either', async () => {
    await a.write('object/visit', { title: 'Visit', table: 'sales.calls', key: ['id'], questions: inSource('crm'), fields: { id: { type: 'integer', description: 'Its number.', ...may('show') }, account_no: TEXT, called_on: { type: 'string', format: 'date', description: 'A day.', ...may('show', 'group') } } })
    await a.write('thing/buyer', { title: 'Buyer', in: { crm: { object: 'account', key: 'account_no', strip: 'C-', zeros: 'none' }, erp: { object: 'debtor', key: 'customer_no', zeros: 'none' } }, leading: 'crm' })
    await a.write('number/visits', { title: 'Visits', object: 'visit', formula: 'count()', unit: 'visits', day: 'called_on' })
    await a.write('number/per-visit', { title: 'For each visit', thing: 'buyer', formula: 'sum(invoice.amount) / visits', unit: 'EUR', day: 'invoice.sent_on' })
    await a.write('number/visits-north', { title: 'Visits in the North', thing: 'buyer', formula: 'count_different(visit.id)', where: 'buyer.region == "North"', unit: 'visits', day: 'visit.called_on' })
    const perVisit = (month?: number): string => money(centsOf(everybody, month) / 100 / callsOf(everybody, month))
    expect(await short('per-visit', LATER, await revisionOf('number/per-visit'))).toEqual(both(['not_there', 'not_there'], [perVisit(DECEMBER), perVisit()]))
    // without a link from the visits to the accounts nobody knows who they were with
    const alone = (await values('visits-north', LATER, await revisionOf('number/visits-north'))).periods[0]!.after
    expect([alone.why, alone.message]).toEqual(['not_complete', expect.stringContaining('No link of the map leads from "Visit" to "Account". Draw one.')])
    await a.write('link/visit-account', { title: 'was with', from: { object: 'visit', fields: ['account_no'] }, to: { object: 'account', fields: ['account_no'] }, many: 'from' })
    expect(await short('visits-north', LATER, await revisionOf('number/visits-north'))).toEqual(both(['not_there', 'not_there'], [String(callsOf(isNorth, DECEMBER)), String(callsOf(isNorth))]))
    // somebody approves the link before the table, as it goes when the easy ones are approved together: it lacks its table then, which waits here as well
    await a.approve('link/visit-account')
    expect(await short('visits-north', LATER, await revisionOf('number/visits-north'))).toEqual(both(['not_there', 'not_there'], [String(callsOf(isNorth, DECEMBER)), String(callsOf(isNorth))]))
    // and so it is with a table that the number only passes on its way, and does not name
    await a.write('object/room', { title: 'Room', table: 'sales.calls', key: ['id'], questions: inSource('crm'), fields: { id: { type: 'integer', description: 'Its number.', ...may('show', 'join') }, account_no: { ...TEXT, ...may('show', 'group', 'join') } } })
    await a.write('object/guest', { title: 'Guest', table: 'sales.calls', key: ['id'], questions: inSource('crm'), fields: { id: { type: 'integer', description: 'Its number.', ...may('show', 'join') }, called_on: { type: 'string', format: 'date', description: 'A day.', ...may('show', 'group') } } })
    await a.write('link/guest-room', { title: 'was in', from: { object: 'guest', fields: ['id'] }, to: { object: 'room', fields: ['id'] }, many: 'none' })
    await a.write('link/room-account', { title: 'belongs to', from: { object: 'room', fields: ['account_no'] }, to: { object: 'account', fields: ['account_no'] }, many: 'from' })
    await a.write('number/guests-north', { title: 'Guests in the North', thing: 'buyer', formula: 'count_different(guest.id)', where: 'buyer.region == "North"', unit: 'guests', day: 'guest.called_on' })
    expect(await short('guests-north', LATER, await revisionOf('number/guests-north'))).toEqual(both(['not_there', 'not_there'], [String(callsOf(isNorth, DECEMBER)), String(callsOf(isNorth))]))
    // what waits counts for nobody else: as an ordinary question there is no such number
    expect((await a.ask('SELECT visits_north()')).question.reason).toBe('not_understood')
  })
})

describe('where there is no value, it says why, and the other side still has its own', () => {
  const after = async (id: string, content: Record<string, unknown>) => {
    const waiting = await waits(`number/${id}`, content)
    const { periods } = await values(id, await counts, waiting)
    return [periods[0]!.before.value ?? periods[0]!.before.why, periods[0]!.after.why ?? periods[0]!.after.value, periods[0]!.after.message]
  }
  let counts: Promise<CompanyMapValueOf>
  beforeAll(() => { counts = moment() })

  test('a field that is not there, a number that somebody stopped, a number of itself, half a formula, and no day', async () => {
    expect(await after('north', { formula: 'sum(invoice.nothing_like_it)' })).toEqual([north[0], 'not_complete', expect.stringContaining('nothing_like_it')])
    await a.write('number/gone', { title: 'Gone', object: 'invoice', formula: 'count()', unit: 'invoices', day: 'sent_on' })
    await a.approve('number/gone')
    // what it says of its rows holds for those of the other number too
    expect(await after('north', { formula: 'gone * 2' })).toEqual([north[0], String(2 * INVOICES.filter(({ no, customer }) => isNorth(customer) && monthOf(no) === DECEMBER).length), null])
    await a.map(a.admin, 'POST', '/entries/number/gone', { decision: 'stop', revision: (await a.map(a.admin, 'GET', '/entries/number/gone')).revision, note: 'Nobody needs it' })
    expect((await values('north', await counts, await revisionOf('number/north'))).periods.map(({ before, after }) => [before.value, after.why, after.message])).toEqual(north.map((value) => [value, 'not_complete', 'Something is missing in this number: "gone" does not count.']))
    expect(await after('north', { formula: 'north * 2' })).toEqual([north[0], 'not_complete', expect.stringMatching(/itself|circle/)])
    expect(await after('north', { formula: 'sum(' })).toEqual([north[0], 'not_complete', expect.any(String)])
    expect(await after('north', { ...ENTRIES['number/north'], day: undefined })).toEqual([north[0], 'no_day', expect.any(String)])
    await waits('number/north', ENTRIES['number/north']!)
  })

  test('a thing that somebody stopped since: the value of then is there, and that of now is not', async () => {
    await a.write('thing/payer', { title: 'Payer', in: { crm: { object: 'account', key: 'account_no', strip: 'C-', zeros: 'none' }, erp: { object: 'debtor', key: 'customer_no', zeros: 'none' } }, leading: 'crm' })
    await a.approve('thing/payer')
    await a.write('number/paid', { title: 'Paid', thing: 'payer', formula: 'sum(invoice.amount)', where: 'payer.region == "North"', unit: 'EUR', day: 'invoice.sent_on' })
    await a.approve('number/paid')
    const then = await moment()
    await a.map(a.admin, 'POST', '/entries/thing/payer', { decision: 'stop', revision: (await a.map(a.admin, 'GET', '/entries/thing/payer')).revision, note: 'Nobody needs it' })
    const { periods } = await values('paid', then, await revisionOf('number/paid'))
    expect(periods.map(({ before, after }) => [before.value, after.why, after.message])).toEqual(north.map((value) => [value, 'not_complete', expect.stringContaining('"payer"')]))
  })

  test('a source that is closed for whoever looks, a column that is hidden, and a table that is gone', async () => {
    await a.set(a.erp, { audience: { of: 'people', people: [a.owner.userId] } })
    expect((await send('north', LATER, LATER, a.editor)).status).toBe(404)
    expect(await inRecord()).toEqual([])
    await a.set(a.erp, { audience: { of: 'everyone', people: [] } })
    await a.set(a.erp, { hidden: [{ schema: null, table: null, column: 'amount', shown: 'nothing' }] })
    const [month] = (await values('north', LATER, LATER)).periods
    expect([month!.after.why, month!.after.message]).toEqual(['closed', expect.stringContaining('"amount"')])
    await a.set(a.erp, { hidden: [], seen: { schemas: [], tables: [{ schema: 'sales', name: 'debtors' }] } })
    const gone = (await values('north', LATER, LATER)).periods[0]!.after
    expect([gone.why, gone.message]).toEqual(['not_complete', '"ERP" shows no table "sales.invoices" that this number can be counted over. It was renamed or taken out, or it is not open.'])
    await a.set(a.erp, { seen: { schemas: ['sales'], tables: [] } })
  })

  test('a source that is away is not asked for the year, and one that takes too long ends in time', async () => {
    await a.erpShop.admin.query(`alter role ${a.erpShop.reader} connection limit 0; select pg_terminate_backend(pid) from pg_stat_activity where usename = '${a.erpShop.reader}'`)
    const away = (await values('north', LATER, LATER)).periods
    await a.erpShop.admin.query(`alter role ${a.erpShop.reader} connection limit -1`)
    await a.x.halfAMinute()
    expect(away.flatMap(({ before, after }) => [before.why, after.why])).toEqual(['away', 'away', 'away', 'away'])
    expect(away[1]!.after.message).toContain('ERP')
    expect(await inRecord()).toHaveLength(1)

    const open = await a.hold(a.erpShop)
    const began = performance.now()
    const late = await short('north', LATER, LATER).finally(open)
    expect(late).toEqual(both(['too_long', 'too_long'], ['too_long', 'too_long']))
    expect(performance.now() - began).toBeLessThan(12_000)
    for (let tries = 0; tries < 60 && (await inRecord()).some(({ state }) => state === 'running'); tries++) await Bun.sleep(50)
    expect((await inRecord()).map(({ state }) => state)).toEqual(['failed', 'stopped'])
  }, 60_000)

  // #2504: "it took too long" sent people to ask once more, and nothing that they can do makes it faster
  test('somebody who has read all that one person may read in a day hears that, and not that it took too long', async () => {
    await values('north', LATER, LATER)
    const [{ id }] = await a.sql`select id from data_questions where connection_id = ${a.erp.id} and state = 'ok' order by asked_at desc limit 1` as unknown as [{ id: string }]
    await a.sql`update data_questions set read_bytes = ${a.erp.limits.personDayBytes} where id = ${id}`
    const { periods } = await values('north', LATER, LATER)
    await a.sql`update data_questions set read_bytes = null where id = ${id}`
    for (const { after } of periods) expect([after.value, after.why, after.message]).toEqual([null, 'limit', expect.stringContaining('does not fit into what one person may read here in a day: 20 GB, of which 20 GB are used')])
    expect((await values('north', LATER, LATER)).periods[1]!.after.why).toBeNull()
  })

  test('a text that somebody writes anew while it is asked gives no value of another text', async () => {
    const waiting = await waits('number/north', { where: 'customer.region != "North"' })
    const open = await a.hold(a.erpShop)
    const asked = values('north', waiting, waiting)
    try {
      const until = Date.now() + 5_000
      while (!(await inRecord()).some(({ state }) => state === 'running') && Date.now() < until) await Bun.sleep(20)
      await waits('number/north', { where: 'customer.region == "North"' })
    } finally { await open() }
    const { periods } = await asked
    expect(periods[0]!.after).toEqual({ value: null, unit: 'EUR', why: 'other', message: expect.stringContaining('was changed while the question ran') })
    // and the year is not asked with the new one, as if it were that on the page
    expect(periods[1]!.after.value).toBeNull()
  })
})

test('whoever gets only their own rows of a source gets their own value, and is told so', async () => {
  await a.fields(a.editor, { no: [debtorNo(3)] })
  await a.set(a.erp, { rows: { by: 'column', tables: [{ schema: 'sales', name: 'invoices', sees: 'own', column: 'customer_no', is: 'field', field: 'no' }, { schema: 'sales', name: 'debtors', sees: 'all', column: null, is: null, field: null }] } })
  const mine = await values('north', LATER, LATER, a.editor)
  expect([mine.isOwnRows, mine.periods[1]!.after.value, mine.periods[1]!.after.message]).toEqual([true, euros(centsOf((n) => n === 3)), null])
})

test('a part that somebody may not see of a thing changes no value of a number that they may see', async () => {
  await a.write('number/accounts', { title: 'Accounts', thing: 'customer', formula: 'count()', unit: 'accounts' })
  await a.approve('number/accounts')
  const all = await short('accounts', LATER, LATER)
  expect(all).toEqual([`all: ${CUSTOMERS} -> ${CUSTOMERS}`])
  await a.set(a.erp, { audience: { of: 'people', people: [a.owner.userId] } })
  expect(await short('accounts', LATER, LATER, a.editor)).toEqual(all)
  await a.set(a.erp, { audience: { of: 'everyone', people: [] } })
})

test('nothing of a value is kept in the record, the audit log or a job', async () => {
  await values('north', LATER, LATER)
  const text = JSON.stringify(await a.sql`select (select string_agg(q::text, ' ') from data_questions q) as one, (select string_agg(q::text, ' ') from data_questions_across q) as across, (select string_agg(e::text, ' ') from audit_events e) as audits, (select coalesce(string_agg(j::text, ' '), '') from jobs j) as jobs`)
  expect(text).toContain('sales.invoices')
  for (const value of north) expect([value, text.includes(value)]).toEqual([value, false])
})
