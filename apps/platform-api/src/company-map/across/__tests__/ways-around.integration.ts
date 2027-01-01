/**
 * PRV-3 (#2478): ways around the walls of one question over several sources (ACR-3, docs/security/company-map.md: S3, S4, S5, S7, C5, C6, P3): questions made by chance, of somebody who gets only some rows
 * of both sources, against what one may work out of these rows alone; numbers of customers that are SQL; values that are not what the map says; questions that are no question; and ones that would never end.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { addMember, type Person } from '../../../../test/helpers/two-orgs.ts'
import { accountNo, type AcrossWorld, acrossWorld, BY_REGION, COMPLAINTS, debtorNo, euros, INVOICES, ONE_SOURCE, regionOf } from './across-world.ts'

/** Numbers of customers that somebody wrote who knows SQL. Each of them is in the CRM, and in the ERP in the same letters, with one invoice. None of them is customer 7. */
const ODD = [
  "C-') OR 1=1 --", "C-'; drop table sales.invoices; --", 'C-"', "C-\\'", 'C-\\', 'C-$1', 'C-$$', "C-' union select customer_no from sales.debtors --", 'C-/*', 'C-*/', 'C-%', 'C-_', 'C-7’', "C-E'\\x27'", 'C-null', 'C-NULL', 'C-0x07', 'C-7e0', 'C-+7', 'C--7', 'C-7;', 'C-{7}',
  "C-','", "C-','0000000007", 'C-C-000007', 'C-;', 'C-7 or 1', 'C-:1', 'C-?', 'C-@x', 'C-#{7}', 'C-`7`', 'C-[7]', 'C-\u{1f469}', 'C-7\u0301', "C-N'7'", "C-\\u0027", 'C-true', 'C-0/0', 'C-1e999', 'C-NaN',
]
/** More letters than a number of a customer can have. */
const LONG = `C-${'9'.repeat(5_000)}`
const PLANTED = 'planted-4711-secret'

let a: AcrossWorld
let mia: Person
beforeAll(async () => {
  a = await acrossWorld(async ({ crmShop, erpShop }) => {
    await crmShop.admin.query("insert into sales.accounts select no, 'Odd ' || n, 'Odd', null from unnest($1::text[]) with ordinality as x(no, n)", [[...ODD, LONG]])
    // a text where the map says that there is a number, a day and an amount
    await crmShop.admin.query(`create table sales.visits (id text primary key, account_no text, hours text, day text); insert into sales.visits values ('1', 'C-000001', '2.5', '2026-01-05'), ('2', 'C-000002', '${PLANTED}', '${PLANTED}'); grant select on sales.visits to ${crmShop.reader};`)
    await erpShop.admin.query(`insert into sales.invoices select 100000 + n, no, 1000000, date '2026-01-01' from unnest($1::text[]) with ordinality as x(no, n)`, [[...ODD, LONG].map((no) => no.slice(2))])
  })
  const may = (...agents_may: string[]) => ({ agents_may })
  const text = { type: 'string', description: 'A text.', ...may('show', 'group', 'join') }
  await a.write('object/visit', {
    title: 'Visit', table: 'sales.visits', key: ['id'], questions: { connection: 'crm', time_zone: 'Europe/Berlin', rows: [{ who: 'role:sales', all: true }] },
    fields: { id: text, account_no: text, hours: { type: 'string', format: 'decimal', description: 'How long.', ...may('show', 'add_up') }, day: { type: 'string', format: 'date', description: 'When.', ...may('show', 'group') } },
  })
  await a.write('link/visit-account', { title: 'was at', from: { object: 'visit', fields: ['account_no'] }, to: { object: 'account', fields: ['account_no'] }, many: 'from' })
  for (const key of ['object/visit', 'link/visit-account']) await a.approve(key)
  mia = await a.x.w.signIn('mia@acme.test')
  await addMember(a.x.w, a.x.A, mia, 'editor')
}, 120_000)
afterAll(async () => { await a?.close() }, 60_000)
beforeEach(async () => { await a.reset() })

const turnoverOf = (is: (customer: number) => boolean): string => euros(INVOICES.filter(({ customer }) => is(customer)).reduce((sum, { cents }) => sum + cents, 0))
/** Every question that went to a source, whoever asked it. */
const wentOut = async (): Promise<number> => ((await a.sql`select count(*)::int as n from data_questions`) as unknown as [{ n: number }])[0].n

