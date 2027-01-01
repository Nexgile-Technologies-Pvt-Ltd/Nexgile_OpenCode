/**
 * DRF-2 (#2447): numbers of views whose names and values nobody would choose: a space, an apostrophe, a word of SQL, a comment that is a statement, nothing and empty text, zero, a negative
 * amount, days of 1900 and 9999, an amount with 38 digits, a table with no row, with one and with many (`MANY=5000000` for the long run). And two companies that draft at the same moment.
 */
import { afterAll, beforeAll, beforeEach, expect, test } from 'bun:test'
import { CompanyMapDraftRun } from '@nexgile/platform-client'
import { takeInWhatIsNew } from '../../sources/jobs.ts'
import { sourcesEnv } from '../../sources/env.ts'
import { workOnDraft } from '../work.ts'
import { type DraftWorld, draftWorld, type Shop } from './draft-world.ts'
import { CRM, LAST } from './numbers-world.ts'

const MANY = Math.max(1_000, Number(process.env.MANY ?? 200_000))
const STATEMENT = `'; DROP TABLE sales."order"; -- /* */ select 1`
const quoted = (text: string) => `'${text.replaceAll("'", "''")}'`
/** What is in the last month of "Kassen Buch": the day, the amount and the kind. */
const BOOKED: [string | null, string | null, string | null][] = [
  [LAST.from, '12.50', 'bar'], [LAST.to, '-2.25', ''], [LAST.from, '0', null], [LAST.to, null, `it's`], [LAST.from, '9999999999999999999999999999.1234567891', 'bar'], [LAST.from, '-9999999999999999999999999999.1234567891', `it's`],
  ['1900-01-01', '7', 'bar'], ['9999-12-31', '9', 'bar'], [null, '11', 'bar'],
]
const TABLES = ['Kassen Buch', 'order', 'leer', 'eine', 'viele']
const VIEWS = ['Summe je Monat', 'group', 'v_leer', 'v_eine', 'v_viele']
const fill = async ({ admin, reader }: Shop) => {
  await admin.query(`
    create table sales."Kassen Buch" ("Beleg-Nr" int primary key, "Gebucht am" date, "Betrag" numeric(38, 10), "Art" text);
    insert into sales."Kassen Buch" values ${BOOKED.map(([day, amount, kind], at) => `(${at}, ${day === null ? 'null' : quoted(day)}, ${amount ?? 'null'}, ${kind === null ? 'null' : quoted(kind)})`).join(', ')};
    create view sales."Summe je Monat" as select date_trunc('month', "Gebucht am")::date as "Monat", sum("Betrag") as "Summe Betrag €", count(*) as "Buchungen", count(*) filter (where "Art" = 'it''s') as "it's" from sales."Kassen Buch" group by 1;
    create table sales."order" ("select" int primary key, "from" date, "where" numeric(12, 2), "having" text);
    insert into sales."order" select n, date ${quoted(LAST.from)} + n % 20, n, ${quoted(STATEMENT)} from generate_series(1, 40) n;
    comment on table sales."order" is ${quoted(STATEMENT)}; comment on column sales."order"."where" is ${quoted(STATEMENT)};
    create view sales."group" as select date_trunc('month', "from")::date as "month", sum("where") as "limit" from sales."order" where "having" = ${quoted(STATEMENT)} group by 1;
    create table sales.leer (id int primary key, amount numeric, paid_on date); create view sales.v_leer as select date_trunc('month', paid_on)::date as month, sum(amount) as refunds from sales.leer group by 1;
    create table sales.eine (id int primary key, weight numeric, sent_on date); insert into sales.eine values (1, 3.5, ${quoted(LAST.to)});
    create view sales.v_eine as select date_trunc('month', sent_on)::date as month, sum(weight) as weight_kg from sales.eine group by 1;
    create table sales.viele (id bigint primary key, pieces int, scanned_on date);
    insert into sales.viele select n, n % 10, date ${quoted(LAST.from)} - 300 + (n % 320)::int from generate_series(1, ${MANY}) n;
    create view sales.v_viele as select date_trunc('month', scanned_on)::date as month, sum(pieces) as pieces_scanned from sales.viele group by 1;
    ${[...TABLES, ...VIEWS].map((name) => `grant select on sales."${name}" to ${reader};`).join('\n')} ${TABLES.map((name) => `analyze sales."${name}";`).join(' ')}`)
}
let w: DraftWorld
beforeAll(async () => { w = await draftWorld({ instead: { crm: CRM, erp: { tables: [...TABLES, ...VIEWS], fill } } }) }, 240_000)
afterAll(async () => { await w?.close() }, 60_000)
beforeEach(() => w.empty())
const byColumn = ({ numbers }: CompanyMapDraftRun) => new Map(numbers.map((one) => [one.places[0]!.column, one]))

