/** A table that keeps a copy of every order for each day: a count has each order once for each of these days (#2481). */
import { describe, expect, test } from 'bun:test'
import { company, number, object } from '../../meanings/across/__tests__/company.ts'
import type { MapForNumbers } from '../../meanings/index.ts'
import { askableOf, checkQuestion, LAST_DAY, ON_LAST_DAY, ON_LAST_PERIOD, saysOfItsDays, standingOf, tellTables } from '../index.ts'

const text = { type: 'string', agents_may: ['show', 'group', 'join'] } as const
const day = { ...text, format: 'date' } as const
const time = { ...text, format: 'date-time' } as const
const amount = { type: 'string', format: 'decimal', agents_may: ['show', 'add_up'] } as const
const whole = { type: 'integer', agents_may: ['show', 'group', 'add_up'] } as const

const table = (name: string, key: string[], fields: Record<string, object>, title = name) => ({ name, title, key, fields }) as unknown as Parameters<typeof standingOf>[0]
const saidOf = (one: Parameters<typeof standingOf>[0]): string => {
  const found = standingOf(one)
  return found ? `${found.isCopy ? 'copy' : 'stands'} ${found.each} ${found.times.join('+')} of ${found.of.join('+')}: ${found.amounts.join(', ')}` : 'none'
}

describe('which tables keep a copy of each thing', () => {
  test.each([
    ['of each order, for each day', table('order_snapshots', ['day', 'order_id'], { day, order_id: text, state: text, net_amount: amount, freight_cost: amount, unit_price: amount, added: whole }), 'copy day day of order_id: net_amount, freight_cost'],
    ['of a thing with a name of two words', table('transport_order_snapshots', ['snapshot_date', 'transport_order_id'], { snapshot_date: day, transport_order_id: whole, value_eur: amount }), 'copy day snapshot_date of transport_order_id: value_eur'],
    ['of each contract, which has an end of its own', table('contract_snapshots', ['day', 'contract_no'], { day, contract_no: text, signed_on: day, ends_on: day, worth: amount }), 'copy day day of contract_no: worth'],
    ['and not a row for each time that something changed', table('customers_snapshot', ['customer_id', 'valid_from'], { customer_id: text, valid_from: day, valid_to: day, worth: amount }), 'none'],
    ['where only the day says it', table('employees', ['snapshot_date', 'employee_no'], { snapshot_date: day, employee_no: text, department: text }), 'copy day snapshot_date of employee_no: '],
    ['with a time of day', table('ticket_snapshot', ['ticket_id', 'taken_at'], { ticket_id: text, taken_at: time, state: text }), 'copy reading taken_at of ticket_id: '],
    ['for each month, with the number as German writes it', table('vertrag_momentaufnahmen', ['vertragsnr', 'jahr', 'monat'], { vertragsnr: text, jahr: whole, monat: whole, betrag: amount }, 'Vertrag Momentaufnahmen'), 'copy period jahr+monat of vertragsnr: betrag'],
    ['for each month, in German', table('kunden_momentaufnahme', ['kunden_nr', 'jahr', 'monat'], { kunden_nr: text, jahr: whole, monat: whole, betrag: amount }), 'copy period jahr+monat of kunden_nr: betrag'],
    ['and not what was sold on each day, by its shop', table('sales_snapshot', ['day', 'store_id'], { day, store_id: text, revenue: amount })  , 'none'],
    ['nor what an employee did on a day', table('employee_hours', ['day', 'employee_id'], { day, employee_id: text, hours: amount }), 'none'],
    ['nor the orders themselves', table('orders', ['order_id'], { order_id: text, day, net_amount: amount }), 'none'],
  ])('%s', (_, one, found) => expect(saidOf(one)).toBe(found))
})

const map = company()
map.objects['order-copy'] = object('order-copy', 'erp', ['day', 'order_id'], { day, order_id: text, state: text, seller: text, net_amount: amount }, { table: 'shop.order_snapshots', title: 'Order snapshots' })
map.objects['staff-copy'] = object('staff-copy', 'erp', ['employee_id', 'year', 'month'], { employee_id: text, year: whole, month: whole, department: text }, { table: 'shop.employee_snapshots', title: 'Employee snapshots' })
map.objects['ticket-copy'] = object('ticket-copy', 'erp', ['ticket_id', 'taken_at'], { ticket_id: text, taken_at: time, state: text }, { table: 'shop.ticket_snapshots', title: 'Ticket snapshots' })
map.numbers['open-orders'] = number('open-orders', { title: 'Open orders', object: 'order-copy', formula: 'count()', where: "state == \"open\"" })
const over = askableOf({ ...map, examples: {} } as MapForNumbers & { examples: {} }, Object.keys(map.objects), () => true, ['sales'], { things: Object.keys(map.things), connections: ['crm', 'erp', 'support', 'warehouse'] })
const check = (query: string) => checkQuestion(query, over, { today: '2026-12-31', limit: 100, overLines: 5_000 })
/** How often a last day is looked for, and whether the answer says so. */
const lasts = (query: string): string => {
  const found = check(query)
  if (!found.ok) return found.problems.map(({ message }) => message).join(' ')
  const all = JSON.stringify([found.question.where, found.question.columns])
  return `${all.split(`"${ON_LAST_DAY}"`).length + all.split(`"${ON_LAST_PERIOD}"`).length - 2}${found.question.notes.some((one) => one.startsWith(LAST_DAY)) ? ' said' : ''}`
}