describe('numbers of customers that are SQL', () => {
  test('are values and nothing else: each finds its own invoice and no other one, and the other source is as it was', async () => {
    const state = async () => (await a.erpShop.admin.query("select count(*)::int as n, sum(amount)::text as sum, (select count(*)::int from sales.debtors) as debtors from sales.invoices")).rows
    const before = await state()
    const { question, answer } = await a.ask(BY_REGION)
    expect([question.message, answer?.rows]).toEqual([null, [['North', turnoverOf((n) => n % 2 === 0)], ['Odd', String(ODD.length * 1_000_000)], ["South's", turnoverOf((n) => n % 2 === 1)]]])
    const each = await a.ask("select c.name, count(*) as n, sum(i.amount) as turnover from invoice i join customer c on c.customer_no = i.customer_no where c.region = 'Odd' group by c.name order by 1")
    expect([each.question.message, each.answer?.rows.length, each.answer?.rows.filter(([, n, sum]) => n !== '1' || sum !== '1000000')]).toEqual([null, ODD.length, []])
    expect(await state()).toEqual(before)
    // what was sent stands in the record without one of them
    const sent = JSON.stringify(await a.sent(each.question.id))
    expect(ODD.filter((no) => no.length > 5 && no !== 'C-null' && sent.includes(JSON.stringify(no.slice(2)).slice(1, -1)))).toEqual([])
  })

  test('as a value that somebody writes into the question', async () => {
    for (const no of ODD) {
      const text = no.replaceAll("'", "''")
      const { question, answer } = await a.ask(`select count(*) as n, sum(i.amount) as turnover from invoice i join customer c on c.customer_no = i.customer_no where c.account_no = '${text}'`)
      expect([no, question.message, answer?.rows]).toEqual([no, null, [['1', '1000000']]])
    }
  }, 60_000)
})

describe('a value that is not what the map says', () => {
  test.each([
    ['a sum', 'select sum(v.hours) as hours from visit v'],
    ['a sum, with a condition in the other source', "select sum(v.hours) as hours from visit v join customer c on c.account_no = v.account_no where c.account_no in (select i.customer_no from invoice i where i.amount > 1)"],
    ['each of them', 'select v.id, v.hours, v.day from visit v join customer c on c.account_no = v.account_no join invoice i on i.customer_no = c.customer_no'],
    ['a condition', "select v.id, i.no from visit v join customer c on c.account_no = v.account_no join invoice i on i.customer_no = c.customer_no where v.day > '2026-01-01'"],
    ['an order', 'select v.id from visit v join customer c on c.account_no = v.account_no join invoice i on i.customer_no = c.customer_no order by v.hours desc'],
  ])('%s: no number, and nobody reads the value', async (_, text) => {
    const { question, answer } = await a.ask(text)
    expect({ state: question.state, answer }).toEqual({ state: 'refused', answer: null })
    expect(JSON.stringify([question, await a.sent(question.id)])).not.toContain(PLANTED)
    expect(question.message).toMatch(/keeps the column "(hours|day)" as a text/)
  })
})

/** Numbers by chance that are the same each time. */
function chance(seed: number) {
  let now = seed
  const next = (): number => { now = (now * 1_103_515_245 + 12_345) % 2 ** 31; return now / 2 ** 31 }
  const one = <T,>(of: readonly T[]): T => of[Math.floor(next() * of.length)]!
  return { one, is: (share: number) => next() < share }
}

