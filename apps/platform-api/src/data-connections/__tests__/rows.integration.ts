/**
 * ACR-5 (#2460): each person sees only their rows, in the running service against a real PostgreSQL: on a page, in a chat, in a kept page, by the clock and in "Try it as somebody", with each of
 * the ways to say whose a row is. Every number here is compared with what the database says to an administrator of it.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, spyOn, test } from 'bun:test'
import { type DataConnection, type DataPerson, DataRowsTry, type DataRowsTable, type DataAnswerLook } from '@nexgile/platform-client'
import { RunnerData, RunnerDataLine } from '@nexgile/platform-client/internal'
import { addMember, type Person } from '../../../test/helpers/two-orgs.ts'
import { MAP_FLAG } from '../env.ts'
import { ownAnswerIn } from '../rows-of-person.ts'
import { type DataWorld, dataWorld, openShop, PASSWORD } from './data-world.ts'

let x: DataWorld
let shop: Awaited<ReturnType<typeof openShop>>
/** By a column. */
let erp: DataConnection
/** The database decides. */
let crm: DataConnection
/** Each with an account of their own. */
let desk: DataConnection
let mia: Person
let ben: Person
let noa: Person
/** The group of Mia. */
let north: string
const own = (schema: string, name: string, more: Partial<DataRowsTable> = {}): DataRowsTable => ({ schema, name, sees: 'own', column: null, is: null, field: null, ...more })
const all = (schema: string, name: string): DataRowsTable => ({ schema, name, sees: 'all', column: null, is: null, field: null })
const INVOICES = own('erp', 'invoices', { column: 'region', is: 'field', field: 'region' })
const ERP = { by: 'column' as const, tables: [INVOICES, own('erp', 'visits', { column: 'owner', is: 'address' }), own('erp', 'plans', { column: 'team', is: 'groups' }), all('erp', 'cities')] }

beforeAll(async () => {
  [x, shop] = await Promise.all([dataWorld(), openShop()])
  await mapFlag(true)
  const { admin, reader } = shop
  await admin.query(`
    create schema erp; create schema crm;
    create table erp.invoices (id int primary key, region text, city int, amount numeric(12, 2));
    insert into erp.invoices select n, case when n % 7 = 0 then null else (array['North', 'South', 'East', 'north'])[1 + n % 4] end, 1 + n % 3, n from generate_series(1, 3391) n;
    create table erp.cities (id int primary key, name text); insert into erp.cities values (1, 'Berlin'), (2, 'Hamburg'), (3, 'Köln');
    create table erp.visits (id int primary key, owner text); insert into erp.visits select n, (array['MIA@acme.test', 'ben@acme.test', 'nobody@acme.test', ''])[1 + n % 4] from generate_series(1, 400) n;
    create table erp.plans (id int primary key, team text); insert into erp.plans select n, (array['Sales North', 'Sales South', 'sales north'])[1 + n % 3] from generate_series(1, 30) n;
    create table erp.later (id int primary key, region text); insert into erp.later values (1, 'North');
    create view erp.open_invoices as select * from erp.invoices;
    create table crm.tickets (id int primary key, owner text); insert into crm.tickets select n, case when n % 3 = 0 then 'mia@acme.test' else 'ben@acme.test' end from generate_series(1, 90) n;
    alter table crm.tickets enable row level security; create policy own_rows on crm.tickets using (owner = current_setting('nexgile.person', true));
    create table crm.free (id int primary key); insert into crm.free select generate_series(1, 5);
    create view crm.all_tickets as select * from crm.tickets;
    create view crm.my_tickets with (security_invoker = true) as select * from crm.tickets;
    create role mia_${reader} login password '${PASSWORD}'; create role ben_${reader} login password '${PASSWORD}'; create role boss_${reader} login password '${PASSWORD}';
    create table crm.deals (id int primary key, seller text); insert into crm.deals select n, case when n % 4 = 0 then 'mia_${reader}' else 'ben_${reader}' end from generate_series(1, 40) n;
    alter table crm.deals enable row level security; create policy sellers on crm.deals using (seller = current_user or current_user = '${reader}');
    grant usage on schema erp, crm to ${reader}, mia_${reader}, ben_${reader}, boss_${reader}; grant select on all tables in schema erp, crm to ${reader}, mia_${reader}, ben_${reader}, boss_${reader}; grant insert on crm.deals to boss_${reader};
    analyze;`)
  ;[mia, ben, noa] = [await x.w.signIn('mia@acme.test'), await x.w.signIn('ben@acme.test'), await x.w.signIn('noa@acme.test')]
  for (const person of [mia, ben, noa]) await addMember(x.w, x.A, person, 'editor')
  await fields(mia, { region: ['North'] })
  await fields(ben, { Region: ['South', 'East'] })
  north = await group('Sales North', mia)
  await group('Sales South', ben)
  erp = await x.connected(shop.body({ name: 'ERP' }), { seen: { schemas: ['erp'], tables: [] }, rows: ERP })
  crm = await x.connected(shop.body({ name: 'CRM' }), { seen: { schemas: ['crm'], tables: [] }, rows: { by: 'database', tables: [own('crm', 'tickets'), own('crm', 'all_tickets'), own('crm', 'my_tickets'), all('crm', 'free')] } })
  desk = await x.connected(shop.body({ name: 'Desk' }), { seen: { schemas: ['crm'], tables: [] }, rows: { by: 'own_account', tables: [own('crm', 'deals'), all('crm', 'free')] } })
}, 120_000)
afterAll(async () => {
  await x?.close()
  await shop?.admin.query(`drop owned by mia_${shop.reader}, ben_${shop.reader}, boss_${shop.reader}; drop role mia_${shop.reader}, ben_${shop.reader}, boss_${shop.reader}`).catch(() => undefined)
  await shop?.close()
}, 60_000)
beforeEach(async () => {
  await x.w.t.admin`delete from data_questions`
  await x.w.t.admin`delete from data_pages`
})

