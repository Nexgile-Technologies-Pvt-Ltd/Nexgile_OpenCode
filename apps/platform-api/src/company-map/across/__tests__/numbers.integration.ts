/**
 * ACR-7 (#2462): numbers that are made of several sources, asked as one question of a person over two real databases. What is right is worked out here from the lists, in whole numbers.
 * How a sum is made, and what the question language allows, have their own tests; here it is the service: the plans together, the record, the rights, the limits and the middle of a question.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { openShop } from '../../../data-connections/__tests__/data-world.ts'
import { takeInWhatIsNew } from '../../sources/jobs.ts'
import { sourcesEnv } from '../../sources/env.ts'
import { type AcrossWorld, acrossWorld, accountNo, COMPLAINTS, CUSTOMERS, debtorNo, ENTRIES as OF_THE_WORLD, euros, INVOICES, regionOf } from './across-world.ts'
import { askAcross, type AskedAcross } from '../ask.ts'
import { acrossView } from '../asked.ts'

const may = (...agents_may: string[]) => ({ agents_may })
const TEXT = { type: 'string', description: 'A text.', ...may('show', 'group', 'join') }
const DATE = { type: 'string', format: 'date', description: 'A day.', ...may('show', 'group') }
const inSource = (connection: string) => ({ connection, time_zone: 'Europe/Berlin', rows: [{ who: 'role:sales', all: true }] })

/** Calls of customers in the CRM, from March on: every customer has one to three. */
const CALLS = Array.from({ length: CUSTOMERS }, (_, at) => at + 1).flatMap((n) => Array.from({ length: 1 + (n % 3) }, (_, at) => ({ customer: n, month: 3 + ((n + at) % 10), minutes: 5 + ((n * 7 + at) % 50) })))
/** Sales of another company in the ERP, in two currencies. Cents. */
const SALES = Array.from({ length: 600 }, (_, at) => ({ no: at + 1, customer: 1 + (at % CUSTOMERS), cents: 10_000 + at * 13, currency: at % 3 === 0 ? 'USD' : 'EUR', month: 1 + (at % 12) }))
/** Ten-thousandths of a euro for a dollar, for each month. */
const rateOf = (month: number): number => 9_000 + month * 25
const day = (month: number): string => `2026-${String(month).padStart(2, '0')}-15`

const ENTRIES: Record<string, Record<string, unknown>> = {
  'object/call': { title: 'Call', table: 'sales.calls', key: ['id'], questions: inSource('crm'), fields: { id: { type: 'integer', description: 'Its number.', ...may('show') }, account_no: TEXT, called_on: DATE, minutes: { type: 'integer', description: 'How long.', ...may('show', 'add_up') } } },
  'object/sale': { title: 'Sale abroad', table: 'sales.abroad', key: ['no'], questions: inSource('erp'), fields: { no: { type: 'integer', description: 'Its number.', ...may('show') }, customer_no: TEXT, amount: { type: 'string', format: 'decimal', currency_field: 'currency', description: 'Its amount.', ...may('show', 'add_up') }, currency: TEXT, sold_on: DATE } },
  'object/rate': { title: 'Rate', table: 'sales.rates', key: ['month', 'currency'], questions: inSource('erp'), rates: { currency: 'currency', since: 'month', rate: 'euros', into: 'EUR' }, fields: { month: { ...DATE, ...may('show', 'join') }, currency: TEXT, euros: { type: 'string', format: 'decimal', description: 'For one.', ...may('show') } } },
  'link/call-account': { title: 'was with', from: { object: 'call', fields: ['account_no'] }, to: { object: 'account', fields: ['account_no'] }, many: 'from' },
  'link/sale-debtor': { title: 'was to', from: { object: 'sale', fields: ['customer_no'] }, to: { object: 'debtor', fields: ['customer_no'] }, many: 'from' },
  // the same rows once more, and their customer is the thing itself: nobody says in which of its lists the ERP has them
  'object/export': { title: 'Export', table: 'sales.abroad', key: ['no'], questions: inSource('erp'), fields: { no: { type: 'integer', description: 'Its number.', ...may('show') }, customer_no: TEXT, sold_on: DATE } },
  'link/export-customer': { title: 'went to', from: { object: 'export', fields: ['customer_no'], key_rule: { zeros: 'none' } }, to: { thing: 'customer' }, many: 'from' },
  'number/exports': { title: 'Exports', thing: 'customer', formula: 'count_different(export.no)', unit: 'exports', day: 'export.sold_on' },
  'number/calls': { title: 'Calls', object: 'call', formula: 'count()', unit: 'calls', day: 'called_on' },
  'number/minutes': { title: 'Minutes', object: 'call', formula: 'sum(minutes)', unit: 'minutes', day: 'called_on' },
  // the region is in the CRM, and the invoices are in the ERP
  'number/turnover-north': { title: 'Turnover in the North', thing: 'customer', formula: 'sum(invoice.amount)', where: 'customer.region == "North"', unit: 'EUR', day: 'invoice.sent_on' },
  'number/invoices': { title: 'Invoices', object: 'invoice', formula: 'count()', unit: 'invoices', day: 'sent_on' },
  'number/calls-per-hundred': { title: 'Calls for each 100 invoices', thing: 'customer', formula: '100 * calls / invoices', unit: 'calls' },
  'number/abroad': { title: 'Sold abroad', thing: 'customer', formula: 'sum(sale.amount)', unit: 'EUR', day: 'sale.sold_on', rates: { object: 'rate' } },
  // what is typical, and what nine of ten stay below, over rows of the ERP: with the region of the CRM, in two currencies, and in the formula of another number
  'number/typical-north': { title: 'Typical invoice in the North', thing: 'customer', formula: 'median(invoice.amount)', where: 'customer.region == "North"', unit: 'EUR', day: 'invoice.sent_on' },
  'number/nine-of-ten': { title: 'Nine of ten invoices', thing: 'customer', formula: 'percentile(invoice.amount, 0.9)', unit: 'EUR', day: 'invoice.sent_on' },
  'number/typical-abroad': { title: 'Typical sale abroad', thing: 'customer', formula: 'median(sale.amount)', unit: 'EUR', day: 'sale.sold_on', rates: { object: 'rate' } },
  'number/typical-to-most': { title: 'Typical invoice in the North out of the large ones', thing: 'customer', formula: '100 * typical_north / nine_of_ten', unit: '%' },
  'number/north-per-call': { title: 'Euros of the North for each call', thing: 'customer', formula: 'turnover_north / calls', unit: 'EUR' },
}