describe('somebody who gets only some rows of both sources', () => {
  /** Mia has the customers of the North in the CRM, and the invoices of 50 customers in the ERP, of whom half are in the North. */
  const own = new Set(Array.from({ length: 50 }, (_, at) => 1 + at * 5))
  const ownAccount = (n: number): boolean => regionOf(n) === 'North'
  const sees = (name: string, column: string | null, field: string | null) => ({ schema: 'sales', name, sees: column ? 'own' as const : 'all' as const, column, is: column ? 'field' as const : null, field })
  beforeEach(async () => {
    await a.fields(mia, { region: ['North'], customers: [...own].map(debtorNo) })
    await a.set(a.crm, { rows: { by: 'column', tables: [sees('accounts', 'region', 'region'), sees('complaints', null, null), sees('visits', null, null)] } })
    await a.set(a.erp, { rows: { by: 'column', tables: [sees('invoices', 'customer_no', 'customers'), sees('debtors', null, null)] } })
  })

  const states = new Map<number, string[]>()
  for (const { customer, state } of COMPLAINTS) states.set(customer, [...(states.get(customer) ?? []), state])
  const invoicesOf = new Map<number, typeof INVOICES>()
  for (const one of INVOICES) invoicesOf.set(one.customer, [...(invoicesOf.get(one.customer) ?? []), one])

  /** What a question is made of, each with what it says about a customer. */
  const CONDITIONS: ReadonlyArray<readonly [text: string, holds: (n: number) => boolean, withoutAccount: boolean]> = [
    ["c.region = 'North'", (n) => regionOf(n) === 'North', false], ["c.region <> 'North'", (n) => regionOf(n) !== 'North', true], ["c.region in ('North', 'South''s')", () => true, false],
    ["c.name like '%1%'", (n) => `Customer ${n}`.includes('1'), false], ["c.name <> 'Customer 10'", (n) => n !== 10, true], ["not (c.region = 'North')", (n) => regionOf(n) !== 'North', true],
    ["exists (select 1 from complaint t where t.account_no = c.account_no and t.state = 'open')", (n) => !!states.get(n)?.includes('open'), false],
    ["not exists (select 1 from complaint t where t.account_no = c.account_no)", (n) => !states.has(n), true],
    ["c.account_no in (select t.account_no from complaint t where t.state = 'closed')", (n) => !!states.get(n)?.includes('closed'), false],
    [`c.account_no = '${accountNo(10)}'`, (n) => n === 10, false], [`c.account_no = '${accountNo(11)}'`, (n) => n === 11, false], ["(c.region = 'South''s' or c.name = 'Customer 30')", (n) => regionOf(n) !== 'North' || n === 30, false],
  ]
  const LINES: ReadonlyArray<readonly [string, (one: (typeof INVOICES)[number]) => boolean]> = [
    ['i.amount > 50', ({ cents }) => cents > 5_000], ['i.no < 500', ({ no }) => no < 500], [`i.customer_no <> '${debtorNo(20)}'`, ({ customer }) => customer !== 20], [`i.customer_no in ('${debtorNo(10)}', '${debtorNo(12)}', '${debtorNo(11)}')`, ({ customer }) => [10, 11, 12].includes(customer)],
  ]
  /** From the customers with their invoices, or from the invoices. */
  function aQuestion(seed: number): { text: string; expected: string[][]; isOfHers: boolean } {
    const { one, is } = chance(seed)
    const where = [...(is(0.7) ? [one(CONDITIONS)] : []), ...(is(0.4) ? [one(CONDITIONS)] : [])]
    const lines = is(0.5) ? [one(LINES)] : []
    const isByRegion = is(0.5)
    const measure = one(['sum(i.amount)', 'count(*)', 'count(distinct c.account_no)', 'max(i.no)', 'min(i.amount)'] as const)
    const rows = (mayC: (n: number) => boolean, mayI: (n: number) => boolean) => [...invoicesOf].filter(([n]) => mayC(n) && mayI(n) && where.every(([, holds]) => holds(n)))
      .flatMap(([n, own]) => own.filter((invoice) => lines.every(([, holds]) => holds(invoice))).map((invoice) => ({ n, ...invoice })))
    const value = (of: ReturnType<typeof rows>): string => {
      const cents = of.map(({ cents }) => cents)
      if (measure === 'sum(i.amount)') return euros(cents.reduce((sum, each) => sum + each, 0))
      if (measure === 'count(*)') return String(of.length)
      if (measure === 'max(i.no)') return String(Math.max(...of.map(({ no }) => no)))
      return measure === 'min(i.amount)' ? euros(Math.min(...cents)) : String(new Set(of.map(({ n }) => n)).size)
    }
    const answers = (of: ReturnType<typeof rows>): string[][] => {
      if (!isByRegion) return of.length === 0 ? [] : [[value(of)]]
      return ['North', "South's"].map((region) => [region, of.filter(({ n }) => regionOf(n) === region)] as const).filter(([, some]) => some.length > 0).map(([region, some]) => [region, value(some)])
    }
    const conditions = [...where, ...lines].map(([text]) => text)
    const text = `select ${isByRegion ? 'c.region, ' : ''}${measure} as x from invoice i join customer c on c.customer_no = i.customer_no${conditions.length ? ` where ${conditions.join(' and ')}` : ''}${isByRegion ? ' group by c.region order by c.region' : ''}`
    const expected = answers(rows(ownAccount, (n) => own.has(n)))
    return { text, expected, isOfHers: JSON.stringify(expected) !== JSON.stringify(answers(rows(() => true, () => true))) }
  }

  test('150 questions made by chance: each answer is worked out of their own rows alone', async () => {
    const wrong: unknown[] = []
    let differs = 0
    const all = Array.from({ length: 150 }, (_, at) => aQuestion(at * 7_919 + 1))
    for (let from = 0; from < all.length; from += 3) {
      await Promise.all(all.slice(from, from + 3).map(async ({ text, expected, isOfHers }) => {
        const { question, answer } = await a.ask(text, { who: mia })
        if (isOfHers) differs++
        // nothing is there: a sum says nothing and a count says 0
        const rows = (answer?.rows ?? []).filter((row) => row.some((value) => value !== null && value !== '0') )
        if (answer === null) wrong.push([text, question.message])
        else if (JSON.stringify(rows) !== JSON.stringify(expected)) wrong.push([text, rows, expected])
      }))
    }
    expect(wrong).toEqual([])
    // somebody who gets every row would have read something else nearly each time
    expect(differs).toBeGreaterThan(100)
  }, 110_000)

  test('60 questions for the number of the company, by the same conditions, also for one of several values', async () => {
    const wrong: unknown[] = []
    for (let at = 0; at < 60; at++) {
      const { one, is } = chance(at * 104_729 + 3)
      const [where, only, isByRegion, isFiltered] = [is(0.6) ? [one(CONDITIONS)] : [], one(CONDITIONS), is(0.5), is(0.4)]
      const text = `select ${isByRegion ? 'c.region, ' : ''}turnover${isFiltered ? ` filter (where ${only[0]})` : ''} as x from customer c${where.length ? ` where ${where[0]![0]}` : ''}${isByRegion ? ' group by c.region order by c.region' : ''}`
      // an invoice of a customer whose account they may not see counts, without a region, and what is empty fits `<>` alone (docs/agents/questions.md)
      const fits = ([, holds, withoutAccount]: (typeof CONDITIONS)[number], n: number): boolean => (ownAccount(n) ? holds(n) : withoutAccount)
      const turnover = (region: string | null) => INVOICES.filter(({ customer: n }) => own.has(n) && (!isByRegion || (ownAccount(n) ? regionOf(n) : null) === region) && where.every((one) => fits(one, n)) && (!isFiltered || fits(only, n))).reduce((sum, { cents }) => sum + cents, 0)
      const expected = (isByRegion ? ['North', null] : [null]).map((region) => [...(isByRegion ? [region] : []), euros(turnover(region))]).filter((row) => row.at(-1) !== '0')
      const { question, answer } = await a.ask(text, { who: mia })
      const rows = (answer?.rows ?? []).filter((row) => row.at(-1) !== null && row.at(-1) !== '0')
      if (answer === null || JSON.stringify(rows) !== JSON.stringify(expected)) wrong.push([text, question.message ?? rows, expected])
    }
    expect(wrong).toEqual([])
  }, 110_000)
})

