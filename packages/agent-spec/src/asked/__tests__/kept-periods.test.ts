/** A balance of each month, where the year and the month are two columns, and a level at each reading (#2481). */
import { describe, expect, test } from 'bun:test'
import { company, number, object } from '../../meanings/across/__tests__/company.ts'
import type { MapForNumbers } from '../../meanings/index.ts'
import { isYearOfCompany } from '../kept-periods.ts'
import { askableOf, checkQuestion, EVERY_READING, LAST_DAY, ON_LAST_PERIOD, standingOf, tellTables } from '../index.ts'

const text = { type: 'string', agents_may: ['show', 'group', 'join'] } as const
const day = { ...text, format: 'date' } as const
const time = { ...text, format: 'date-time' } as const
const amount = { type: 'string', format: 'decimal', agents_may: ['show', 'add_up'] } as const
const whole = { type: 'integer', agents_may: ['show', 'group', 'add_up'] } as const

const table = (name: string, key: string[], fields: Record<string, object>, title = name) => ({ name, title, key, fields }) as unknown as Parameters<typeof standingOf>[0]
const saidOf = (one: Parameters<typeof standingOf>[0]): string => {
  const found = standingOf(one)
  return found ? `${found.each} ${found.times.join('+')}${found.periods ? ` ${found.periods.unit}${found.periods.isInOrder ? '' : ' as text'}${found.periods.isOfCalendar ? ' of the calendar' : ''}` : ''}: ${found.amounts.join(', ')}` : 'none'
}

describe('which tables say how something stood in a period', () => {
  test.each([
    ['a year and a month', table('account_balances', ['account', 'year', 'month'], { account: text, year: whole, month: whole, amount, debit: amount }), 'period year+month month of the calendar: amount'],
    ['the month first', table('balances', ['month', 'year', 'account'], { month: whole, year: whole, account: text, balance: amount }), 'period year+month month of the calendar: balance'],
    ['a year of the company', table('gl', ['account', 'fiscal_year', 'period'], { account: text, fiscal_year: whole, period: whole, closing_balance: amount, posted: amount }), 'period fiscal_year+period month: closing_balance'],
    ['as an ERP calls it', table('salden', ['bukrs', 'gjahr', 'monat'], { bukrs: text, gjahr: whole, monat: whole, betrag: amount, soll: amount, haben: amount }, 'Salden'), 'period gjahr+monat month: betrag'],
    ['as texts', table('salden', ['bukrs', 'gjahr', 'monat'], { bukrs: text, gjahr: text, monat: text, saldo: amount }), 'period gjahr+monat month as text: saldo'],
    ['both in one number', table('stock', ['product', 'year_month'], { product: text, year_month: whole, pieces: whole }), 'period year_month period: pieces'],
    ['called yyyymm', table('stock', ['product', 'yyyymm'], { product: text, yyyymm: whole, pieces: whole }), 'period yyyymm period: pieces'],
    ['a year alone', table('inventory', ['year', 'site'], { year: whole, site: text, value: amount }), 'period year year of the calendar: value'],
    ['weeks', table('backlog', ['year', 'week', 'team'], { year: whole, week: whole, team: text, items: whole }), 'period year+week week of the calendar: items'],
    ['quarters', table('headcount', ['year', 'quarter'], { year: whole, quarter: whole, people: whole }), 'period year+quarter quarter of the calendar: people'],
    ['French', table('soldes', ['compte', 'annee', 'mois'], { compte: text, annee: whole, mois: whole, solde: amount }), 'period annee+mois month of the calendar: solde'],
    ['Spanish', table('saldos', ['cuenta', 'ejercicio', 'periodo'], { cuenta: text, ejercicio: whole, periodo: whole, saldo: amount }), 'period ejercicio+periodo month: saldo'],
    ['Japanese, in the titles', table('zandaka', ['kamoku', 'nendo', 'tsuki'], { kamoku: text, nendo: { ...whole, title: '会計年度' }, tsuki: { ...whole, title: '月' }, kingaku: { ...amount, title: '残高' } }), 'period nendo+tsuki month of the calendar: kingaku'],
    ['what was posted in the month, beside its balance', table('ledger_balances', ['account', 'fiscal_year', 'period'], { account: text, fiscal_year: whole, period: whole, closing_balance: amount, posted_amount: amount, invoiced: amount }), 'period fiscal_year+period month: closing_balance'],
    ['what a tank holds, by the names of its table', table('fuel_tank_readings', ['tank_id', 'read_at'], { tank_id: text, read_at: time, litres: whole, litres_used: whole }), 'reading read_at: litres'],
    ['a silo that is measured once a day', table('silo_messungen', ['tag', 'silo'], { tag: day, silo: text, tonnen: amount, verbrauch: amount }), 'day tag: tonnen'],
    ['a level at each reading', table('tank_levels', ['read_at', 'tank'], { read_at: time, tank: text, level: whole, pumped: whole }), 'reading read_at: level'],
  ])('%s', (_, one, found) => expect(saidOf(one)).toBe(found))
  test.each([
    ['what was sold in each month', table('sales', ['year', 'month', 'store'], { year: whole, month: whole, store: text, revenue: amount, pieces: whole })],
    ['a machine with the year in which it was built', table('stock', ['product', 'model_year'], { product: text, model_year: whole, pieces: whole })],
    ['an invoice with a number of its own', table('invoices', ['id'], { id: whole, year: whole, month: whole, outstanding: amount })],
    ['how it stands now', table('stock', ['site', 'product'], { site: text, product: text, pieces: whole, year: whole })],
    ['what came into the stock at each time', table('inventory_log', ['logged_at', 'product'], { logged_at: time, product: text, quantity: whole })],
    ['what a meter says', table('meter_readings', ['meter', 'read_at'], { meter: text, read_at: time, kwh: amount })],
    ['what was filled into a tank', table('tank_fillings', ['tank', 'filled_at'], { tank: text, filled_at: time, litres: whole })],
    ['two years in the key', table('balances', ['year', 'fiscal_year'], { year: whole, fiscal_year: whole, balance: amount })],
  ])('not %s', (_, one) => expect(saidOf(one)).toBe('none'))
})