async function mapFlag(isOn: boolean): Promise<void> {
  await x.w.t.admin`insert into feature_flags (key, rules, updated_at, updated_by) values (${MAP_FLAG}, ${{ enabled: isOn, percent: 100 }}::jsonb, now(), 'test') on conflict (key) do update set rules = excluded.rules, updated_at = now()`
  await x.w.deps.flags.refresh()
}
const peopleAt = `/api/v1/orgs/`
const personOf = async (who: Person): Promise<DataPerson> => ((await x.call(x.P.admin, 'GET', `${peopleAt}${x.A}/data-people?limit=100`, undefined, 200)).items as DataPerson[]).find(({ id }) => id === who.userId)!
async function fields(who: Person, values: Record<string, string[]>): Promise<DataPerson> {
  const { version } = await personOf(who)
  return (await x.call(x.P.admin, 'PUT', `${peopleAt}${x.A}/data-people/${who.userId}`, { expectedVersion: version, fields: values }, 200)).person
}
async function group(name: string, ...people: Person[]): Promise<string> {
  const id = Bun.randomUUIDv7()
  await x.w.t.admin`insert into org_groups (id, org_id, name, created_by) values (${id}, ${x.A}, ${name}, ${x.P.admin.userId})`
  for (const { userId } of people) await x.w.t.admin`insert into org_group_members (org_id, group_id, user_id) values (${x.A}, ${id}, ${userId})`
  return id
}
/** What the database says to whoever owns it. */
const truth = async (sql: string): Promise<unknown[][]> => (await shop.admin.query({ text: sql, rowMode: 'array' })).rows
const count = async (id: string, sql: string, who: Person) => { const { state, reason, answer } = await x.ask(id, sql, who); return state === 'ok' ? Number(answer!.rows[0]![0]) : `${state} ${reason}` }
const tryAs = async (id: string, person: Person, who: Person = x.P.admin): Promise<DataRowsTry> => DataRowsTry.parse((await x.call(who, 'POST', `${x.at(id)}/row-tries`, { personId: person.userId }, 200)).try)