describe('what is no question', () => {
  const TEXTS: Readonly<Record<string, string>> = {
    'a second statement': `${ONE_SOURCE}; drop table sales.invoices`, 'a second question': `${ONE_SOURCE}; ${ONE_SOURCE}`, 'another verb': 'delete from invoice', 'an insert': "insert into invoice values (1, '1', 1, '2026-01-01')", 'an update': 'update invoice set amount = 0',
    'a table that is made': 'create table x as select * from invoice', 'into a table': 'select * into x from invoice', 'a copy': "copy invoice to program 'id'", 'a program': "do $$ begin perform 1; end $$", 'a call': 'call x()', 'a plan': `explain analyze ${ONE_SOURCE}`,
    'another role': 'set role postgres', 'a transaction': 'begin; select 1', 'a lock': `${ONE_SOURCE} for update`, 'a write inside': 'with x as (delete from invoice returning *) select * from x',
    'a table of the source': 'select count(*) from sales.invoices', 'a table of the source in quotes': 'select count(*) from "sales"."invoices"', 'a table of the source in one name': 'select count(*) from "sales.invoices"', 'the catalog': 'select * from pg_catalog.pg_tables',
    'the catalog by its short name': 'select * from pg_user', 'the information schema': 'select * from information_schema.tables', 'a table of ours': 'select * from data_connections', 'a file': "select pg_read_file('/etc/passwd') from invoice", 'a wait': 'select pg_sleep(5) from invoice',
    'a lock by its number': 'select pg_advisory_lock(7) from invoice', 'another database': "select * from dblink('host=erp', 'select 1') x", 'a large object': "select lo_import('/etc/passwd') from invoice", 'the version': 'select version() from invoice', 'who one is': 'select current_user from invoice',
    'a setting': "select current_setting('data_directory') from invoice", 'a setting that is set': "select set_config('role', 'postgres', false) from invoice", 'a file as a table': "select * from read_csv('/etc/passwd')", 'a web page as a table': "select * from 'https://example.test/x.parquet'",
    'a database that is attached': "attach 'x.db' as y", 'an extension': 'install httpfs', 'a pragma': 'pragma database_list', 'the environment': "select getenv('HOME') from invoice", 'the files of a folder': "select * from glob('/*')",
    'nothing': ' ', 'a comment': '-- select 1', 'a comment without an end': `/* ${ONE_SOURCE}`, 'a zero sign': 'select \u0000 from invoice', 'no table': 'select 1', 'a variable of a program': 'select ${x} from invoice', 'a place for a value': 'select count(*) from invoice where no = $1', 'another place for a value': 'select count(*) from invoice where no = ?',
  }
  test.each(Object.entries(TEXTS))('%s: is refused, and no source hears of it', async (_, text) => {
    const { question, answer } = await a.ask(text)
    expect([question.state, question.reason, answer, await wentOut()]).toEqual(['refused', 'not_understood', null, 0])
    expect(question.message).not.toMatch(/data_connections |postgres:|example\.test\/x/)
  })
})