const map = company()
const fields = { account: text, year: whole, month: whole, balance: amount, debit: amount }
map.objects['ledger'] = object('ledger', 'erp', ['account', 'year', 'month'], fields)
map.objects['ledger-text'] = object('ledger-text', 'erp', ['account', 'gjahr', 'monat'], { account: text, gjahr: text, monat: text, balance: amount, debit: amount })
map.objects['ledger-fiscal'] = object('ledger-fiscal', 'erp', ['account', 'fiscal_year', 'period'], { account: text, fiscal_year: { ...whole, title: 'Fiscal year' }, period: { ...whole, title: 'Period' }, balance: amount })
map.objects['tank'] = object('tank', 'erp', ['read_at', 'tank_no'], { read_at: time, tank_no: text, level: whole, pumped: whole })
map.objects['stock'] = object('stock', 'erp', ['day', 'site'], { day, site: text, pieces: whole, sold: whole })
map.objects['meter'] = object('meter', 'erp', ['meter_no', 'read_at'], { meter_no: text, read_at: time, kwh: amount, used: { ...amount, title: 'kWh used' } }, { table: 'shop.meter_readings', title: 'Meter readings' })
map.numbers['worth'] = number('worth', { title: 'Worth', object: 'ledger', formula: 'sum(balance)' })
const over = askableOf({ ...map, examples: {} } as MapForNumbers & { examples: {} }, Object.keys(map.objects), () => true, ['sales'], { things: Object.keys(map.things), connections: ['crm', 'erp', 'support', 'warehouse'] })
const check = (query: string) => checkQuestion(query, over, { today: '2026-12-31', limit: 100, overLines: 5_000 })
const checked = (query: string) => {
  const found = check(query)
  if (!found.ok) throw new Error(found.problems.map(({ message }) => message).join(' '))
  return found.question
}
const [ALL, EACH] = ['The last period that there is counts.', 'In each line its last period counts.'].map((end) => `${LAST_DAY} "Ledgers" says how it stood in one period, so the periods are not added up. ${end}`)
const said = (query: string) => { const question = checked(query); return { says: question.notes.filter((one) => one.startsWith(LAST_DAY)), times: JSON.stringify(question).split(ON_LAST_PERIOD).length - 1 } }