describe('by a column', () => {
  test('two people ask the same and get different numbers, each the right one for them', async () => {
    const sql = 'select count(*) as n, sum(amount) as total from invoices'
    for (const [who, regions] of [[mia, "'North'"], [ben, "'South', 'East'"]] as const) {
      const [[n, total]] = (await truth(`select count(*), sum(amount) from erp.invoices where region in (${regions})`)) as [[string, string]]
      const { state, answer } = await x.ask(erp.id, sql, who)
      expect([state, answer!.rows.map((row) => row.map(Number))]).toEqual(['ok', [[Number(n), Number(total)]]])
      expect(answer!.notes[0]).toBe('Only the rows that you may see: invoices. There can be others, and nothing here counts them.')
    }
  })
  test('where each table stands in the list of their rows, the database hears that no index helps, and nowhere else', async () => {
    const read = spyOn(x.env.sessions, 'read')
    try {
      const hears = async (sql: string) => { expect((await x.ask(erp.id, sql, mia)).state).toBe('ok'); return read.mock.lastCall![1].isInLists }
      expect(await hears('select count(*) as n from invoices i join plans p on p.id = i.id')).toBe(true)
      expect(await hears('select c.name, count(*) as n from invoices i join cities c on c.id = i.city group by c.name')).toBe(false)
      expect(await hears('select name from cities')).toBe(false)
    } finally { read.mockRestore() }
  })

  test('their address counts also in capitals, and their groups as they are written', async () => {
    expect([await count(erp.id, 'select count(*) from visits', mia), await count(erp.id, 'select count(*) from visits', ben)]).toEqual([100, 100])
    expect([await count(erp.id, 'select count(*) from plans', mia), await count(erp.id, 'select count(*) from plans', ben)]).toEqual([10, 10])
  })
  test('no way of writing the question gets at a row of somebody else, also together with a table that is open', async () => {
    const mine = Number((await truth("select count(*) from erp.invoices where region = 'North'"))[0]![0])
    const ways = [
      "select count(*) from invoices where region = 'South' or 1 = 1", 'select count(*) from (select * from invoices union select * from invoices) u', 'with a as (select * from invoices) select count(*) from a', 'select count(i.*) from cities c join invoices i on i.city = c.id',
      'select (select count(*) from invoices)', 'select count(*) from cities c cross join lateral (select * from invoices i where i.city = c.id) i', 'select count(*) from "erp"."invoices" as "nx_rows"', "select count(*) filter (where region is distinct from 'x') from invoices",
    ]
    for (const sql of ways) expect([sql, await count(erp.id, sql, mia)]).toEqual([sql, mine])
    const { answer } = await x.ask(erp.id, 'select distinct region from invoices', mia)
    expect(answer!.rows).toEqual([['North']])
    // neither how many there are of the others, nor that one of them makes a mistake
    expect(await count(erp.id, "select count(*) from invoices where 1 / (case when region = 'North' then 1 else 0 end) = 1", mia)).toBe(mine)
    for (const sql of ["select reltuples from pg_class where relname = 'invoices'", "select count(*) from pg_stats where tablename = 'invoices'", 'select * from invoices tablesample system (10)']) expect([sql, (await x.ask(erp.id, sql, mia)).state]).toEqual([sql, 'refused'])
  })
  test('a table of which nobody has said it is closed with the reason, and open for whoever looks after the connection', async () => {
    for (const table of ['later', 'open_invoices', 'erp.later']) {
      const refused = await x.ask(erp.id, `select * from ${table}`, mia)
      expect([refused.state, refused.reason]).toEqual(['refused', 'rows_not_set'])
      expect(refused.message).toContain('Nobody has said yet who sees which rows of "erp.')
    }
    expect(await count(erp.id, 'select count(*) from later', x.P.admin)).toBe(1)
    // and it is in no list of whoever asks
    const names = async (who: Person) => ((await x.call(who, 'GET', `${x.at(erp.id)}/tables`, undefined, 200)).items as Array<{ schema: string; name: string; rows: number | null }>)
    expect((await names(mia)).map(({ name, rows }) => [name, rows])).toEqual([['cities', expect.any(Number)], ['invoices', null], ['plans', null], ['visits', null]])
    expect((await names(x.P.admin)).filter(({ schema }) => schema === 'erp').map(({ name }) => name)).toEqual(['cities', 'invoices', 'later', 'open_invoices', 'plans', 'visits'])
    expect((await x.api.call(mia, 'GET', `${x.at(erp.id)}/table?schema=erp&name=later`)).status).toBe(404)
    expect((await x.call(mia, 'GET', `${x.at(erp.id)}/table?schema=erp&name=invoices`, undefined, 200)).table).toMatchObject({ rows: null, state: 'own_rows' })
    expect((await x.get(erp.id)).catalogue).toMatchObject({ rowsNotSet: 2 })
    expect((await x.get(erp.id, mia))).toMatchObject({ rows: { by: 'column', tables: [] }, catalogue: { rowsNotSet: 0 } })
  })
  test('who has no value is refused with what is missing, also an administrator, and never gets a 0', async () => {
    for (const who of [noa, x.P.admin]) {
      const refused = await x.ask(erp.id, 'select count(*) from invoices', who)
      expect([refused.state, refused.reason, refused.rows, refused.answer]).toEqual(['refused', 'rows_no_value', null, null])
      expect(refused.message).toContain('a value for "region"')
    }
    expect(await count(erp.id, 'select count(*) from cities', noa)).toBe(3)
  })
  test('a value or a group that is taken away counts from the next question on, and one that is added too', async () => {
    const of = async () => [await count(erp.id, 'select count(*) from invoices', noa), await count(erp.id, 'select count(*) from plans', noa)]
    expect(await of()).toEqual(['refused rows_no_value', 'refused rows_no_value'])
    await fields(noa, { region: ['East'] })
    await x.w.t.admin`insert into org_group_members (org_id, group_id, user_id) values (${x.A}, ${north}, ${noa.userId})`
    expect(await of()).toEqual([Number((await truth("select count(*) from erp.invoices where region = 'East'"))[0]![0]), 10])
    await fields(noa, {})
    await x.w.t.admin`delete from org_group_members where group_id = ${north} and user_id = ${noa.userId}`
    expect(await of()).toEqual(['refused rows_no_value', 'refused rows_no_value'])
  })
  test('a right that is taken away while the question runs takes its rows away', async () => {
    await fields(noa, { region: ['North'] })
    const running = x.ask(erp.id, 'select count(*) from invoices a cross join invoices b cross join (select id from invoices limit 90) c', noa)
    await Bun.sleep(400)
    await fields(noa, { region: ['South'] })
    expect(await running).toMatchObject({ state: 'stopped', reason: 'stopped', answer: null })
    await fields(noa, {})
  })
  test('an address that nobody confirmed, or of an account that is disabled, is nobody\'s', async () => {
    await x.w.t.admin`update users set email_verified = false where id = ${ben.userId}`
    expect(await count(erp.id, 'select count(*) from visits', ben)).toBe('refused rows_no_value')
    await x.w.t.admin`update users set email_verified = true where id = ${ben.userId}`
    expect(await count(erp.id, 'select count(*) from visits', ben)).toBe(100)
  })
  test('the numbers about a question are in steps for whoever asked, and as they are for whoever looks after it', async () => {
    const { statedBytes, readBytes } = await x.ask(erp.id, 'select count(*) from invoices', mia)
    for (const bytes of [statedBytes, readBytes]) if (bytes !== null) expect(String(bytes)).toMatch(/^[125]0*$/)
    const [exact] = (await x.w.t.admin`select stated_bytes::float8 as bytes, own_rows from data_questions order by asked_at desc limit 1`) as Array<{ bytes: number; own_rows: boolean }>
    expect(exact!.own_rows).toBe(true)
    const list = (await x.call(x.P.admin, 'GET', `${x.at(erp.id)}/questions`, undefined, 200)).items
    expect(list[0].statedBytes).toBe(exact!.bytes)
    const { estimate } = await x.call(mia, 'POST', `${x.at(erp.id)}/estimates`, { statement: 'select count(*) from invoices' }, 200)
    expect(String(estimate.statedBytes)).toMatch(/^[125]0*$/)
    expect((await x.get(erp.id, mia)).myDayBytes % (erp.limits.personDayBytes / 100)).toBe(0)
  })
  test('a column that is gone closes its table for everybody, and says so', async () => {
    await shop.admin.query('alter table erp.plans rename column team to squad')
    try {
      await x.call(x.P.admin, 'POST', `${x.at(erp.id)}/check`, undefined, 202)
      await x.work()
      for (const who of [mia, x.P.admin]) expect(await x.ask(erp.id, 'select count(*) from plans', who)).toMatchObject({ state: 'refused', reason: 'rows_not_set', message: expect.stringContaining('The column "team"') })
      expect((await x.get(erp.id)).catalogue).toMatchObject({ rowsNotSet: 3 })
      // the others stay, and what stood there can be saved again with them
      expect(await count(erp.id, 'select count(*) from visits', mia)).toBe(100)
      await x.change(erp.id, { about: 'With a rule whose column is gone', rows: ERP })
    } finally {
      await shop.admin.query('alter table erp.plans rename column squad to team')
      await x.call(x.P.admin, 'POST', `${x.at(erp.id)}/check`, undefined, 202)
      await x.work()
    }
    expect(await count(erp.id, 'select count(*) from plans', mia)).toBe(10)
  })
})