const PER_REGION = 'SELECT region, calls_per_hundred FROM customer GROUP BY region ORDER BY region'
/** Two numbers of one table each, in two sources. */
const MONTHS = "SELECT date_trunc('month'), region, calls, turnover FROM customer GROUP BY 1, 2 ORDER BY 1, 2"
const regions = ['North', "South's"]
const callsOf = (is: (customer: number, month: number) => boolean) => CALLS.filter(({ customer, month }) => is(customer, month)).length
const invoicesOf = (is: (customer: number, month: number) => boolean) => INVOICES.filter(({ customer, no }) => is(customer, 1 + (no % 12))).length
const centsOf = (is: (customer: number, month: number) => boolean) => INVOICES.filter(({ customer, no }) => is(customer, 1 + (no % 12))).reduce((sum, { cents }) => sum + cents, 0)
/** What a division gives, as an answer shows it: four digits, and no zeros at the end. */
const shown = (value: number, digits = 4): string => String(Number(value.toFixed(digits)))
const perHundred = (calls: number, invoices: number): string => shown((100 * calls) / invoices)
const ended = ({ question, answer }: AskedAcross) => ({ state: question.state, reason: question.reason, answer: answer?.rows ?? null })
const A_KEY = /C-0\d|\b0000\d{6}\b/

let a: AcrossWorld
beforeAll(async () => {
  a = await acrossWorld(async ({ crmShop, erpShop }) => {
    await crmShop.admin.query(`create table sales.calls (id int primary key, account_no text, called_on date, minutes int); grant select on sales.calls to ${crmShop.reader};
      alter table sales.calls enable row level security; create policy waits on sales.calls for select to ${crmShop.reader} using (sales.waits());`)
    await crmShop.admin.query('insert into sales.calls select * from unnest($1::int[], $2::text[], $3::date[], $4::int[])', [CALLS.map((_, at) => at + 1), CALLS.map(({ customer }) => accountNo(customer)), CALLS.map(({ month }) => day(month)), CALLS.map(({ minutes }) => minutes)])
    await erpShop.admin.query(`create table sales.abroad (no int primary key, customer_no text, amount numeric(20, 2), currency text, sold_on date); create table sales.rates (currency text, month date, euros numeric(10, 4), primary key (month, currency)); grant select on sales.abroad, sales.rates to ${erpShop.reader};`)
    await erpShop.admin.query('insert into sales.abroad select * from unnest($1::int[], $2::text[], $3::numeric[], $4::text[], $5::date[])', [SALES.map(({ no }) => no), SALES.map(({ customer }) => debtorNo(customer)), SALES.map(({ cents }) => euros(cents)), SALES.map(({ currency }) => currency), SALES.map(({ month }) => day(month))])
    const months = Array.from({ length: 12 }, (_, at) => at + 1)
    await erpShop.admin.query("insert into sales.rates select 'USD', * from unnest($1::date[], $2::numeric[])", [months.map((month) => day(month).replace('-15', '-01')), months.map((month) => (rateOf(month) / 10_000).toFixed(4))])
  })
  for (const [key, content] of Object.entries(ENTRIES)) { await a.write(key, content); await a.approve(key) }
}, 120_000)
afterAll(async () => { await a?.close() }, 60_000)
beforeEach(async () => { await a.reset() })