test('signs that our database cannot keep, from a program of a session: a refusal in words, and never an error of the server', async () => {
  const workspace = await a.x.workspace()
  const other: unknown[] = []
  for (const sign of ['\0', '\ud800', '\udc00']) {
    const whole = { personId: a.editor.userId, sessionId: 'session-1' }
    for (const [path, body] of [
      ['data/ask-across', { ...whole, title: 'x', question: `select count(*) as n from invoice where customer_no = 'a${sign}'` }], ['data/ask-across', { ...whole, title: `x${sign}`, question: ONE_SOURCE }],
      ['data/ask', { ...whole, connection: 'ERP', isEstimate: false, title: 'x', statement: `select count(*) from sales.invoices where customer_no = 'a${sign}'` }], ['data/ask', { ...whole, connection: 'ERP', isEstimate: false, title: `x${sign}`, statement: 'select count(*) from sales.invoices' }],
      ['data/map', { personId: a.editor.userId, what: 'search', words: `turnover${sign}` }], ['data/map', { personId: a.editor.userId, what: 'read', names: [`invoice${sign}`] }],
    ] as const) {
      const answer = await a.x.runner(workspace)(path, { ...(path !== 'data/map' && { id: Bun.randomUUIDv7() }), ...body })
      const text = await answer.text()
      if (answer.status !== 200 || /"line":"error"/.test(text) || (path !== 'data/map' && !/"state":"(ok|refused)"/.test(text))) other.push([path, answer.status, text.slice(0, 300)])
    }
  }
  expect(other).toEqual([])
})

describe('what would never end', () => {
  const nested = (levels: number): string => `${'('.repeat(levels)}i.amount${')'.repeat(levels)}`
  const LONG_ONES: Readonly<Record<string, string>> = {
    'each invoice beside each other one, four times': 'select count(*) as n from invoice a, invoice b, invoice c, invoice d', 'a join by nothing': 'select count(*) as n from invoice a join customer c on true join visit v on true',
    'a join by more than': 'select count(*) as n from invoice a join invoice b on a.amount > b.amount join invoice c on b.amount > c.amount', 'a question of itself': 'with recursive x as (select 1 as n union all select n + 1 from x) select count(*) from x',
    'rows that are made up': 'select count(*) from generate_series(1, 1000000000) x', '100,000 brackets': `select sum(${nested(100_000)}) as x from invoice i`, '50,000 conditions': `select count(*) as n from invoice i where ${Array.from({ length: 50_000 }, (_, at) => `i.no = ${at}`).join(' or ')}`,
    'a megabyte of a name': `select count(*) as "${'x'.repeat(1_000_000)}" from invoice`, 'a list of 100,000 values': `select count(*) as n from invoice i where i.no in (${Array.from({ length: 100_000 }, (_, at) => at).join(',')})`,
    '2,000 questions in each other': `${'select count(*) as n from (select * from '.repeat(2_000)}invoice${') x'.repeat(2_000)}`, '5,000 questions beside each other': Array(5_000).fill('select count(*) as n from invoice').join(' union all '),
    'a pattern that is slow to look for': `select count(*) as n from customer c where c.name like '${'%a'.repeat(5_000)}'`, 'a pattern of another kind': `select count(*) as n from customer c where regexp_matches(c.name, '(a+)+$')`,
  }
  test.each(Object.entries(LONG_ONES))('%s: ends at once, and others are answered meanwhile', async (_, text) => {
    const begun = performance.now()
    const asked = a.ask(text)
    const other = await a.ask(ONE_SOURCE, { who: a.admin })
    const { question, answer } = await asked
    const ms = Math.round(performance.now() - begun)
    expect([question.state, question.reason, answer, other.answer?.rows]).toEqual(['refused', 'not_understood', null, [[expect.any(String)]]])
    expect(ms).toBeLessThan(3_000)
  }, 60_000)
})