describe('the database decides', () => {
  test('it hears who asks, in an estimate too, and two at the same time get each their own', async () => {
    expect([await count(crm.id, 'select count(*) from tickets', mia), await count(crm.id, 'select count(*) from tickets', ben)]).toEqual([30, 60])
    const people = Array.from({ length: 24 }, (_, at) => (at % 2 ? mia : ben))
    const found: unknown[] = []
    for (let at = 0; at < people.length; at += 4) found.push(...(await Promise.all(people.slice(at, at + 4).map((who) => count(crm.id, 'select count(*) from tickets', who)))))
    expect(found).toEqual(people.map((who) => (who === mia ? 30 : 60)))
    // nobody has rows there, and the rule was asked: that is a 0 of the database
    expect(await count(crm.id, 'select count(*) from tickets', noa)).toBe(0)
  })
  test('a view that reads with other rights is refused and not trusted, and one that reads with those of the account is asked', async () => {
    const refused = await x.ask(crm.id, 'select count(*) from all_tickets', mia)
    expect([refused.state, refused.answer]).toEqual(['failed', null])
    expect(refused.message).toContain('crm.all_tickets')
    expect(await count(crm.id, 'select count(*) from my_tickets', mia)).toBe(30)
    // beside a table with a rule as well
    expect((await x.ask(crm.id, 'select count(*) from tickets t join all_tickets a on a.id = t.id', mia)).state).toBe('failed')
    expect(await count(crm.id, 'select count(*) from tickets cross join free', mia)).toBe(150)
  })
  test('nobody passes for somebody else with the statement', async () => {
    for (const sql of ["select set_config('nexgile.person', 'ben@acme.test', false), count(*) from tickets", "set nexgile.person = 'ben@acme.test'"]) expect((await x.ask(crm.id, sql, mia)).state).toBe('refused')
    expect(await count(crm.id, 'select count(*) from tickets', mia)).toBe(30)
  })
})

describe('each person with an account of their own', () => {
  const account = (id: string) => `${x.at(id)}/my-account`
  const enter = (who: Person, user: string, password = PASSWORD) => x.api.call(who, 'PUT', account(desk.id), { secret: { user, password } })

  test('who has none is told where, and what is the same for everybody goes on with the one of the connection', async () => {
    const refused = await x.ask(desk.id, 'select count(*) from deals', mia)
    expect([refused.reason, refused.message]).toEqual(['rows_own_account', expect.stringContaining('you have not entered yours yet')])
    expect(await count(desk.id, 'select count(*) from free', mia)).toBe(5)
    expect(await count(desk.id, 'select count(*) from deals', x.P.admin)).toBe('refused rows_own_account')
  })
  test('with theirs each gets what the database shows them, and nobody else sees the account', async () => {
    const entered = await enter(mia, `mia_${shop.reader}`)
    expect([entered.status, entered.body.connection?.myAccount]).toEqual([200, { account: `mia_${shop.reader}`, setAt: expect.any(String), isEnded: false }])
    expect((await enter(ben, `ben_${shop.reader}`)).status).toBe(200)
    expect([await count(desk.id, 'select count(*) from deals', mia), await count(desk.id, 'select count(*) from deals', ben), await count(desk.id, 'select count(*) from deals', noa)]).toEqual([10, 30, 'refused rows_own_account'])
    expect((await x.ask(desk.id, 'select count(*) from deals', mia)).answer!.notes).toContain('Only the rows that you may see: it was asked with your own account of this database.')
    for (const who of [noa, x.P.admin]) expect((await x.get(desk.id, who)).myAccount).toBeNull()
    expect(JSON.stringify(await x.w.t.admin`select action, details from audit_events where action like 'data.person%'`)).not.toContain(shop.reader)
  })
  test('a wrong password, and an account that can change something, are refused before anything is kept', async () => {
    // the server of a developer takes any password, so it is a wrong name
    const wrong = await enter(noa, `nobody_${shop.reader}`, 'not-the-password')
    expect([wrong.status, wrong.body.error.details.reason]).toEqual([409, 'not_accepted'])
    expect(wrong.text).not.toContain('not-the-password')
    const boss = await enter(noa, `boss_${shop.reader}`)
    expect([boss.status, boss.body.error.details.reason]).toEqual([409, 'may_write'])
    expect((await enter(noa, '')).status).toBe(400)
    expect((await x.w.t.admin`select 1 from data_person_accounts where user_id = ${noa.userId}`).length).toBe(0)
    // and the connection of everybody goes on
    expect((await x.get(desk.id)).state).toBe('ready')
  })
  test('one that gets more rights later asks nothing any more, and the connection of the others goes on', async () => {
    await shop.admin.query(`grant insert on crm.deals to ben_${shop.reader}`)
    x.env.sessions.forgetPerson(x.A, desk.id, ben.userId)
    const refused = await x.ask(desk.id, 'select count(*) from deals', ben)
    expect([refused.state, refused.reason]).toEqual(['failed', 'rows_own_account'])
    await shop.admin.query(`revoke insert on crm.deals from ben_${shop.reader}`)
    expect([(await x.get(desk.id)).state, await count(desk.id, 'select count(*) from deals', mia), await count(desk.id, 'select count(*) from deals', ben)]).toEqual(['ready', 10, 30])
  })
  test('it goes with the person who takes it away, with another place, and with another way to choose the rows', async () => {
    const left = async () => ((await x.w.t.admin`select user_id as id from data_person_accounts where connection_id = ${desk.id}`) as Array<{ id: string }>).map(({ id }) => id).sort()
    expect(await left()).toEqual([mia.userId, ben.userId].sort())
    expect((await x.call(ben, 'DELETE', account(desk.id), undefined, 200)).connection.myAccount).toBeNull()
    expect(await count(desk.id, 'select count(*) from deals', ben)).toBe('refused rows_own_account')
    await x.change(desk.id, { rows: { by: 'own_account', tables: [own('crm', 'deals'), all('crm', 'free'), all('crm', 'tickets')] } })
    expect(await left()).toEqual([mia.userId])
    await x.change(desk.id, { rows: { by: 'column', tables: [own('crm', 'deals', { column: 'seller', is: 'address' })] } })
    expect(await left()).toEqual([])
    expect((await enter(mia, `mia_${shop.reader}`)).body.error.details.reason).toBe('not_own_account')
    await x.change(desk.id, { rows: { by: 'own_account', tables: [own('crm', 'deals'), all('crm', 'free')] } })
    expect((await enter(mia, `mia_${shop.reader}`)).status).toBe(200)
    // the clock by which its times are read is no other place
    const { sign_in: _, ...settings } = (await x.get(desk.id)).settings as Record<string, string | number>
    await x.change(desk.id, { place: { way: 'password', settings: { ...settings, time_zone: 'Europe/Berlin' }, relaySystemId: null } })
    expect([await left(), (await x.get(desk.id)).state, await count(desk.id, 'select count(*) from deals', mia)]).toEqual([[mia.userId], 'ready', 10])
    await x.change(desk.id, { place: { way: 'password', settings: { ...shop.settings(), host: 'localhost' }, relaySystemId: null, secret: { password: PASSWORD } } })
    await x.work()
    expect(await left()).toEqual([])
  })
})

