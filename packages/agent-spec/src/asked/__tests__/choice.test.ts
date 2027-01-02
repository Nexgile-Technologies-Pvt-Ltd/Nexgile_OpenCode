/** "What did customers with an open complaint buy": rows of another table that only say which rows count. Only a question that may go to several sources knows them. */
import { describe, expect, test } from 'bun:test'
import { columnsIn } from '../../meanings/index.ts'
import { fixture } from '../../schema/__tests__/fixtures.ts'
import { type Askable, askableOf, checkQuestion, COUNTED_MORE, everyTableOf, tellTables, type CheckedQuestion } from '../index.ts'

const COMPANY = fixture('one-customer')
const IDS = Object.keys(COMPANY.objects).filter((id) => !Object.hasOwn(COMPANY.things, id))
const ACROSS = { things: ['customer', 'plant', 'order-line'], connections: ['crm', 'erp', 'support', 'freight'] }
const world = (roles: string[], across: typeof ACROSS | undefined = ACROSS): Askable => askableOf(COMPANY, IDS, () => true, roles, across)
const LEAD = world(['finance-lead'])
const check = (sql: string, askable = LEAD) => checkQuestion(sql, askable, { today: '2027-01-15', limit: 10 })
const good = (sql: string, askable = LEAD): CheckedQuestion => {
  const found = check(sql, askable)
  if (!found.ok) throw new Error(`${sql}: ${found.problems.map(({ message }) => message).join(' ')}`)
  return found.question
}
const refused = (sql: string, askable = LEAD) => {
  const found = check(sql, askable)
  if (found.ok) throw new Error(`${sql} should be refused.`)
  const [{ code, message, from, to }] = found.problems as [(typeof found.problems)[number]]
  return { code, message, at: sql.slice(from, to) }
}
const short = ({ chosen = [] }: CheckedQuestion): string[] => chosen.map(({ isNot, tables, where }) => `${isNot ? 'without' : 'with'} ${tables.map(({ as, id, on }) => `${as} ${id} (${on!.pairs.map((pair) => pair.join('=')).join(' ')}${on!.only ? `, ${columnsIn(on!.only).join(' ')}` : ''})`).join(' ')}${where ? ` where ${columnsIn(where).join(' ')}` : ''}`)

const CUSTOMERS = 'select c.name, c.credit_limit from customer c where'
const INVOICE = 'select 1 from invoice i where i.customer_no = c.account_no'