describe('the last period counts', () => {
  test.each([
    ['how much there is', 'SELECT sum(balance) FROM ledger', 1, ALL],
    ['a number of the company', 'SELECT worth() FROM ledger', 1, ALL],
    ['of each account', 'SELECT account, sum(balance) FROM ledger GROUP BY account', 1, ALL],
    ['of one year', 'SELECT sum(balance) FROM ledger WHERE year = 2025', 1, ALL],
    ['until June', 'SELECT sum(balance) FROM ledger WHERE year = 2025 AND month <= 6', 1, ALL],
    ['of each year', 'SELECT year, sum(balance) FROM ledger GROUP BY year', 1, EACH],
    ['beside what was booked', 'SELECT sum(balance), sum(debit) FROM ledger WHERE year = 2026', 1, ALL],
    ['which accounts are empty', 'SELECT account FROM ledger WHERE balance = 0', 1, ALL],
  ])('%s', (_, query, times, note) => expect(said(query)).toEqual({ says: [note!], times }))
  test.each([
    ['one month', 'SELECT sum(balance) FROM ledger WHERE year = 2026 AND month = 11'],
    ['each month', 'SELECT year, month, sum(balance) FROM ledger GROUP BY year, month'],
    ['what was booked', 'SELECT sum(debit) FROM ledger'],
    ['the average', 'SELECT average(balance) FROM ledger'],
    ['the average over twelve months', 'SELECT sum(balance) / 12.0 FROM ledger WHERE year = 2026'],
    ['the highest one', 'SELECT max(balance) FROM ledger'],
  ])('not of %s', (_, query) => expect(said(query)).toEqual({ says: [], times: 0 }))
  test('a month that is still to come does not stand there yet, but of a year of the company nobody knows which one that is', () => {
    expect(JSON.stringify(checked('SELECT sum(balance) FROM ledger'))).toContain('"202612"')
    expect(JSON.stringify(checked('SELECT sum(balance) FROM ledger_fiscal'))).not.toContain('"202612"')
  })
})

describe('where no program finds the last one, the query hears how to ask', () => {
  const problem = (query: string): string => { const found = check(query); return found.ok ? '' : found.problems.map(({ message }) => message).join(' ') }
  test('a year and a month that are texts', () => {
    expect(problem('SELECT sum(balance) FROM ledger_text')).toBe('ledger_text says how it stood in one period (gjahr, monat), and a sum over several of them counts the same again and again. Name one, as in WHERE gjahr = … AND monat = …, or make a line for each with GROUP BY gjahr, monat. The newest one is the first of these lines with ORDER BY gjahr DESC, monat DESC LIMIT 1.')
    for (const query of [
      'SELECT gjahr, monat, sum(balance) AS n FROM ledger_text GROUP BY gjahr, monat ORDER BY gjahr DESC, monat DESC LIMIT 1', "SELECT sum(balance) FROM ledger_text WHERE gjahr = '2026' AND monat = '12'", 'SELECT sum(debit) FROM ledger_text', 'SELECT max(balance) FROM ledger_text',
    ]) expect(problem(query)).toBe('')
  })
  test('a level at each reading, and what it hears is a query that goes', () => {
    const says = problem('SELECT sum(level) FROM tank')
    expect(says).toStartWith('tank says how it stood at the time of one reading (read_at), and a sum over several of them counts the same again and again. Take the newest reading of each: SELECT sum(level) AS level FROM (')
    expect(problem(/SELECT sum\(level\) AS .* = 1/.exec(says)![0])).toBe('')
    // a line for each time of day is one for each day, and a day has many readings
    for (const query of ['SELECT read_at, sum(level) FROM tank GROUP BY read_at', "SELECT date_trunc('month', read_at), sum(level) FROM tank GROUP BY 1"]) expect(problem(query)).toBe(says)
    for (const query of ['SELECT average(level) FROM tank', 'SELECT read_at, average(level) FROM tank GROUP BY read_at', 'SELECT sum(pumped) FROM tank', 'SELECT tank_no, read_at, level FROM tank']) expect(problem(query)).toBe('')
  })
  test('a model reads it before it writes', () => {
    const told = tellTables(over, ['What is the balance, and how full is the tank?']).text
    expect(told).toContain('Each row says how it stood in one period (year, month), so nobody adds balance up over several of them. A sum takes the last one by itself')
    expect(told).toContain('Each row says how it stood at the time of one reading (read_at)')
  })
})