describe('what somebody chooses', () => {
  const patch = async (id: string, rows: unknown, who: Person = x.P.admin) => { const { version } = await x.get(id); const res = await x.api.call(who, 'PATCH', x.at(id), { expectedVersion: version, rows }); return [res.status, ...((res.body.error?.details ?? []) as Array<{ path: string }>).map?.(({ path }) => path) ?? []] }
  test('only what can be held to is kept', async () => {
    expect(await patch(erp.id, { by: 'column', tables: [own('erp', 'invoices')] })).toEqual([400, 'body.rows.tables.0.is', 'body.rows.tables.0.column'])
    expect(await patch(erp.id, { by: 'column', tables: [own('erp', 'invoices', { column: 'nowhere', is: 'field' })] })).toEqual([400, 'body.rows.tables.0.field', 'body.rows.tables.0.column'])
    expect(await patch(erp.id, { by: 'column', tables: [INVOICES, INVOICES] })).toEqual([400, 'body.rows.tables.1'])
    expect(await patch(erp.id, { by: 'column', tables: [all('erp', 'nowhere')] })).toEqual([400, 'body.rows.tables.0'])
    expect(await patch(erp.id, { by: 'somehow', tables: [] })).toEqual([400, 'body.rows.by'])
    expect((await patch(erp.id, { by: 'everyone', tables: [] }, mia))[0]).toBe(403)
    expect((await x.get(erp.id)).rows).toEqual(ERP)
  })
  test('another choice counts for the next question, and stands in the audit log with what it is now', async () => {
    const other = await x.connected(shop.body({ name: 'Other' }), { seen: { schemas: ['erp'], tables: [] } })
    expect(await count(other.id, 'select count(*) from invoices', noa)).toBe(3391)
    await x.change(other.id, { rows: { by: 'column', tables: [INVOICES] } })
    expect([await count(other.id, 'select count(*) from invoices', noa), await count(other.id, 'select count(*) from cities', noa)]).toEqual(['refused rows_no_value', 'refused rows_not_set'])
    await x.change(other.id, { rows: { by: 'everyone', tables: [INVOICES] } })
    expect([await count(other.id, 'select count(*) from invoices', noa), (await x.get(other.id)).rows]).toEqual([3391, { by: 'everyone', tables: [] }])
    expect((await x.audits(other.id)).filter(({ action }) => action === 'data.connection_updated').map(({ details }) => [details.fields, details.rows_by])).toEqual([[['seen'], undefined], [['rows'], 'column'], [['rows'], 'everyone']])
  })
  test('while the company map is off a rule that is there holds and can be changed, and nobody makes a first one', async () => {
    const other = await x.connected(shop.body({ name: 'Without a rule' }), { seen: { schemas: ['erp'], tables: [] } })
    await mapFlag(false)
    try {
      expect(await count(erp.id, 'select count(*) from invoices', noa)).toBe('refused rows_no_value')
      expect((await patch(other.id, { by: 'column', tables: [INVOICES] }))[0]).toBe(403)
      expect(await patch(erp.id, { ...ERP, tables: ERP.tables.slice(0, 3) })).toEqual([200])
      expect(await patch(erp.id, ERP)).toEqual([200])
      expect((await x.api.call(x.P.admin, 'GET', `${peopleAt}${x.A}/data-people`)).status).toBe(200)
      // where there is none, its routes are not there either
      expect((await x.api.call(x.outsider, 'GET', `${peopleAt}${x.c.orgB.id}/data-people`)).status).toBe(403)
    } finally {
      await mapFlag(true)
    }
  })
  test('the release before this one, which knows no rules, opens no table that has one', async () => {
    await x.w.t.admin`update data_tables set state = 'seen' where connection_id = ${erp.id}`
    const states = Object.fromEntries(((await x.w.t.admin`select name, state from data_tables where connection_id = ${erp.id} and schema_name = 'erp'`) as Array<{ name: string; state: string }>).map(({ name, state }) => [name, state]))
    expect(states).toEqual({ invoices: 'rows_not_set', visits: 'rows_not_set', plans: 'rows_not_set', later: 'rows_not_set', open_invoices: 'rows_not_set', cities: 'seen' })
    await x.change(erp.id, { rows: { ...ERP, tables: ERP.tables.toReversed() } })
    await x.change(erp.id, { rows: ERP })
    expect(await count(erp.id, 'select count(*) from visits', mia)).toBe(100)
  })
})