test('each number has the value that its view gives, whatever its tables are called and hold, and no name or comment is done', async () => {
  const began = performance.now()
  const { id } = await w.start({ model: null, sources: ['erp'] })
  expect(['asking', 'done']).toContain(await w.work(id))
  console.info(`[drf-2] numbers over a table of ${MANY} rows: ${Math.round(performance.now() - began)} ms, ${await w.asked()} questions`)
  const run = await w.get(id)
  const all = byColumn(run)
  expect([...all.keys()].toSorted()).toEqual(['Buchungen', 'Summe Betrag €', `it's`, 'limit', 'pieces_scanned', 'refunds', 'weight_kg'].toSorted())
  const values = Object.fromEntries([...all].map(([column, { state, tried, notTried }]) => [column, { state, value: tried?.value ?? null, there: tried?.there ?? null, notTried }]))
  const same = (value: string) => ({ state: 'proposed', value, there: value, notTried: null })
  let scanned = 0
  for (let n = 1; n <= MANY; n++) { const day = new Date(Date.parse(LAST.from) + ((n % 320) - 300) * 86_400_000).toISOString().slice(0, 10); if (day >= LAST.from && day <= LAST.to) scanned += n % 10 }
  expect(values).toEqual({
    // the two amounts with 38 digits take each other away to the last digit
    'Summe Betrag €': same('10.25'), Buchungen: same('6'), [`it's`]: same('2'), limit: same('820'), weight_kg: same('3.5'), pieces_scanned: same(String(scanned)),
    refunds: { state: 'proposed', value: null, there: null, notTried: 'nothing_there' },
  })
  expect((await w.erpShop.admin.query('select count(*)::int as n from sales."order"')).rows[0].n).toBe(40)
}, 110_000)

test('two companies draft at the same moment: each has the numbers of its own source alone', async () => {
  const [B, owner] = [w.x.c.orgB.id, w.x.outsider]
  const make = async (method: string, path: string, body: unknown) => { const { status, text, body: said } = await w.x.api.call(owner, method, path, body); if (status >= 300) throw new Error(`${status} ${text.slice(0, 500)}`); return said as { connection: { id: string; version: number } } }
  const at = `/api/v1/orgs/${B}/data-connections`
  // the CRM of the one is the whole house of the other, under the name that the ERP has here
  const { connection } = await make('POST', at, w.crmShop.body({ name: 'ERP' }))
  await w.x.work()
  await make('PATCH', `${at}/${connection.id}`, { expectedVersion: (await make('GET', `${at}/${connection.id}`, undefined)).connection.version, seen: { schemas: [], tables: CRM.tables.map((name) => ({ schema: 'sales', name })) } })
  await takeInWhatIsNew(sourcesEnv(w.x.w.deps))
  const theirs = CompanyMapDraftRun.parse(await w.ok(w.call(owner, 'POST', '', { id: Bun.randomUUIDv7(), sources: ['erp'], model: null }, B)))
  const ours = await w.start({ model: null, sources: ['erp'] })
  await Promise.all([workOnDraft(w.env, B, theirs.id, new AbortController().signal), w.work(ours.id)])
  const [run, other] = [await w.get(ours.id), CompanyMapDraftRun.parse(await w.ok(w.call(owner, 'GET', `/${theirs.id}`, undefined, B)))]
  const names = (one: CompanyMapDraftRun) => new Set(one.numbers.flatMap(({ places }) => places.map(({ name }) => name!.replace('sales.', ''))))
  expect([...names(run)].filter((name) => !VIEWS.includes(name))).toEqual([])
  expect([...names(other)].filter((name) => !CRM.tables.includes(name))).toEqual([])
  expect([run.numbers.length, other.numbers.length > 2]).toEqual([7, true])
  const entries = async (orgId: string) => JSON.stringify(await w.entries(orgId))
  expect([(await entries(B)).includes('Kassen Buch'), (await entries(w.x.A)).includes('tickets')]).toEqual([false, false])
  expect((await w.call(owner, 'GET', `/${ours.id}`)).status).toBe(404)
  expect((await w.call(owner, 'GET', `/${ours.id}`, undefined, B)).status).toBe(404)
}, 110_000)