describe('a sum around the lines counts no day again', () => {
  const fits = (query: string): string => { const found = check(query); return found.ok ? 'goes' : found.problems.map(({ message }) => message).join(' ') }
  const DAYS = 'Each line says how stock stood on one day (day), and a sum over these lines counts the same again and again. For how it stands leave day out: sum(pieces) takes the last one by itself. For the average of the lines write avg() around them.'
  test.each([
    ['one line for each day', 'SELECT sum(n) FROM (SELECT day, sum(pieces) AS n FROM stock GROUP BY day) AS days', DAYS],
    ['one for each month', "SELECT sum(n) FROM (SELECT date_trunc('month', day) AS m, sum(pieces) AS n FROM stock GROUP BY 1) AS months", DAYS],
    ['the rows as they stand there', 'SELECT sum(pieces) FROM (SELECT day, site, pieces FROM stock) AS rows', DAYS],
    ['those of November, without their day', "SELECT sum(pieces) FROM (SELECT site, pieces FROM stock WHERE during(day, '2026-11')) AS rows", DAYS],
    ['a sum up to each day', 'SELECT day, sum(pieces), sum(sum(pieces)) OVER (ORDER BY day) AS so_far FROM stock GROUP BY day', DAYS],
    ['the share of each day in all of them', 'SELECT day, 100.0 * sum(pieces) / sum(sum(pieces)) OVER () AS share FROM stock GROUP BY day', DAYS],
    ['periods', 'SELECT sum(n) FROM (SELECT year, month, sum(balance) AS n FROM ledger GROUP BY year, month) AS months', 'Each line says how ledger stood in one period (year, month), and a sum over these lines counts the same again and again. For how it stands leave year, month out: sum(balance) takes the last one by itself. For the average of the lines write avg() around them.'],
  ])('%s', (_, query, says) => expect(fits(query)).toBe(says))
  test.each([
    ['the average of the days', 'SELECT avg(n) FROM (SELECT day, sum(pieces) AS n FROM stock GROUP BY day) AS days'],
    ['the highest day', 'SELECT max(n) FROM (SELECT day, sum(pieces) AS n FROM stock GROUP BY day) AS days'],
    ['what was sold', 'SELECT sum(n) FROM (SELECT day, sum(sold) AS n FROM stock GROUP BY day) AS days'],
    ['the share of each site on its day', 'SELECT day, site, 100.0 * sum(pieces) / sum(sum(pieces)) OVER (PARTITION BY day) AS share FROM stock GROUP BY day, site'],
    ['sites of the last day', 'SELECT sum(n) FROM (SELECT site, sum(pieces) AS n FROM stock GROUP BY site) AS sites'],
    ['the rows of one day', "SELECT sum(pieces) FROM (SELECT site, pieces FROM stock WHERE day = '2026-11-30') AS rows"],
    ['the newest row of each site', 'SELECT sum(pieces) FROM (SELECT site, day, pieces, rank() OVER (PARTITION BY site ORDER BY day DESC) AS place FROM stock) AS newest WHERE place = 1'],
    ['the newest month of each account', 'SELECT sum(balance) FROM (SELECT account, year, month, balance, rank() OVER (PARTITION BY account ORDER BY year DESC, month DESC) AS place FROM ledger) AS newest WHERE place = 1'],
  ])('but %s goes', (_, query) => expect(fits(query)).toBe('goes'))
  test('the oldest row of each, or the newest year with all its months, is not the newest one', () => {
    expect(fits('SELECT sum(pieces) FROM (SELECT site, day, pieces, rank() OVER (PARTITION BY site ORDER BY day) AS place FROM stock) AS oldest WHERE place = 1')).toBe(DAYS)
    expect(fits('SELECT sum(balance) FROM (SELECT account, year, month, balance, rank() OVER (PARTITION BY account ORDER BY year DESC) AS place FROM ledger) AS newest WHERE place = 1')).toStartWith('Each line says how ledger stood')
  })
})