describe('the people', () => {
  test('whoever looks after the databases sees and changes what is kept of them, and nobody else does', async () => {
    for (const who of [mia, x.P.viewer]) expect([(await x.api.call(who, 'GET', `${peopleAt}${x.A}/data-people`)).status, (await x.api.call(who, 'PUT', `${peopleAt}${x.A}/data-people/${who.userId}`, { expectedVersion: 1, fields: { region: ['South'] } })).status]).toEqual([403, 403])
    expect([(await x.api.call(x.outsider, 'GET', `${peopleAt}${x.A}/data-people`)).status, (await x.api.call(x.P.admin, 'PUT', `${peopleAt}${x.A}/data-people/${x.outsider.userId}`, { expectedVersion: 0, fields: { region: ['South'] } })).status]).toEqual([404, 404])
    expect(await personOf(mia)).toMatchObject({ email: 'mia@acme.test', isConfirmed: true, mayAsk: true, groups: ['Sales North'], fields: { region: ['North'] } })
    expect((await personOf(x.P.viewer)).mayAsk).toBe(false)
    const { items, fields: names, nextCursor } = await x.call(x.P.admin, 'GET', `${peopleAt}${x.A}/data-people?query=MIA&limit=1`, undefined, 200)
    expect([items.map(({ id }: DataPerson) => id), names, nextCursor]).toEqual([[mia.userId], [expect.stringMatching(/^region$/i)], null])
  })
  test('page after page gives each of them once', async () => {
    const found: string[] = []
    for (let cursor: string | null = ''; cursor !== null; ) {
      const page: { items: DataPerson[]; nextCursor: string | null } = await x.call(x.P.admin, 'GET', `${peopleAt}${x.A}/data-people?limit=3${cursor ? `&cursor=${cursor}` : ''}`, undefined, 200)
      found.push(...page.items.map(({ id }) => id))
      cursor = page.nextCursor
    }
    const members = ((await x.w.t.admin`select user_id as id from memberships where org_id = ${x.A}`) as Array<{ id: string }>).map(({ id }) => id)
    expect([found.length, [...found].sort()]).toEqual([members.length, members.sort()])
  })
  test('two at the same moment: the second one is told, and the audit log has the names of the fields and no value', async () => {
    const { version } = await personOf(noa)
    const put = (fieldsNow: Record<string, string[]>) => x.api.call(x.P.admin, 'PUT', `${peopleAt}${x.A}/data-people/${noa.userId}`, { expectedVersion: version, fields: fieldsNow })
    const both = await Promise.all([put({ region: ['Secret-Value-1'] }), put({ region: ['Secret-Value-2'] })])
    expect(both.map(({ status }) => status).sort()).toEqual([200, 409])
    expect((await x.api.call(x.P.admin, 'PUT', `${peopleAt}${x.A}/data-people/${noa.userId}`, { expectedVersion: (await personOf(noa)).version, fields: { Region: ['a'], region: ['b'] } })).status).toBe(400)
    await fields(noa, {})
    const events = (await x.w.t.admin`select details, actor_id as actor from audit_events where action = 'data.person_fields_changed' and target_id = ${noa.userId}`) as Array<{ details: object; actor: string }>
    expect(events.at(-1)).toMatchObject({ details: { fields: ['region'] }, actor: x.P.admin.userId })
    expect(JSON.stringify(events)).not.toContain('Secret-Value')
  })
})

describe('try it as somebody', () => {
  test('says for each table how many rows they would get, and why', async () => {
    const tried = await tryAs(erp.id, mia)
    const mine = Number((await truth("select count(*) from erp.invoices where region = 'North'"))[0]![0])
    expect(tried).toEqual({
      state: 'counted', message: null, more: 0, tables: [
        { schema: 'erp', name: 'invoices', rows: mine, of: 3391, only: { column: 'region', values: ['North'] }, message: null },
        { schema: 'erp', name: 'plans', rows: 10, of: 30, only: { column: 'team', values: ['Sales North'] }, message: null },
        { schema: 'erp', name: 'visits', rows: 100, of: 400, only: { column: 'owner', values: ['mia@acme.test'] }, message: null },
      ],
    })
    const none = await tryAs(erp.id, noa)
    expect(none.tables[0]).toMatchObject({ name: 'invoices', rows: null, only: null, message: expect.stringContaining('a value for "region"') })
    expect((await tryAs(crm.id, mia)).tables.map(({ name, rows, message }) => [name, rows, message === null])).toEqual([['all_tickets', null, false], ['my_tickets', 30, true], ['tickets', 30, true]])
  })
  test('who may not ask, everybody the same, and the account of somebody else, are said and nothing is counted', async () => {
    const same = await x.connected(shop.body({ name: 'Same for all' }), { seen: { schemas: ['erp'], tables: [] }, audience: { of: 'people', people: [ben.userId] } })
    expect([(await tryAs(same.id, ben)).state, (await tryAs(same.id, mia)).state, (await tryAs(same.id, x.P.viewer)).state, (await tryAs(desk.id, mia)).state]).toEqual(['same', 'may_not', 'may_not', 'own_account'])
    expect((await x.w.t.admin`select 1 from data_questions`).length).toBe(0)
    expect((await x.api.call(x.P.admin, 'POST', `${x.at(erp.id)}/row-tries`, { personId: x.outsider.userId })).status).toBe(400)
    expect([(await x.api.call(mia, 'POST', `${x.at(erp.id)}/row-tries`, { personId: ben.userId })).status, (await x.api.call(x.outsider, 'POST', `${x.at(erp.id)}/row-tries`, { personId: ben.userId })).status]).toEqual([403, 404])
  })
  test('each one stands in the audit log and its questions in the record of whoever tried', async () => {
    await tryAs(erp.id, mia)
    expect((await x.audits(erp.id)).findLast(({ action }) => action === 'data.rows_tried')!.details).toEqual({ connection: 'ERP', person: mia.userId, state: 'counted', tables: 3 })
    const asked = (await x.w.t.admin`select user_id as id, title from data_questions`) as Array<{ id: string; title: string }>
    expect([asked.length, asked.every(({ id, title }) => id === x.P.admin.userId && !title.includes('mia'))]).toEqual([3, true])
  })
})