describe('a question over copies', () => {
  test.each([
    ['how many there are', 'SELECT count(*) FROM order_copy'], ['how many are open', "SELECT count(*) FROM order_copy WHERE state = 'open'"], ['a number of the company', 'SELECT open_orders FROM order_copy'],
    ['by whom', 'SELECT seller, count(*) FROM order_copy GROUP BY seller'], ['their worth', 'SELECT sum(net_amount) FROM order_copy'], ['what one is worth', 'SELECT average(net_amount) FROM order_copy'],
    ['the largest', 'SELECT max(net_amount) FROM order_copy'], ['how many sellers', 'SELECT count(DISTINCT seller) FROM order_copy'], ['which ones', "SELECT order_id, net_amount FROM order_copy WHERE state = 'open'"],
    ['what one is now', "SELECT state FROM order_copy WHERE order_id = 'O-1'"], ['in November', "SELECT count(*) FROM order_copy WHERE during(day, '2026-11')"], ['for each month', "SELECT date_trunc('month', day), count(*) FROM order_copy GROUP BY 1"],
    ['employees, by year and month', 'SELECT count(*) FROM staff_copy'], ['employees of 2025', 'SELECT department, count(*) FROM staff_copy WHERE year = 2025 GROUP BY department'],
  ])('takes the last day: %s', (_, query) => expect([query, lasts(query)]).toEqual([query, '1 said']))
  test.each([
    ['one day', "SELECT count(*) FROM order_copy WHERE day = '2026-11-30'"], ['each day', 'SELECT day, count(*) FROM order_copy GROUP BY day'], ['its history', "SELECT day, state FROM order_copy WHERE order_id = 'O-1'"],
    ['for how many days one was open', "SELECT count(*) FROM order_copy WHERE order_id = 'O-1' AND state = 'open'"], ['the same for each', "SELECT order_id, count(*) FROM order_copy WHERE state = 'open' GROUP BY order_id"],
    ['up to when it goes', 'SELECT max(day) FROM order_copy'], ['how many days it has', 'SELECT count(DISTINCT day) FROM order_copy'], ['different ones of a month', "SELECT count(DISTINCT order_id) FROM order_copy WHERE during(day, '2026-11')"],
    ['the average of a month', "SELECT average(net_amount) FROM order_copy WHERE during(day, '2026-11')"],
    ['how many there were on an average day', "SELECT 1.0 * count(*) / count(DISTINCT day) FROM order_copy WHERE during(day, '2026-11')"],
  ])('and leaves as it is: %s', (_, query) => expect([query, lasts(query)]).toEqual([query, '0']))
  test('is refused over several days around its lines, and over times of day, with a query that goes', () => {
    expect(lasts('SELECT sum(n) FROM (SELECT day, count(*) AS n FROM order_copy GROUP BY day) AS days')).toBe('Each line says how order_copy stood on one day (day), and a sum over these lines counts the same again and again. For how it stands leave day out: a count and a sum take the last one by themselves. For the average of the lines write avg() around them.')
    expect(lasts('SELECT avg(n) FROM (SELECT day, count(*) AS n FROM order_copy GROUP BY day) AS days')).toBe('0')
    const says = lasts("SELECT count(*) FROM ticket_copy WHERE state = 'open'")
    expect(says).toStartWith('ticket_copy says how it stood at the time of one reading (taken_at), and a sum over several of them counts the same again and again. Take the newest copy of each: SELECT count(*) FROM (SELECT ticket_id, taken_at, rank() OVER (PARTITION BY ticket_id')
    const [instead] = /SELECT count\(\*\) FROM \(.+ WHERE place = 1/.exec(says)!
    expect(check(instead!).ok).toBe(true)
  })
})

describe('what a model is told of them', () => {
  test('with a map', () => {
    const told = tellTables(over, ['How many orders are open, and how many employees and tickets are there?']).text
    expect(told).toContain('Each row is a copy of one order_id on one day (day), so each of them stands there again and again. A count, a sum and a list take the last day by themselves when you name no time. So for how it is now name none. For a line for each write GROUP BY day.')
    expect(told).toContain('Each row is a copy of one employee_id in one period (year, month)')
    expect(told).toContain('Each row is a copy of one ticket_id at the time of one reading (taken_at), so each of them stands there again and again. Take the newest copy of each: SELECT count(*) FROM')
  })
  test('without one', () => {
    const says = (columns: Record<string, string>, primaryKey: string[]) => saysOfItsDays({ name: 'order_snapshots', primaryKey, columns: Object.entries(columns).map(([name, type]) => ({ name, type })) })
    expect(says({ day: 'date', order_id: 'integer', state: 'text' }, ['day', 'order_id'])).toBe('Each row is a copy of one order_id as it was on one day, so each of them stands there again and again. A question that names no time is about the rows of the last day, also when it only counts. Nothing is counted or added up over several days.')
    expect(says({ taken_at: 'timestamp', order_id: 'integer', state: 'text' }, ['order_id', 'taken_at'])).toContain('is about the newest copy of each order_id, also when it only counts.')
  })
})