describe('where nobody knows what a reading says', () => {
  const notes = (query: string): string[] => checked(query).notes.filter((one) => one.startsWith(EVERY_READING))
  const SAYS = `${EVERY_READING} "Meter readings" counts here, and "kwh" is added up over all of them. That is right when a reading says what came in since the one before, and wrong when it says how it stood. Take the newest reading of each: `
  test.each([
    ['SELECT sum(kwh) FROM meter'], ["SELECT sum(kwh) FROM meter WHERE during(read_at, '2026-11')"], ['SELECT meter_no, sum(kwh) AS n FROM meter GROUP BY meter_no HAVING sum(kwh) > 3'], ['SELECT read_at, sum(kwh) FROM meter GROUP BY read_at'],
  ])('the answer says what was added up: %s', (query) => {
    const [said, ...more] = notes(query)
    expect([said?.startsWith(SAYS), more]).toEqual([true, []])
    // and what it offers in its place is a query that goes
    const [, instead] = /(SELECT .+ WHERE place = 1)\./.exec(said!)!
    expect(notes(instead!)).toEqual([])
  })
  test.each([
    ['SELECT average(kwh) FROM meter'], ['SELECT max(kwh) FROM meter'], ['SELECT sum(used) FROM meter'], ['SELECT read_at, average(kwh) FROM meter GROUP BY read_at'], ['SELECT count(*) FROM meter'], ['SELECT meter_no, kwh FROM meter'],
    ['SELECT sum(sold) FROM stock'],
  ])('and nothing of %s', (query) => expect(notes(query)).toEqual([]))
})

describe('the year of the company that a row says itself', () => {
  const told = (words: string): string => tellTables(over, [words]).text
  test('needs nobody who says when it begins', () => {
    const says = 'Each row of these says its business year itself: ledger_text.gjahr, ledger_fiscal.fiscal_year. A question about their rows goes by this column, such as WHERE or GROUP BY ledger_text.gjahr, and nobody has to be asked when the year begins. The map does not say'
    for (const words of ['Closing balance by fiscal year', 'Saldo je Geschäftsjahr', '年度ごとの残高']) expect(told(words)).toContain(says)
    expect(told('Closing balance by year')).not.toContain('says its business year itself')
  })
  test.each([['fiscal_year', undefined, true], ['GJAHR', undefined, true], ['fy', undefined, true], ['ejercicio', undefined, true], ['fiscal_year_period', undefined, true], ['nendo', '会計年度', true], ['year', undefined, false], ['period', undefined, false], ['model_year', undefined, false], ['year', '年', false]])('%s %s: %p', (name, title, is) => {
    expect(isYearOfCompany(name, title)).toBe(is)
  })
})