describe('an answer', () => {
  test('puts sums of both sources together, and is one question with all their parts in the record, without a row or a key', async () => {
    const asked = await a.ask(PER_REGION)
    expect(asked.question.message).toBe(null)
    expect(asked.answer!.rows).toEqual(regions.map((region) => [region, perHundred(callsOf((n) => regionOf(n) === region), invoicesOf((n) => regionOf(n) === region))]))
    expect(asked.answer!.columns.map(({ title, unit }) => [title, unit])).toEqual([['region', null], ['Calls for each 100 invoices', 'calls']])
    const { question } = asked
    expect(new Set(question.parts.map(({ id }) => id)).size).toBe(question.parts.length)
    expect(question.parts.every(({ id, state, rows, waitsFor }) => /^p\d+$/.test(id) && state === 'ok' && rows! > 0 && (waitsFor === null || question.parts.some((one) => one.id === waitsFor)))).toBe(true)
    expect(new Set(question.parts.map(({ name }) => name))).toEqual(new Set(['CRM', 'ERP']))
    expect(question).toMatchObject({ state: 'ok', rows: 2, question: PER_REGION })
    // a source that begins later than the other one would give a share of nothing, so each of them is asked for its first day too, and the record says which question that was
    expect(question.parts.filter(({ isFirstDay }) => isFirstDay).map(({ title, rows }) => [title, rows]).sort()).toEqual([['Call', 1], ['Invoice', 1]])
    // all that it rests on, though the question names nothing but the number
    expect(question.uses.map(({ kind, id }) => `${kind}/${id}`).sort()).toEqual(['link/call-account', 'link/invoice-debtor', 'number/calls', 'number/calls-per-hundred', 'number/invoices', 'object/account', 'object/call', 'object/debtor', 'object/invoice', 'thing/customer'])
    const sent = await a.sent(question.id)
    expect(sent.map(({ part, state, userId }) => [question.parts.some(({ id }) => id === part), state, userId === a.editor.userId])).toEqual(sent.map(() => [true, 'ok', true]))
    expect(question.parts.map(({ id }) => id).filter((id) => !sent.some(({ part }) => part === id))).toEqual([])
    expect(JSON.stringify([question, sent, asked.answer!.plan])).not.toMatch(A_KEY)
    expect(asked.answer!.plan.at(-1)).toBe('Each sum is worked out by itself, so that no row counts twice. At the end a program puts the sums together, and nothing of the rows is kept.')
    expect((await a.sql`select details from audit_events where action = 'data.asked_across' and target_id = ${question.id}`).map(({ details }: { details: { connections: string[] } }) => details.connections)).toEqual([['CRM', 'ERP']])
  })
  test('keeps what each number said, and which of it lies in different sources, for whoever may see all of them', async () => {
    const said = async (query: string) => {
      const { question } = await a.ask(query)
      expect(question.message).toBe(null)
      return { question, numbers: question.uses.flatMap(({ kind, id, number }) => (kind === 'number' ? [[id, number]] : [])) }
    }
    const { question, numbers } = await said(PER_REGION)
    expect(numbers).toEqual([
      ['calls-per-hundred', { formula: '100 * calls / invoices', where: null, apart: ['Call', 'Invoice'], isSeveral: true }],
      // its rows are in the CRM, and so is the region
      ['calls', { formula: 'count()', where: null, apart: [], isSeveral: false }], ['invoices', { formula: 'count()', where: null, apart: ['Customer', 'Invoice'], isSeveral: false }],
    ])
    // the region by which it is split, one in the condition of a question, and one in that of the number itself
    const turnover = { formula: 'sum(amount)', where: null, apart: ['Customer', 'Invoice'], isSeveral: false }
    expect((await said('SELECT region, turnover FROM customer GROUP BY region')).numbers).toEqual([['turnover', turnover]])
    expect((await said("SELECT turnover FROM invoice i JOIN customer c ON i.customer_no = c.customer_no WHERE c.region = 'North'")).numbers).toEqual([['turnover', turnover]])
    expect((await said('SELECT turnover_north')).numbers).toEqual([['turnover-north', { formula: 'sum(invoice.amount)', where: 'customer.region == "North"', apart: ['Customer', 'Invoice'], isSeveral: false }]])
    expect((await said('SELECT turnover FROM invoice')).numbers).toEqual([['turnover', { ...turnover, apart: [] }]])
    // the formula says something about every source in it
    const seenWith = (...open: string[]) => acrossView(question, { userId: a.viewer.userId, manages: false, open: new Set(open) }).map.uses.filter(({ kind }) => kind === 'number').map(({ id }) => id)
    expect([seenWith(a.crm.id), seenWith(a.erp.id), seenWith(a.crm.id, a.erp.id)]).toEqual([['calls'], ['invoices'], ['calls-per-hundred', 'calls', 'invoices']])
    expect(JSON.stringify(acrossView(question, { userId: a.viewer.userId, manages: false, open: new Set([a.erp.id]) }).map)).not.toContain('100 *')
  })
  test('beside others, with days of each of them, and the sum of the lines is the whole', async () => {
    const asked = await a.ask("SELECT region, calls, turnover, calls_per_hundred FROM customer WHERE during('2026-03 to 2026-06') GROUP BY region ORDER BY region")
    const within = (region: string) => (n: number, month: number) => regionOf(n) === region && month >= 3 && month <= 6
    expect([asked.question.message, asked.answer?.rows]).toEqual([null, regions.map((region) => { const calls = callsOf(within(region)); return [region, String(calls), euros(centsOf(within(region))), perHundred(calls, invoicesOf(within(region)))] })])
  })
  test('by the days of the week, the months and the quarters of every year, each number by its own day and with the rate of its own month', async () => {
    const part = { weekday: (month: number) => new Date(`${day(month)}T00:00:00Z`).getUTCDay() || 7, month: (month: number) => month, quarter: (month: number) => Math.ceil(month / 3), day: () => 15 }
    for (const [by, of] of Object.entries(part)) {
      const asked = await a.ask(`SELECT ${by}() AS by_time, calls, turnover, abroad GROUP BY 1`)
      // in ten-thousandths of a cent, so that nothing is rounded before the end
      const abroad = (at: number) => SALES.filter(({ month }) => of(month) === at).reduce((sum, { cents, currency, month }) => sum + cents * (currency === 'USD' ? rateOf(month) : 10_000), 0)
      const all = [...new Set(Array.from({ length: 12 }, (_, at) => of(at + 1)))].sort((one, other) => one - other)
      expect([by, asked.question.message, asked.answer?.rows]).toEqual([by, null, all.map((at) => [String(at), String(callsOf((_, month) => of(month) === at)), euros(centsOf((_, month) => of(month) === at)), expect.stringMatching(new RegExp(`^${shown(abroad(at) / 1e6, 2).replace('.', '\\.')}0?$`))])])
    }
  })
  test('with a condition that only the other source knows, without a split', async () => {
    const north = (n: number) => regionOf(n) === 'North'
    const asked = await a.ask('SELECT turnover_north, north_per_call')
    expect([asked.question.message, asked.answer?.rows]).toEqual([null, [[euros(centsOf(north)), shown(centsOf(north) / 100 / CALLS.length, 2)]]])
  })
  test('with the one in the middle: of rows that the other source chooses, of two currencies, beside other numbers and in the formula of one', async () => {
    const placeOf = (values: readonly number[], share: number): number => { const all = values.toSorted((x, y) => x - y); const at = (all.length - 1) * share; const low = all[Math.floor(at)]!; return low + (all[Math.ceil(at)]! - low) * (at - Math.floor(at)) }
    const bills = (is: (customer: number, month: number) => boolean = () => true) => INVOICES.filter(({ customer, no }) => is(customer, 1 + (no % 12))).map(({ cents }) => cents)
    const north = (n: number) => regionOf(n) === 'North'
    // in some months nobody of the North has an invoice, and then there is none, and not 0
    const cents = (values: readonly number[], share = 0.5): string | null => (values.length === 0 ? null : shown(placeOf(values, share) / 100, 2))
    const read = (value: string | null): string | null => (value === null ? null : shown(Number(value), 2))
    const whole = await a.ask('SELECT typical_north, nine_of_ten, typical_abroad, typical_to_most, calls')
    const abroad = (is: (month: number) => boolean = () => true) => SALES.filter(({ month }) => is(month)).map(({ cents: paid, currency, month }) => (currency === 'USD' ? (paid * rateOf(month)) / 10_000 : paid))
    expect([whole.question.message, whole.answer?.rows.map((row) => row.map(read))]).toEqual([null, [[
      cents(bills(north)), cents(bills(), 0.9), cents(abroad()), shown((100 * placeOf(bills(north), 0.5)) / placeOf(bills(), 0.9), 2), String(CALLS.length),
    ]]])
    const months = await a.ask("SELECT date_trunc('month'), typical_north, typical_abroad, turnover FROM customer WHERE during('2026-02 to 2026-04') GROUP BY 1 ORDER BY 1")
    expect([months.question.message, months.answer?.rows.map(([month, ...row]) => [month, ...row.map(read)])]).toEqual([null, [2, 3, 4].map((at) => [
      `2026-0${at}`, cents(bills((n, month) => north(n) && month === at)), cents(abroad((month) => month === at)), shown(centsOf((_, month) => month === at) / 100, 2),
    ])])
    expect(whole.question.uses.find(({ id }) => id === 'typical-north')?.number).toEqual({ formula: 'median(invoice.amount)', where: 'customer.region == "North"', apart: ['Customer', 'Invoice'], isSeveral: false })
  })
  test('with more different amounts than an answer puts together: one source finds the place by itself, and of two the answer says what helps', async () => {
    try {
      await a.erpShop.admin.query(`insert into sales.invoices select no, '${debtorNo(2)}', no / 100.0, '2026-03-01' from generate_series(200001, 260000) no`)
      const every = [...INVOICES.map(({ cents }) => cents), ...Array.from({ length: 60_000 }, (_, at) => 200_001 + at)].toSorted((x, y) => x - y)
      const at = (every.length - 1) * 0.9
      const right = every[Math.floor(at)]! + (every[Math.ceil(at)]! - every[Math.floor(at)]!) * (at - Math.floor(at))
      const one = await a.ask('SELECT nine_of_ten, calls')
      expect([one.question.message, one.answer?.rows.map((row) => row.map((value) => shown(Number(value), 2)))]).toEqual([null, [[shown(right / 100, 2), String(CALLS.length)]]])
      const two = await a.ask('SELECT typical_north, calls')
      expect([two.question.state, two.question.reason, two.question.message, two.answer]).toEqual(['over_limit', 'too_much', expect.stringContaining('Ask for a shorter time'), null])
    } finally { await a.erpShop.admin.query('delete from sales.invoices where no > 200000') }
  }, 60_000)
  test('with customers who have an open complaint, and with those who have none, of rows that lie in the other source', async () => {
    const open = new Set(COMPLAINTS.filter(({ state }) => state === 'open').map(({ customer }) => customer))
    const WITH = "EXISTS (SELECT 1 FROM complaint t WHERE t.account_no = c.account_no AND t.state = 'open')"
    const [isOf, isNot] = [(n: number) => open.has(n), (n: number) => !open.has(n)]
    const line = (is: (n: number) => boolean) => [euros(centsOf(is)), String(callsOf(is)), perHundred(callsOf(is), invoicesOf(is))]
    for (const [where, is] of [[WITH, isOf], [`NOT ${WITH}`, isNot], ["c.account_no IN (SELECT t.account_no FROM complaint t WHERE t.state = 'open')", isOf]] as const) {
      const asked = await a.ask(`SELECT turnover, calls, calls_per_hundred FROM customer c WHERE ${where}`)
      expect([where, asked.question.message, asked.answer?.rows]).toEqual([where, null, [line(is)]])
    }
    // a whole with its part beside it, by region; and two choices at once, the one in the ERP and the other in the CRM
    const share = await a.ask(`SELECT c.region, round(100 * turnover FILTER (WHERE ${WITH}) / turnover, 4) AS share FROM customer c GROUP BY c.region ORDER BY c.region`)
    expect(share.answer?.rows).toEqual(regions.map((region) => [region, shown((100 * centsOf((n) => regionOf(n) === region && open.has(n))) / centsOf((n) => regionOf(n) === region))]))
    const dollars = new Set(SALES.filter(({ currency, month }) => currency === 'USD' && month <= 6).map(({ customer }) => customer))
    const both = await a.ask(`SELECT turnover, calls FROM customer c WHERE ${WITH} AND NOT EXISTS (SELECT 1 FROM sale s WHERE s.customer_no = c.account_no AND s.currency = 'USD' AND during(s.sold_on, '2026-01 to 2026-06'))`)
    const fits = (n: number) => open.has(n) && !dollars.has(n)
    expect([both.question.message, both.answer?.rows]).toEqual([null, [[euros(centsOf(fits)), String(callsOf(fits))]]])
    expect([dollars.size > 0, [...open].some((n) => dollars.has(n)), [...open].some(fits)]).toEqual([true, true, true])
    // it rests on what only chooses too
    expect(both.question.uses.map(({ kind, id }) => `${kind} ${id}`)).toEqual(expect.arrayContaining(['object complaint', 'object sale', 'link complaint-account', 'link sale-debtor', 'number turnover']))
  })
  test('with a customer whom a row names and the other source chooses, looks in the list of its own source who of them is missing', async () => {
    const north = (n: number) => regionOf(n) === 'North'
    const open = new Set(COMPLAINTS.filter(({ state }) => state === 'open').map(({ customer }) => customer))
    const OF = 'SELECT 1 FROM customer c'
    for (const [where, is] of [
      [`EXISTS (${OF} WHERE c.account_no = export.customer_no AND c.region = 'North')`, north],
      [`NOT EXISTS (${OF} WHERE c.account_no = export.customer_no AND c.region = 'North')`, (n: number) => !north(n)],
      [`EXISTS (${OF} JOIN complaint t ON t.account_no = c.account_no WHERE c.account_no = export.customer_no AND t.state = 'open')`, (n: number) => open.has(n)],
    ] as const) {
      const asked = await a.ask(`SELECT exports FROM export WHERE ${where}`)
      expect([where, asked.question.message, asked.answer?.rows]).toEqual([where, null, [[String(SALES.filter(({ customer }) => is(customer)).length)]]])
      // the customers that are chosen in the CRM are looked for in the ERP's own list of them
      expect([where, asked.question.parts.map(({ title }) => title)]).toEqual([where, expect.arrayContaining(['Debtor'])])
    }
  })
  test('with amounts in two currencies asks once more when it knows them, and the record has these parts too', async () => {
    const asked = await a.ask('SELECT region, abroad FROM customer GROUP BY region ORDER BY region')
    const exact = (region: string) => SALES.filter(({ customer }) => regionOf(customer) === region).reduce((sum, { cents, currency, month }) => sum + cents * (currency === 'USD' ? rateOf(month) : 10_000), 0)
    expect([asked.question.message, asked.answer?.rows.map(([region, value]) => [region, Number(value).toFixed(2)])]).toEqual([null, regions.map((region) => [region, (exact(region) / 1_000_000).toFixed(2)])])
    expect(asked.answer!.notes.join(' ')).toContain('Amounts in USD were changed into EUR with the rates of "Rate".')
    expect(asked.question.uses.map(({ kind, id }) => `${kind}/${id}`)).toContain('object/rate')
    expect(asked.question.parts.some(({ title }) => title === 'Rate')).toBe(true)
    expect(asked.question.parts.every(({ state }) => state === 'ok')).toBe(true)
  })
  test('of a time before one of the sources begins is none, and says why', async () => {
    const asked = await a.ask("SELECT calls_per_hundred WHERE during('2026-01')")
    expect(ended(asked)).toEqual({ state: 'ok', reason: null, answer: [[null]] })
    expect(asked.answer!.notes.join(' ')).toContain('one of its sources has nothing of that time yet, and that is not 0')
  })
  test('comes in portions when a source gives few rows at once, and is the same', async () => {
    const all = Array.from({ length: 12 }, (_, at) => at + 1).flatMap((month) => regions.flatMap((region) => {
      const is = (n: number, at: number) => at === month && regionOf(n) === region
      const [calls, cents] = [callsOf(is), centsOf(is)]
      // nothing is known of calls before March, and that is no 0
      return calls + cents === 0 ? [] : [[day(month).slice(0, 7), region, month < 3 ? null : String(calls), euros(cents)]]
    }))
    const before = (await a.ask(MONTHS)).answer!.rows
    expect(before).toEqual(all)
    await a.limits(a.crm, { rows: 90 })
    await a.limits(a.erp, { rows: 70 })
    const asked = await a.ask(MONTHS, { env: { linesAtOnce: 70 } })
    expect([asked.question.message, asked.answer?.rows]).toEqual([null, before])
    expect(asked.question.parts.reduce((sum, { questions }) => sum + questions, 0)).toBeGreaterThan(asked.question.parts.length)
  }, 30_000)
  test('gives the first lines only, and says that there are more', async () => {
    const { answer } = await a.ask('SELECT customer_no, turnover, calls FROM customer GROUP BY customer_no ORDER BY turnover DESC', { lines: 3 })
    expect([answer!.rows.length, answer!.isCut]).toEqual([3, true])
  })
  test('sent twice at the same moment is asked once', async () => {
    const id = Bun.randomUUIDv7()
    const two = await Promise.all([a.ask(PER_REGION, { id }), a.ask(PER_REGION, { id })])
    expect(two.filter(({ answer }) => answer !== null)).toHaveLength(1)
    expect((await a.ask(PER_REGION, { id })).answer).toBe(null)
  })
  test('five at once all get their numbers', async () => {
    const all = await Promise.all(Array.from({ length: 5 }, () => a.ask(PER_REGION)))
    expect(all.map(ended)).toEqual(all.map(() => ended(all[0]!)))
    expect(all[0]!.question.state).toBe('ok')
  }, 60_000)
})