describe('rows of another table that choose', () => {
  test('what most numbers of these rows leave out is said of them too, when nothing is said of it', () => {
    const [one] = LEAD.numbers
    const numbers = [0, 1].map((at) => ({ ...one!, id: `made-${at}`, name: `made_${at}`, table: 'invoice', written: { ...one!.written, where: 'customer_no != "0"' } }))
    const askable: Askable = { ...LEAD, numbers }
    const notes = (more: string) => good(`${CUSTOMERS} exists (select 1 from invoice i where i.customer_no = c.account_no${more})`, askable).notes.filter((note) => note.startsWith(COUNTED_MORE))
    expect(notes('')).toEqual([])
    const unsaid = numbers.map((number) => ({ ...number, written: { ...number.written, where: 'cancelled_on == null and not invoice.is_test' } }))
    expect(good(`${CUSTOMERS} exists (${INVOICE})`, { ...askable, numbers: unsaid }).notes).toContain(`${COUNTED_MORE}: most of them take only the rows of invoice with cancelled_on = null and not invoice.is_test, and this question says nothing about that.`)
  })
  test('EXISTS along a link of the map, with a condition of its own beside that of the question', () => {
    const made = good(`${CUSTOMERS} c.country = 'DE' and exists (${INVOICE} and i.net_amount > 100 and during(i.day, 'last month')) and c.credit_limit > 5`)
    expect(short(made)).toEqual(['with t1 invoice (t1.customer_no=t0.account_no) where t1.net_amount t1.day'])
    expect(columnsIn(made.where!)).toEqual(['t0.country', 't0.credit_limit'])
    // it makes no lines, so nothing of them counts twice
    expect(made.tables.map(({ as }) => as)).toEqual(['t0'])
    expect(everyTableOf(made).map(({ as, id }) => `${as} ${id}`)).toEqual(['t0 customer', 't1 invoice'])
    expect(made.used).toMatchObject({ links: ['invoice-customer'], periods: [{ words: 'last month', field: 't1.day', from: '2026-12-01', to: '2026-12-31' }] })
    // of a thing, the keys of both sides come along
    expect(made.chosen![0]!.tables[0]!.on!.keys).toEqual({ own: { fields: ['customer_no'], rule: {} }, other: { fields: ['account_no'], rule: { strip: 'C-', zeros: 'none' } } })
  })
  test('NOT EXISTS, IN and NOT IN, which say the same in other words', () => {
    const ways = ['exists (select 1 from invoice i where i.customer_no = c.account_no and i.net_amount > 9)', 'exists (select i.net_amount, i.day from invoice as i where c.account_no = i.customer_no and i.net_amount > 9)', 'c.account_no in (select i.customer_no from invoice i where i.net_amount > 9)', 'account_no in (select distinct customer_no from invoice where net_amount > 9)', 'not (not exists (select * from invoice i where i.customer_no = c.account_no and i.net_amount > 9))']
    for (const way of ways) expect([way, short(good(`${CUSTOMERS} ${way}`))]).toEqual([way, ['with t1 invoice (t1.customer_no=t0.account_no) where t1.net_amount']])
    for (const way of [`not ${ways[0]!}`, ways[2]!.replace(' in ', ' not in '), `not ${ways[2]!}`]) expect([way, short(good(`${CUSTOMERS} ${way}`))]).toEqual([way, ['without t1 invoice (t1.customer_no=t0.account_no) where t1.net_amount']])
  })
  test('"names none, or one that we do not have": an empty column finds nothing in the other table either, so the OR before NOT EXISTS goes', () => {
    const NONE = 'not exists (select 1 from plant p where p.werks = c.delivering_plant)'
    for (const way of [`c.delivering_plant is null or ${NONE}`, `${NONE} or is_missing(c.delivering_plant)`, `delivering_plant is null or c.delivering_plant = '' or ${NONE}`, 'c.delivering_plant is null or c.delivering_plant not in (select p.werks from plant p)'])
      expect([way, short(good(`${CUSTOMERS} c.country = 'DE' and (${way})`))]).toEqual([way, ['without t1 plant (t1.werks=t0.delivering_plant)']])
    // another column, another condition, and rows that are there say something else, and are refused as before
    for (const way of [`c.country is null or ${NONE}`, `c.credit_limit > 5 or ${NONE}`, `c.delivering_plant is not null or ${NONE}`, `c.delivering_plant is null or ${NONE.replace('not ', '')}`, `c.delivering_plant is null or ${NONE} or ${NONE}`])
      expect([way, refused(`${CUSTOMERS} ${way}`).code]).toEqual([way, 'not_allowed'])
  })
  test('whoever looks for the one row that a column names hears nothing of the rows that the numbers of the company leave out: one that is closed is there all the same', () => {
    const askable: Askable = { ...LEAD, numbers: [0, 1].map((at) => ({ ...LEAD.numbers[0]!, id: `made-${at}`, name: `made_${at}`, table: 'plant', written: { ...LEAD.numbers[0]!.written, where: 'country != "XX"' } })) }
    const notes = (way: string) => good(`${CUSTOMERS} ${way}`, askable).notes.filter((note) => note.startsWith(COUNTED_MORE)).length
    expect(notes('not exists (select 1 from plant p where p.werks = c.delivering_plant)')).toBe(0)
    expect(notes('c.delivering_plant not in (select p.werks from plant p)')).toBe(0)
    expect(notes('exists (select 1 from plant p where p.werks = c.delivering_plant)')).toBe(1)
    expect(notes("not exists (select 1 from plant p where p.werks = c.delivering_plant and p.werks <> '1')")).toBe(1)
  })
  test('a number is written as it stands, and not made alike by hand: the link does that, and says so', () => {
    for (const made of ["right('000' || c.delivering_plant, 4)", "replace(c.delivering_plant, '-', '')", "lpad(c.delivering_plant, 4, '0')"])
      expect(refused(`${CUSTOMERS} exists (select 1 from plant p where p.werks = ${made})`).message).toContain('write the two as they stand, such as ticket.customer = customer.number: the link of the map says how the two are made alike')
    expect(tellTables(LEAD, ['customers'], 100_000, 20).text).toContain('Links, the only ways to JOIN. The link makes its two sides alike')
    // and where no link has rules for keys, nothing is said of them
    expect(tellTables({ ...LEAD, links: LEAD.links.map(({ keys: _keys, ...link }) => link) }, ['customers'], 100_000, 20).text).toContain('Links, the only ways to JOIN:\n')
  })
  test('several of them, and tables inside that are brought together by JOIN, whichever stands first', () => {
    expect(short(good(`${CUSTOMERS} exists (${INVOICE}) and not exists (select 1 from plant p where p.werks = c.delivering_plant)`))).toEqual(['with t1 invoice (t1.customer_no=t0.account_no)', 'without t2 plant (t2.werks=t0.delivering_plant)'])
    const plants = 'with t1 plant (t1.werks=t0.delivering_plant) t2 parcel (t2.depot=t1.werks) where t2.country'
    expect(short(good(`${CUSTOMERS} exists (select 1 from plant p join parcel r on r.depot = p.werks where p.werks = c.delivering_plant and r.country = 'AT')`))).toEqual([plants])
    expect(short(good(`${CUSTOMERS} c.delivering_plant in (select p.werks from parcel r join plant p on p.werks = r.depot and r.country = 'AT')`))).toEqual(['with t2 plant (t2.werks=t0.delivering_plant) t1 parcel (t1.depot=t2.werks) where t1.country'])
  })
  test('beside sums and numbers, whose own condition stays where it was', () => {
    const made = good(`select i.country, sum(i.net_amount) from invoice i where exists (select 1 from customer c where c.account_no = i.customer_no and c.key_account) group by 1`)
    expect([made.isGrouped, short(made)]).toEqual([true, ['with t1 customer (t1.account_no=t0.customer_no) where t1.key_account']])
  })
  test('the person hears that the rows that choose are only some of them', () => {
    const made = good(`select c.name from customer c where exists (${INVOICE})`, world(['sales-de']))
    expect(made.used.partly).toContain('invoice')
    expect(made.notes.join(' ')).toContain('may see only some rows of "Invoices": those with country == "DE"')
  })
  test('text that looks like SQL is a value inside too', () => {
    const made = good(`${CUSTOMERS} exists (${INVOICE} and i.country = '''; DROP TABLE x; --')`)
    expect(JSON.stringify(made.chosen)).toContain("'; DROP TABLE x; --")
  })
})