describe('in a chat', () => {
  const runner = async (workspace: string, who: Person, statement: string, more: object = {}) => {
    const res = await x.runner(workspace)('data/ask', { personId: who.userId, id: Bun.randomUUIDv7(), sessionId: 'session-1', connection: 'ERP', title: 'A question', statement, isEstimate: false, ...more })
    const line = RunnerDataLine.parse(JSON.parse((await res.text()).trimEnd().split('\n').at(-1)!))
    return line.line === 'answer' ? line.answer : line
  }
  const join = (workspace: string, who: Person) => x.w.t.admin`insert into workspace_access (workspace_id, org_id, user_id, role) values (${workspace}, ${x.A}, ${who.userId}, 'editor')`

  test('the agent of a person gets their rows, and is told that there can be others', async () => {
    const workspace = await x.workspace(mia)
    const answer = await runner(workspace, mia, 'select count(*) as n from visits')
    expect(answer).toMatchObject({ state: 'ok', rows: { rows: [['100']], notes: [expect.stringContaining('There can be others')] } })
    const described = RunnerData.parse(await (await x.runner(workspace)('data', { personId: mia.userId, what: 'describe', connection: 'ERP', table: 'invoices' })).json())
    expect(described.named).toMatchObject([{ name: 'invoices', rows: null }])
    const tables = RunnerData.parse(await (await x.runner(workspace)('data', { personId: mia.userId, what: 'describe', connection: 'ERP' })).json()).tables!
    expect(tables.items.map(({ name, rows }) => [name, rows === null])).toEqual([['cities', false], ['invoices', true], ['plans', true], ['visits', true]])
  })
  test('where somebody reads along who may see less, nothing is given, and what is the same for everybody is', async () => {
    const workspace = await x.workspace(mia)
    await join(workspace, ben)
    const refused = await runner(workspace, mia, 'select count(*) from invoices')
    // a runner of the release before knows only reasons of its own
    expect(refused).toMatchObject({ state: 'refused', reason: 'no_right', rows: null, message: expect.stringContaining('others who may see fewer of them read this chat too') })
    expect(await runner(workspace, mia, 'select count(*) as n from cities')).toMatchObject({ state: 'ok' })
    await fields(ben, { region: ['North', 'South', 'East'] })
    expect(await runner(workspace, mia, 'select count(*) from invoices')).toMatchObject({ state: 'ok' })
    expect(await runner(workspace, ben, 'select count(*) from invoices')).toMatchObject({ state: 'refused' })
    await fields(ben, { region: ['South', 'East'] })
  })
  test('others in the workspace see that it was asked, and none of its numbers', async () => {
    const workspace = await x.workspace(mia)
    await runner(workspace, mia, 'select count(*) as n from invoices')
    await join(workspace, ben)
    const list = async (who: Person) => (await x.call(who, 'GET', `/api/v1/orgs/${x.A}/workspaces/${workspace}/data-questions`, undefined, 200)).items[0]
    expect(await list(ben)).toMatchObject({ state: 'ok', rows: null, statedBytes: null, readBytes: null, usd: null, ms: null, message: null })
    expect(await list(mia)).toMatchObject({ state: 'ok', rows: 1, statedBytes: expect.any(Number), ms: expect.any(Number) })
  })
})

