/**
 * DRF-1 (#2446): a draft over tables with names and values that nobody would choose: a space, an apostrophe, a quote, a word of SQL, a comment that is a statement, no row, one row, rows
 * of 1900 and 9999, amounts with 38 digits, and a table with many rows. `MANY=5000000` for the long run.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { type DraftWorld, draftWorld, OF_A_ROW, type Shop } from './draft-world.ts'

const MANY = Math.max(1_000, Number(process.env.MANY ?? 200_000))
const STATEMENT = `'; DROP TABLE sales.accounts; -- /* */ select 1`
const ODD = ['Kunden Liste', 'order', `O'Brien "Lights"`, 'without_rows', 'one_row', 'many_rows', 'Żółć_灯_😀']
const q = (name: string) => `sales."${name.replaceAll('"', '""')}"`

let w: DraftWorld
beforeAll(async () => {
  w = await draftWorld({ isTwice: false, more: { tables: ODD, fill: async ({ admin, reader }: Shop) => {
    await admin.query(`
      create table ${q('Kunden Liste')} ("Kunden-Nr" text primary key, "Gültig ab" date, "Betrag" numeric(38, 10), "Notiz" text);
      insert into ${q('Kunden Liste')} select id, case when n % 3 = 0 then date '1900-01-01' when n % 3 = 1 then date '9999-12-31' end,
        case n % 4 when 0 then 0 when 1 then -12.5 when 2 then 9999999999999999999999999999.1234567891 end, case n % 3 when 0 then '' when 1 then 'it''s' end
        from (select id, row_number() over (order by id) as n from sales.accounts) a where n <= 300;
      create table ${q('order')} ("select" int primary key, "from" text references sales.accounts(id), "where" text);
      insert into ${q('order')} select n, id, ${`'${STATEMENT.replaceAll("'", "''")}'`} from (select id, row_number() over (order by id) as n from sales.accounts) a;
      comment on table ${q('order')} is '${STATEMENT.replaceAll("'", "''")}';
      comment on column ${q('order')}."from" is '${STATEMENT.replaceAll("'", "''")}';
      create table ${q(`O'Brien "Lights"`)} ("it's" text primary key, "who's" text, "said ""so""" text);
      insert into ${q(`O'Brien "Lights"`)} select 'L' || n, id, id from (select id, row_number() over (order by id) as n from sales.accounts) a;
      create table ${q('without_rows')} (id int primary key, account_id text);
      create table ${q('one_row')} (id int primary key, account_id text);
      insert into ${q('one_row')} select 1, min(id) from sales.accounts;
      create table ${q('many_rows')} (id bigint primary key, account_id text, made_at timestamptz);
      insert into ${q('many_rows')} select n, 'C-' || (77310000 + (n % 400) * 37), timestamptz '2026-01-01' + n * interval '1 second' from generate_series(1, ${MANY}) n;
      create table ${q('Żółć_灯_😀')} ("番号" int primary key, "Köln?" text references sales.accounts(id));
      insert into ${q('Żółć_灯_😀')} select n, id from (select id, row_number() over (order by id) as n from sales.accounts) a;
      ${ODD.map((name) => `grant select on ${q(name)} to ${reader}; analyze ${q(name)};`).join('\n')}`)
  } } })
}, 240_000)
afterAll(async () => { await w?.close() }, 60_000)

test('each of them is drafted with its own name, nothing that a name or a comment says is done, and no value of a row stands anywhere', async () => {
  const began = performance.now()
  const run = await w.start()
  expect(await w.work(run.id)).toBe('asking')
  // a second list with the numbers of the accounts is a question for a person
  const asking = await w.get(run.id)
  expect(asking.questions.map(({ options }) => options.map(({ text }) => text))).toEqual([['accounts', 'Kunden Liste']])
  expect((await w.answer(run.id, asking.questions[0]!.id, '1')).status).toBe(200)
  expect(await w.work(run.id)).toBe('done')
  console.info(`[drf-1] a draft with a table of ${MANY} rows: ${Math.round(performance.now() - began)} ms, ${await w.asked()} questions`)

  const entries = await w.entries()
  const tables = entries.flatMap(({ key, content }) => (key.startsWith('object/') ? [content.table as string] : []))
  expect(tables.toSorted()).toEqual(expect.arrayContaining(ODD.slice(1).map((name) => `sales.${name}`).toSorted()))
  expect((await w.get(run.id)).leftOut).toContainEqual({ source: 'crm', table: 'sales.Kunden Liste', why: 'same_as', instead: 'sales.accounts', said: null })
  const links = entries.flatMap(({ key, content }) => (key.startsWith('link/') ? [[content.source].flat().map((source) => (source as { place: string }).place.replaceAll('sales.', '')).join(' | ')] : []))
  expect(links.toSorted()).toEqual([
    `O'Brien "Lights".who's = accounts.id`, 'VBAK.KUNNR = KNA1.KUNNR', 'VBAP.VBELN = VBAK.VBELN',
    // the CRM has a table of orders of its own, and its calls name those of the ERP
    'calls.order_ref | VBAK.VBELN',
    'contacts.account_id = accounts.id', 'deals.belongs = accounts.id', 'many_rows.account_id = accounts.id', 'one_row.account_id = accounts.id', 'order.from = accounts.id', 'without_rows.account_id = accounts.id', 'Żółć_灯_😀.Köln? = accounts.id',
  ])
  // what the names and the comments say was not done, and stands as a text
  expect((await w.crmShop.admin.query('select count(*)::int as n from sales.accounts')).rows[0].n).toBe(400)
  expect(entries.find(({ content }) => content.table === 'sales.order')!.content).toMatchObject({ description: STATEMENT, key: ['select'] })
  const done = await w.get(run.id)
  expect(JSON.stringify([done, entries])).not.toMatch(OF_A_ROW)
  // each name was asked as it is: only a column with a quote in its name is never asked
  const refused = (await w.w.t.admin`select reason, statement from data_questions where reason is not null`) as Array<{ reason: string; statement: string }>
  expect(refused.filter(({ statement }) => !statement.includes('said ""so""')).map(({ reason, statement }) => [reason, statement.slice(0, 300)])).toEqual([])
}, 120_000)