describe('what is refused, with what to write', () => {
  test('a question to one source has the same sentences as before', () => {
    const one = askableOf(COMPANY, ['invoice', 'kna1'], () => true, ['finance-lead'])
    expect(refused("select country from invoice where exists (select 1 from kna1 where kna1.country = 'DE')", one)).toEqual({ code: 'not_allowed', message: 'EXISTS is not possible. Bring the tables together with JOIN.', at: 'exists' })
    expect(refused('select country from invoice where customer_no in (select kunnr from kna1)', one)).toMatchObject({ code: 'more_than_one', message: 'A query cannot stand in another one. Bring the tables together with JOIN.', at: 'select' })
    expect(one).not.toHaveProperty('isAcross')
  })
  test.each([
    ['without a link', `${CUSTOMERS} exists (select 1 from invoice i where i.net_amount > 5)`, 'unknown_link', 'Known is i.customer_no = c.account_no.'],
    ['by columns without a link', `${CUSTOMERS} exists (select 1 from invoice i where i.order_ref = c.account_no)`, 'unknown_link', 'Known is i.customer_no = c.account_no.'],
    ['inside of OR', `${CUSTOMERS} c.credit_limit > 5 or exists (${INVOICE})`, 'not_allowed', 'with AND before and behind them'],
    ['inside of CASE', `select case when exists (${INVOICE}) then 'a' end from customer c`, 'not_allowed', 'never inside of OR, CASE, FILTER or ON'],
    ['behind ON', `select i.country from invoice i join customer c on c.account_no = i.customer_no and exists (select 1 from plant p where p.werks = c.delivering_plant)`, 'not_allowed', 'never inside of OR, CASE, FILTER or ON'],
    ['one in another one', `${CUSTOMERS} exists (select 1 from invoice i where i.customer_no = c.account_no and exists (select 1 from parcel))`, 'more_than_one', 'not another one in it'],
    ['with LEFT JOIN', `${CUSTOMERS} exists (select 1 from plant p left join parcel r on r.depot = p.werks where p.werks = c.delivering_plant)`, 'not_allowed', 'no LEFT JOIN'],
    ['with GROUP BY', `${CUSTOMERS} exists (select 1 from invoice i where i.customer_no = c.account_no group by i.country)`, 'not_allowed', 'has only FROM, JOIN and WHERE. Here stands "group". To choose by a count or an average of other rows, bring their table in with JOIN'],
    ['with LIMIT', `${CUSTOMERS} c.account_no in (select i.customer_no from invoice i limit 5)`, 'not_allowed', 'has only FROM, JOIN and WHERE'],
    ['without an end', `${CUSTOMERS} exists (select 1 from invoice i`, 'unfinished', 'has no end'],
    ['a condition about both', `${CUSTOMERS} exists (${INVOICE} and i.net_amount > c.credit_limit)`, 'not_allowed', 'Leave EXISTS out: JOIN invoice i ON this link, and put the condition into WHERE of the query itself. When a row has several of invoice, count(DISTINCT …) counts it once.'],
    ['a span of days between the two', `${CUSTOMERS} exists (select 1 from invoice where invoice.customer_no = c.account_no and days_between(day, c.credit_limit) < 14)`, 'not_allowed', 'Leave EXISTS out: JOIN invoice ON this link'],
    ['a condition about the one outside', `${CUSTOMERS} exists (${INVOICE} and c.country = 'DE')`, 'not_allowed', 'Put the one with "c.country" outside.'],
    ['the same name twice', `select i.country from invoice i join customer c on c.account_no = i.customer_no where exists (select 1 from parcel i)`, 'two_meanings', '"i" is a table of the query outside already'],
    ['two columns behind IN', `${CUSTOMERS} c.account_no in (select i.customer_no, i.country from invoice i)`, 'wrong_arguments', 'SELECT with one column'],
    ['a number behind IN', `${CUSTOMERS} c.account_no in (select 1 from invoice i)`, 'wrong_arguments', 'SELECT with one column'],
    ['a formula before IN', `${CUSTOMERS} c.credit_limit * 2 in (select i.net_amount from invoice i)`, 'unexpected', 'In front of IN (SELECT …) stands a column.'],
    ['a table that is not there', `${CUSTOMERS} exists (select 1 from orders o where o.a = c.account_no)`, 'unknown_table', 'There is no table "orders".'],
    ['a sum inside', `${CUSTOMERS} exists (${INVOICE} and sum(i.net_amount) > 5)`, 'not_allowed', 'goes through many rows'],
  ])('%s', (_, sql, code, words) => {
    const found = refused(sql)
    expect(found.code).toBe(code as typeof found.code)
    expect(found.message).toContain(words)
  })
  test('rows of a table that belong to nothing of the thing that it is a part of: what it says to write is understood', () => {
    expect(refused('select count(*) from client where not exists (select 1 from customer c where c.name = client.name)').message).toContain('customer is made of client and other tables, so a row of customer has the columns of client already. Leave client out, and take its columns from customer. To look for rows of client that belong to no customer, write NOT EXISTS with c.account_no = client.ref.')
    good('select count(*) from client where not exists (select 1 from customer c where c.account_no = client.ref)')
  })
  test('rows of one table beside others of the same: the name of the table is the one around EXISTS when the inner one has another, and both begin with what they lead to', () => {
    const { message } = refused('select count(*) from invoice where during(invoice.day, \'2026\') and not exists (select 1 from invoice a where a.customer_no = invoice.customer_no and a.day < \'2026-01-01\')')
    expect(message).toContain('Both are rows of invoice, and no link leads from one of them to another. Begin with what both lead to: FROM customer, with one EXISTS for each of them: EXISTS (SELECT 1 FROM invoice a WHERE a.customer_no = customer.account_no AND …).')
    // and what it says to write is understood
    good("select count(*) from customer where exists (select 1 from invoice where invoice.customer_no = customer.account_no and during(invoice.day, '2026')) and not exists (select 1 from invoice where invoice.customer_no = customer.account_no and invoice.day < '2026-01-01')")
  })
  test('a name that stands inside of EXISTS and is used outside of it, with the way to count these rows', () => {
    const { message, at } = refused(`select c.country from customer c where exists (select 1 from invoice i where i.customer_no = c.account_no) group by c.country having avg(i.net_amount) < 3`)
    expect([message, at]).toEqual(['"i" stands inside of EXISTS alone, where its rows only choose, and nothing outside can name it. For a count, a sum or an average of them, as in HAVING avg(i.…) < 3, bring invoice in with JOIN and leave the EXISTS out.', 'i.net_amount'])
    expect(refused(`select nobody.name from customer c where exists (${INVOICE})`).message).toContain('"nobody" is no table of this query.')
  })
  test('of a table of which the person sees nothing', () => {
    const closed = askableOf({ ...COMPANY, objects: { ...COMPANY.objects, invoice: { ...COMPANY.objects.invoice!, questions: { ...COMPANY.objects.invoice!.questions!, rows: [{ who: 'role:nobody', all: true }] } } } }, IDS, () => true, ['finance-lead'], ACROSS)
    expect(refused(`${CUSTOMERS} exists (${INVOICE})`, closed)).toMatchObject({ code: 'no_rows' })
  })
  test('what would count twice names the way that helps, and with one source it does not', () => {
    const sql = 'select c.name, sum(c.credit_limit) from customer c join invoice i on i.customer_no = c.account_no group by 1'
    expect(refused(sql)).toMatchObject({ code: 'counted_twice', message: expect.stringContaining('When i only says which rows count, take it out of JOIN and write WHERE EXISTS (SELECT 1 FROM invoice i WHERE i.customer_no = c.account_no AND …).') })
    expect(short(good('select c.name, sum(c.credit_limit) from customer c where exists (select 1 from invoice i where i.customer_no = c.account_no) group by 1'))).toHaveLength(1)
  })
})