describe('a chat whose answers go somewhere else', () => {
  const ask = async (workspace: string, more: object, statement = 'select count(*) as n from visits') => {
    const res = await x.runner(workspace)('data/ask', { personId: mia.userId, id: Bun.randomUUIDv7(), sessionId: 'session-1', connection: 'ERP', title: 'A question', statement, isEstimate: false, ...more })
    const line = RunnerDataLine.parse(JSON.parse((await res.text()).trimEnd().split('\n').at(-1)!))
    if (line.line !== 'answer') throw new Error(JSON.stringify(line))
    return line.answer.state === 'ok' ? line.answer.rows!.rows[0]![0] : [line.answer.state, line.answer.message]
  }
  const NOTHING = ['refused', expect.stringContaining('goes to others, such as a channel')]
  const thread = async (workspace: string, runnerThreadId: string, door: string, isService = false): Promise<string> => {
    const id = Bun.randomUUIDv7()
    await x.w.t.admin`insert into cowork_threads (id, org_id, workspace_id, acts_for, door, door_key, is_service, title, workspace_choice, budget_usd, state, runner_thread_id) values (${id}, ${x.A}, ${workspace}, ${mia.userId}, ${door}, ${id}, ${isService}, 'A thread', 'named', 5, 'working', ${runnerThreadId})`
    return id
  }
  test('a channel, a pull request, a ticket and a token of the organisation get nothing that depends on a person', async () => {
    const workspace = await x.workspace(mia)
    for (const [door, isService] of [['slack', false], ['teams', false], ['comment', false], ['ticket', false], ['alert', false], ['api', true]] as const) {
      const chat = `chat-${door}`
      await thread(workspace, chat, door, isService)
      expect([door, await ask(workspace, { sessionId: chat })]).toEqual([door, NOTHING])
      // also a session that works for that chat
      expect([door, await ask(workspace, { sessionId: 'helper', chatId: chat })]).toEqual([door, NOTHING])
      expect([door, await ask(workspace, { sessionId: chat }, 'select count(*) as n from cities')]).toEqual([door, '3'])
    }
    // another chat of the same workspace is hers alone
    expect(await ask(workspace, {})).toBe('100')
    for (const door of ['cli', 'mcp', 'voice', 'api']) {
      await thread(workspace, `own-${door}`, door)
      expect([door, await ask(workspace, { sessionId: `own-${door}`, from: [`door:${door}`] })]).toEqual([door, '100'])
    }
  })
  test('what the platform has no thread of counts by the word of the runner, and only the ways that are private for certain are', async () => {
    const workspace = await x.workspace(mia)
    for (const from of [['door:slack'], ['door:cli', 'door:comment'], ['door:api'], ['door:something_new']]) expect([from, await ask(workspace, { from })]).toEqual([from, NOTHING])
    for (const from of [[], ['door:cli'], ['door:mcp', 'door:voice']]) expect([from, await ask(workspace, { from })]).toEqual([from, '100'])
  })
  test('a private chat with the bot is hers', async () => {
    const workspace = await x.workspace(mia)
    const [program, room, account] = [Bun.randomUUIDv7(), Bun.randomUUIDv7(), Bun.randomUUIDv7()]
    const now = new Date()
    await x.w.t.admin`insert into cowork_chat_programs (id, org_id, kind, name, outside_id, created_at, updated_at) values (${program}, ${x.A}, 'slack', 'Acme', ${program}, ${now}, ${now})`
    await x.w.t.admin`insert into cowork_chat_rooms (id, org_id, program_id, outside_id, created_at, updated_at) values (${room}, ${x.A}, ${program}, 'C1', ${now}, ${now})`
    await x.w.t.admin`insert into cowork_chat_accounts (id, org_id, program_id, outside_id, name, user_id, linked_at, created_at, updated_at) values (${account}, ${x.A}, ${program}, 'U1', 'Mia', ${mia.userId}, ${now}, ${now}, ${now})`
    const talk = async (chat: string, roomId: string | null) => {
      const id = await thread(workspace, chat, 'slack')
      await x.w.t.admin`insert into cowork_chat_conversations (id, org_id, program_id, place, room_id, account_id, thread_id, created_at, updated_at) values (${Bun.randomUUIDv7()}, ${x.A}, ${program}, ${chat}, ${roomId}, ${account}, ${id}, ${now}, ${now})`
    }
    await talk('private', null)
    await talk('in-a-room', room)
    expect([await ask(workspace, { sessionId: 'private', from: ['door:slack'] }), await ask(workspace, { sessionId: 'in-a-room' })]).toEqual(['100', NOTHING])
  })
  test('where such an answer stands nobody else gets in later, until everybody sees the same rows', async () => {
    const workspace = await x.workspace(mia)
    const own = (chatId: string | null = null) => x.w.t.db.withOrg(x.A, (tx) => ownAnswerIn(tx, { workspaceId: workspace, chatId }), { name: 'test' })
    await ask(workspace, { sessionId: 'open' }, 'select count(*) as n from cities')
    await ask(workspace, { sessionId: 'refused' }, 'select count(*) as n from later')
    expect(await own()).toBeNull()
    await ask(workspace, { sessionId: 'helper', chatId: 'mine' }, 'select count(*) as n from visits v join cities c on c.id = v.id')
    expect([await own(), await own('mine'), await own('helper'), await own('open')]).toEqual(['erp.visits', 'erp.visits', null, null])
    await x.change(erp.id, { rows: { ...ERP, tables: [...ERP.tables.filter(({ name }) => name !== 'visits'), all('erp', 'visits')] } })
    expect(await own()).toBeNull()
    await x.change(erp.id, { rows: ERP })
  })
})

describe('on a page and by the clock', () => {
  const LOOK: DataAnswerLook = { question: 'How much?', unit: null, period: null, dataUntil: 'until the 31st', why: 'North sold 12 more', valueColumn: null, labelColumn: null, seriesColumn: null, row: 'last', checkColumn: null, checkedHow: null, because: 'no second way: 847 rows' }
  const at = (id = '') => `/api/v1/orgs/${x.A}/data-pages${id && `/${id}`}`
  const keep = async (who: Person, statement: string) => (await x.call(who, 'POST', at(), { id: Bun.randomUUIDv7(), title: 'A page', look: LOOK, asked: (await x.ask(erp.id, statement, who)).id, checked: null, opensWith: 'kept', workspaceId: null, sessionId: null, notes: [] }, 200)).page

  test('somebody else who opens it gets their own number, and not what was kept or said about the numbers of the first', async () => {
    const page = await keep(mia, 'select count(*) as n from invoices')
    const mine = String((await truth("select count(*) from erp.invoices where region = 'North'"))[0]![0])
    expect([page.kept.value, page.look.why]).toEqual([mine, 'North sold 12 more'])
    const theirs = (await x.call(ben, 'GET', at(page.id), undefined, 200)).page
    expect([theirs.kept, theirs.look.why, theirs.look.because, theirs.look.dataUntil]).toEqual([null, null, null, null])
    const opened = await x.call(ben, 'POST', `${at(page.id)}/answers`, {}, 200)
    expect(opened.card.value).toBe(String((await truth("select count(*) from erp.invoices where region in ('South', 'East')"))[0]![0]))
    expect(JSON.stringify(opened)).not.toContain('847 rows')
    expect((await x.call(noa, 'POST', `${at(page.id)}/answers`, {}, 200))).toMatchObject({ card: null, no: { why: 'closed', message: expect.stringContaining('a value for "region"') } })
    // who has the same rows sees the same number
    await fields(noa, { region: ['North'] })
    expect((await x.call(noa, 'GET', at(page.id), undefined, 200)).page.kept.value).toBe(mine)
    await fields(noa, {})
  })
  test('what the database decides belongs to its person, also when two have the same rows', async () => {
    const page = (await x.call(mia, 'POST', at(), { id: Bun.randomUUIDv7(), title: 'Tickets', look: LOOK, asked: (await x.ask(crm.id, 'select count(*) as n from tickets', mia)).id, checked: null, opensWith: 'kept', workspaceId: null, sessionId: null, notes: [] }, 200)).page
    expect(page.kept.value).toBe('30')
    expect((await x.call(ben, 'GET', at(page.id), undefined, 200)).page.kept).toBeNull()
  })
})