test('for somebody who sees only their invoices and all calls, a number of both says that the two do not count the same, and one of them alone does not', async () => {
  await a.fields(a.editor, { own_invoices: [debtorNo(1)] })
  const all = (name: string) => ({ schema: 'sales', name, sees: 'all' as const, column: null, is: null, field: null })
  await a.set(a.erp, { rows: { by: 'column', tables: [{ schema: 'sales', name: 'invoices', sees: 'own', column: 'customer_no', is: 'field', field: 'own_invoices' }, ...['debtors', 'abroad', 'rates'].map(all)] } })
  const { answer } = await a.ask('SELECT calls_per_hundred')
  const own = INVOICES.filter(({ customer }) => customer === 1).length
  expect(answer!.rows).toEqual([[perHundred(CALLS.length, own)]])
  expect(answer!.notes[0]).toBe('"Calls" counts all rows, and "Invoices" only those that the person who asks may see. So they are not about the same, and what is worked out of both can be wrong. Say this right beside the number.')
  const apart = async (query: string): Promise<boolean> => { const asked = await a.ask(query); expect(asked.question.message).toBe(null); return asked.answer!.notes.some((note) => note.includes('not about the same')) }
  expect([await apart('SELECT calls, turnover'), await apart('SELECT calls, minutes'), await apart('SELECT turnover, invoices'), await apart('SELECT turnover')]).toEqual([true, false, false, false])
  await a.set(a.erp, { rows: { by: 'column', tables: ['invoices', 'debtors', 'abroad', 'rates'].map(all) } })
  expect(await apart('SELECT calls_per_hundred')).toBe(false)
}, 60_000)
test('for somebody who sees all invoices and only their accounts, a number that looks for the account of each invoice says beside it that it can be wrong', async () => {
  const NOTE = '"Turnover in the North" counts all rows of "Invoice", and the person who asks may see only some rows of "Account". What they may not see counts here as if it were not there, so this number can be wrong. Say this right beside the number.'
  const north = INVOICES.find(({ customer }) => regionOf(customer) === 'North')!.customer
  const ofOne = euros(INVOICES.filter(({ customer }) => customer === north).reduce((sum, { cents }) => sum + cents, 0))
  await a.fields(a.editor, { own_accounts: [accountNo(north)] })
  const sees = (own: boolean) => a.set(a.crm, { rows: { by: 'column', tables: ['accounts', 'complaints', 'calls'].map((name) => (own && name === 'accounts'
    ? { schema: 'sales', name, sees: 'own' as const, column: 'account_no', is: 'field' as const, field: 'own_accounts' } : { schema: 'sales', name, sees: 'all' as const, column: null, is: null, field: null })) } })
  await sees(true)
  const { answer } = await a.ask('SELECT turnover_north')
  expect([answer!.rows, answer!.notes.filter((note) => note === NOTE)]).toEqual([[[ofOne]], [NOTE]])
  expect((await a.ask('SELECT turnover')).answer!.notes).not.toContain(NOTE)
  await sees(false)
  const whole = (await a.ask('SELECT turnover_north')).answer!
  expect([whole.rows, whole.notes.filter((note) => note === NOTE)]).toEqual([[[euros(centsOf((n) => regionOf(n) === 'North'))]], []])
}, 60_000)
test('two organisations with the same names and the same question at the same moment: each gets the number of its own rows, and nothing of the other', async () => {
  const shop = await openShop()
  try {
    const [B, owner] = [a.x.c.orgB.id, a.x.outsider]
    // the same systems, with three customers: 5 calls in the West, 4 invoices of 10.01 each
    await shop.admin.query(`
      create table sales.accounts (account_no text primary key, name text, region text, email text); create table sales.calls (id int primary key, account_no text, called_on date, minutes int);
      create table sales.debtors (customer_no text primary key, "limit" numeric(20, 2)); create table sales.invoices (no int primary key, customer_no text, amount numeric(20, 2), sent_on date);
      insert into sales.accounts select 'C-' || lpad(n::text, 6, '0'), 'Only theirs ' || n, 'West', null from generate_series(1, 3) n; insert into sales.debtors select lpad(n::text, 10, '0'), 1 from generate_series(1, 3) n;
      insert into sales.calls select n, 'C-00000' || 1 + n % 3, date '2026-03-15', 1 from generate_series(1, 5) n; insert into sales.invoices select n, '000000000' || 1 + n % 3, 10.01, date '2026-03-15' from generate_series(1, 4) n;
      grant select on all tables in schema sales to ${shop.reader}; analyze`)
    for (const name of ['CRM', 'ERP']) {
      const { connection: { id } } = await a.x.call(owner, 'POST', a.x.at('', B), shop.body({ name }), 201)
      await a.x.work()
      const { connection: { version: expectedVersion } } = await a.x.call(owner, 'GET', a.x.at(id, B), undefined, 200)
      await a.x.call(owner, 'PATCH', a.x.at(id, B), { expectedVersion, seen: { schemas: ['sales'], tables: [] } }, 200)
    }
    await takeInWhatIsNew(sourcesEnv(a.deps))
    const at = async (who: typeof owner, method: string, rest: string, body: unknown, status: number) => {
      const answer = await a.x.api.call(who, method, `/api/v1/orgs/${B}/company-map${rest}`, body)
      expect([rest, answer.status, answer.text.slice(0, 800)]).toEqual([rest, status, expect.any(String)])
      return answer.body
    }
    const head = { description: 'Made up.', source: { kind: 'person', ref: 'Grace' }, owner: 'role:finance-lead', valid: { from: '2026-01-01', until: null } }
    for (const key of ['object/account', 'object/debtor', 'object/invoice', 'object/call', 'thing/customer', 'link/invoice-debtor', 'link/call-account', 'number/calls', 'number/invoices', 'number/turnover', 'number/calls-per-hundred']) {
      const [kind, id] = key.split('/')
      await at(a.x.c.members.B.editor, 'POST', '/entries', { kind, content: { id, ...head, ...(OF_THE_WORLD[key] ?? ENTRIES[key]) } }, 201)
      const { digest: seen, revision } = await at(owner, 'GET', `/entries/${key}`, undefined, 200)
      await at(owner, 'POST', `/entries/${key}`, { decision: 'approve', seen, revision }, 200)
    }
    const question = 'SELECT region, calls_per_hundred, turnover FROM customer GROUP BY region ORDER BY region'
    const ask = (orgId: string, userId: string) => askAcross(a.x.env, { orgId, id: Bun.randomUUIDv7(), userId, workspaceId: null, sessionId: null, title: 'The same words', question }, new AbortController().signal)
    const ours = regions.map((region) => { const is = (n: number) => regionOf(n) === region; return [region, perHundred(callsOf(is), invoicesOf(is)), euros(centsOf(is))] })
    const all = await Promise.all(Array.from({ length: 6 }, (_, n) => (n % 2 === 0 ? ask(a.x.A, a.editor.userId) : ask(B, owner.userId))))
    expect(all.map(({ question: { state, message }, answer }) => [state, message, answer?.rows])).toEqual(all.map((_, n) => ['ok', null, n % 2 === 0 ? ours : [['West', '125', '40.04']]]))
    // somebody of the one is nobody in the other
    for (const [orgId, who] of [[B, a.editor], [a.x.A, owner]] as const) expect(await ask(orgId, who.userId).then(({ answer }) => answer, ({ code }) => code)).toBe('forbidden')
    // and what is kept of it stands in the organisation that asked
    for (const [orgId, name] of [[a.x.A, 'Only theirs'], [B, "South's"]] as const) expect(JSON.stringify(await a.sql`select * from data_questions_across where org_id = ${orgId}`)).not.toContain(name)
  } finally { await shop.close() }
}, 120_000)
test('an example about such a number can be written and approved, and one that nobody can ask cannot', async () => {
  const example = (query: string) => ({ title: 'Calls by region', question: 'Where do customers call the most?', query })
  for (const [id, query] of Object.entries({ 'calls-by-region': PER_REGION, 'turnover-of-callers': MONTHS, 'north': 'SELECT turnover_north' })) { await a.write(`example/${id}`, example(query)); await a.approve(`example/${id}`) }
  // what it rests on: the thing, the number with its sources, and the objects of the columns that it names
  const { names, problems } = await a.map(a.admin, 'GET', '/entries/example/calls-by-region')
  expect([problems, names.map(({ kind, id }: { kind: string; id: string }) => `${kind}/${id}`).sort()]).toEqual([[], ['number/calls-per-hundred', 'thing/customer']])
  const unknown = await a.x.api.call(a.editor, 'POST', `/api/v1/orgs/${a.x.A}/company-map/entries`, { kind: 'example', content: { id: 'wrong', description: 'x', source: { kind: 'person', ref: 'Adam' }, owner: 'role:finance-lead', valid: { from: '2026-01-01', until: null }, ...example('SELECT colour, calls_per_hundred FROM customer GROUP BY colour') } })
  expect([unknown.status, unknown.text]).toEqual([400, expect.stringContaining('The map has no number \\"colour\\".')])
  await a.write('example/wrong', example('SELECT region, name, calls_per_hundred FROM customer GROUP BY region'))
  const wrong = await a.map(a.admin, 'GET', '/entries/example/wrong')
  expect(wrong.problems).toEqual([{ path: ['query'], message: expect.stringContaining('GROUP BY') }])
  await a.map(a.admin, 'POST', '/entries/example/wrong', { decision: 'approve', seen: wrong.digest, revision: wrong.revision }, 409)
  expect((await a.ask(PER_REGION)).question.state).toBe('ok')
})

describe('no answer', () => {
  test('for a person who may not ask one of the sources: nothing is asked, and nothing says which source it is', async () => {
    const crm = await a.set(a.crm, { audience: { of: 'people', people: [a.owner.userId] } })
    for (const query of ['SELECT calls_per_hundred', 'SELECT turnover, calls_per_hundred', 'SELECT turnover_north', 'SELECT north_per_call']) {
      const no = await a.ask(query)
      expect([query, no.question.state, no.answer, await a.sent(no.question.id)]).toEqual([query, 'refused', null, []])
      expect(no.question.message).not.toMatch(/CRM|Call\b/)
    }
    // what lies in the other one alone is there
    expect((await a.ask('SELECT abroad')).question.state).toBe('ok')
    await a.set(crm, { audience: { of: 'everyone', people: [] } })
  })
  test('with a column that is hidden in one source, and what the other one gave is gone', async () => {
    const crm = await a.set(a.crm, { hidden: [{ schema: null, table: 'accounts', column: 'region', shown: 'nothing' }] })
    const no = await a.ask(PER_REGION)
    expect([no.question.state, no.answer, no.question.rows]).toEqual(['refused', null, null])
    expect((await a.ask('SELECT calls_per_hundred')).question.state).toBe('ok')
    // by a part of it alone, two regions would be one
    const half = await a.set(crm, { hidden: [{ schema: null, table: 'accounts', column: 'region', shown: 'last_four' }] })
    const cut = await a.ask(PER_REGION)
    expect([cut.question.state, cut.question.reason, cut.answer, await a.sent(cut.question.id)]).toEqual(['refused', 'not_possible', null, []])
    expect(cut.question.message).toMatch(/^Only a part of "[^"]+" of "[^"]+" is shown in "CRM"\./)
    await a.set(half, { hidden: [] })
  })
  test('when the day of one source is used up: none of them is asked', async () => {
    await a.ask('SELECT turnover')
    await a.sql`update data_questions set read_bytes = ${a.erp.limits.personDayBytes} where connection_id = ${a.erp.id}`
    const no = await a.ask(PER_REGION)
    expect([ended(no), await a.sent(no.question.id)]).toEqual([{ state: 'over_limit', reason: 'part', answer: null }, []])
    expect(no.question.message).toMatch(/^"ERP" gave no answer, so there is none to the whole question\. .*midnight UTC/)
  })
  test('when one source goes away in the middle: the others stop, and it is named', async () => {
    for (let n = 0; n < 6; n++) {
      const id = Bun.randomUUIDv7()
      const release = await a.hold(a.erpShop)
      const answer = a.ask(PER_REGION, { id })
      await a.runsIn(id, 'ERP')
      await a.erpShop.admin.query(`select pg_terminate_backend(pid) from pg_stat_activity where usename = '${a.erpShop.reader}'`)
      await release()
      const no = await answer
      expect([ended(no).answer, no.question.reason, no.question.rows]).toEqual([null, 'part', null])
      expect(no.question.message).toMatch(/^"ERP" gave no answer, so there is none to the whole question\. .+/)
      expect(no.question.parts.every(({ state }) => state !== 'running')).toBe(true)
    }
  }, 60_000)
  test('when the right ends, or a number in the number says something else, in the middle', async () => {
    const changes: Array<[string, 'map_changed' | 'rights', () => Promise<unknown>, () => Promise<unknown>]> = [
      ['the number behind it', 'map_changed', () => a.change('number/calls', { description: `Another word, ${Bun.randomUUIDv7()}.` }), async () => undefined],
      ['the thing on its way', 'map_changed', () => a.change('thing/customer', { description: `Another word, ${Bun.randomUUIDv7()}.` }), async () => undefined],
      ['the people', 'rights', () => a.set(a.crm, { audience: { of: 'people', people: [a.owner.userId] } }), () => a.set(a.crm, { audience: { of: 'everyone', people: [] } })],
    ]
    for (const [name, reason, change, back] of changes) {
      const id = Bun.randomUUIDv7()
      const release = await a.hold(a.erpShop)
      const answer = a.ask(PER_REGION, { id, env: { seenEveryMs: 60_000 } })
      await a.runsIn(id, 'ERP')
      await change()
      await release()
      const no = await answer
      await back()
      expect([name, ended(no)]).toEqual([name, { state: 'stopped', reason, answer: null }])
    }
    expect((await a.ask(PER_REGION)).question.state).toBe('ok')
  }, 60_000)
  test('when whoever asks goes away: every source stops', async () => {
    const id = Bun.randomUUIDv7()
    const release = await a.hold(a.erpShop)
    const gone = new AbortController()
    const answer = a.ask(PER_REGION, { id, signal: gone.signal })
    await a.runsIn(id, 'ERP')
    gone.abort()
    expect(ended(await answer)).toEqual({ state: 'stopped', reason: 'stopped', answer: null })
    await release()
  }, 30_000)
})
