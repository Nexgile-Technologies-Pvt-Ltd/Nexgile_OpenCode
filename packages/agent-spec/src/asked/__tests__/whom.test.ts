/** Whom a number such as "active customers" counts, as a condition that a question can take (PRV-7, #2515). */
import { describe, expect, test } from 'bun:test'
import { company, number } from '../../meanings/across/__tests__/company.ts'
import type { MapForNumbers } from '../../meanings/index.ts'
import { type Askable, askableOf, checkQuestion, linesOfWhom, tellTables, WHOM } from '../index.ts'
import { sumWithoutToday, whomItCounts } from '../whom.ts'

const over = (map: MapForNumbers, ids = Object.keys(map.objects), roles = ['sales']): Askable => askableOf({ ...map, examples: {} }, ids, () => true, roles, { things: Object.keys(map.things), connections: ['crm', 'erp', 'support', 'warehouse'] })
/** With a number of whoever has ordered lately, or another one in its place. */
const withBuyers = (more: Partial<Parameters<typeof number>[1]> = {}): Askable => {
  const map = company()
  map.numbers['active-buyers'] = number('active-buyers', { title: 'Active buyers', thing: 'order', formula: 'count_different(buyer_no)', where: 'state != "cancelled"', day: 'ordered_on', looks_back: '90 days', ...more })
  return over(map)
}
const of = (more: Partial<Parameters<typeof number>[1]> = {}): string | undefined => {
  const askable = withBuyers(more)
  const found = askable.overThings!.numbers.find(({ id }) => id === 'active-buyers')
  if (!found) throw new Error(`Nobody can ask for ${JSON.stringify(more)}`)
  return whomItCounts(askable, found)?.condition
}
const check = (query: string, askable = withBuyers()) => checkQuestion(query, askable, { today: '2026-12-31', limit: 500 })
const ACTIVE = "EXISTS (SELECT 1 FROM order counted WHERE counted.buyer_no = customer.account_no AND counted.state != 'cancelled' AND during(counted.ordered_on, 'last 90 days to date'))"

describe('whom a number counts', () => {
  test('is a condition about the thing, with the rows, the conditions and the days of the number', () => {
    expect(of()).toBe(ACTIVE)
    // the key of the thing says the same as the column that leads to it
    expect(of({ formula: 'count_different(customer.account_no)' })).toBe(ACTIVE)
    expect(of({ looks_back: '12 months' })).toContain("during(counted.ordered_on, 'last 12 months to date')")
    expect(of({ looks_back: undefined, where: undefined })).toBe('EXISTS (SELECT 1 FROM order counted WHERE counted.buyer_no = customer.account_no)')
  })
  test('has what the number says of the thing itself outside of EXISTS', () => {
    expect(of({ where: 'state != "cancelled" and customer.region != "North" and not is_missing(customer.since)', looks_back: undefined }))
      .toBe("customer.region != 'North' AND not is_missing(customer.since) AND EXISTS (SELECT 1 FROM order counted WHERE counted.buyer_no = customer.account_no AND counted.state != 'cancelled')")
  })
  test('is a condition that the program takes, and the days of it are the ones of the number', () => {
    for (const where of ['state != "cancelled"', 'customer.region != "it\'s North" and state != "cancelled"']) {
      const askable = withBuyers({ where })
      for (const query of [`SELECT count(*) FROM customer WHERE ${of({ where })}`, `SELECT turnover FROM customer c WHERE c.region = 'North' AND ${of({ where })}`]) {
        const found = check(query, askable)
        expect([query, found.ok || found.problems.map(({ message }) => message)]).toEqual([query, true])
      }
    }
    const [asked, number] = [check(`SELECT count(*) FROM customer WHERE ${ACTIVE}`), check('SELECT active_buyers FROM order')]
    if (!asked.ok || !number.ok) throw new Error('Refused.')
    expect(JSON.stringify(asked.question)).toContain('2026-10-03')
    expect(number.question.notes).toEqual(['"Active buyers" looks back 90 days. It counts 2026-10-03 to 2026-12-31 here.'])
  })
  test('is nobody where it counts rows, adds up, counts something that is no thing, or has a choice or a third table in its condition', () => {
    for (const more of [
      { formula: 'count()' }, { formula: 'sum(weight)' }, { formula: 'count_different(channel)' }, { formula: 'count_different(customer.region)' }, { formula: 'count_different(buyer_no) * 2' },
      { where: 'state != "cancelled" or channel == "web"' }, { where: 'state != "cancelled" and customer.region == channel' },
    ]) expect([more, of({ looks_back: undefined, ...more })]).toEqual([more, undefined])
  })
  test('is nobody for whoever may not see these rows', () => {
    const map = company()
    map.numbers['active-buyers'] = number('active-buyers', { title: 'Active buyers', thing: 'order', formula: 'count_different(buyer_no)' })
    const { objects } = map
    const closed = over({ ...map, objects: { ...objects, order: { ...objects['order']!, questions: { ...objects['order']!.questions!, rows: [{ who: 'role:finance', all: true }] } } } })
    expect(whomItCounts(closed, closed.overThings!.numbers.find(({ id }) => id === 'active-buyers')!)).toBeNull()
  })
})

describe('a number that is written as if it were a column', () => {
  const said = (query: string): string => { const found = check(query); return found.ok ? '' : found.problems.map(({ message }) => message).join('\n') }
  test('is refused with the condition that takes those whom it counts', () => {
    expect(said('SELECT count(*) FROM customer WHERE active_buyers > 0')).toEndWith(`To take only those that it counts, write this condition in WHERE in its place: ${ACTIVE}.`)
    expect(said('SELECT count(*) FROM letter WHERE active_buyers > 0')).toEndWith(`write this condition in WHERE in its place, with customer in FROM or JOIN: ${ACTIVE}.`)
  })
  test('and without it inside of EXISTS, which holds no other one, and for a number that counts nobody', () => {
    const inside = said('SELECT count(*) FROM customer c WHERE EXISTS (SELECT 1 FROM letter l WHERE l.client_ref = c.account_no AND active_buyers > 0)')
    expect([inside.includes('is a number of the company and no column'), inside.includes('EXISTS (SELECT')]).toEqual([true, false])
    expect(said('SELECT count(*) FROM customer WHERE claims_per_thousand > 1')).toEndWith('A condition over it stands in HAVING.')
  })
})

describe('a number that adds up or counts rows', () => {
  const ending = (query: string, askable = withBuyers()): string => { const found = check(query, askable); return found.ok ? '' : found.problems.map(({ message }) => message).join('\n').split(' A condition over it stands in HAVING.')[1]! }
  const NOT_0 = ' To take only those for whom it is not 0, write this condition in WHERE in its place: '
  test('is refused with the condition of those who have such a row', () => {
    expect(ending('SELECT count(*) FROM customer WHERE turnover > 0')).toBe(`${NOT_0}EXISTS (SELECT 1 FROM order counted WHERE counted.buyer_no = customer.account_no AND counted.state != 'cancelled').`)
    expect(ending('SELECT region, orders FROM customer WHERE claims > 0 GROUP BY region')).toBe(`${NOT_0}EXISTS (SELECT 1 FROM claim counted WHERE counted.client_ref = customer.account_no).`)
    // of an order the claims lead to the order, and not to its customer
    expect(ending('SELECT orders FROM order WHERE claims > 0')).toBe(`${NOT_0}EXISTS (SELECT 1 FROM claim counted WHERE counted.order_ref = order.order_no).`)
  })
  test('with the table that the amount or a condition needs, and with the functions that a question knows too', () => {
    const map = company()
    map.numbers['pieces'] = number('pieces', { title: 'Pieces', thing: 'order', formula: 'sum(weight)', where: 'not is_missing(sent_on) and days_between(ordered_on, sent_on) > 3 and customer.region != "North"', day: 'ordered_on' })
    const askable = over(map)
    const condition = "customer.region != 'North' AND EXISTS (SELECT 1 FROM order counted WHERE counted.buyer_no = customer.account_no AND not is_missing(counted.sent_on) AND days_between(counted.ordered_on, counted.sent_on) > 3)"
    expect(ending('SELECT count(*) FROM customer WHERE pieces > 0', askable)).toBe(`${NOT_0}${condition}.`)
    const found = check(`SELECT count(*) FROM customer WHERE ${condition}`, askable)
    expect(found.ok || found.problems).toBe(true)
  })
  test('and without it where the rows do not lead to what is asked about, or two ways lead there', () => {
    for (const query of ['SELECT count(*) FROM product WHERE claims > 0', 'SELECT count(*) FROM order_line WHERE turnover > 0']) expect([query, ending(query)]).toEqual([query, ''])
    const map = company()
    map.links['order-payer'] = { ...map.links['order-buyer']!, id: 'order-payer', title: 'Who pays' }
    expect(ending('SELECT count(*) FROM customer WHERE turnover > 0', over(map))).toBe('')
  })
})

test('a model reads the condition of a number that looks back beside it, and of no other one', () => {
  const told = (askable: Askable) => tellTables(askable, ['How many active buyers are there?']).text
  expect(told(withBuyers())).toContain(`Whoever it counts, as a condition of a question: ${ACTIVE}.`)
  expect(told(withBuyers({ looks_back: undefined }))).not.toContain('Whoever it counts')
})

describe('the same sum without what a number says about today', () => {
  const other = (more: Partial<Parameters<typeof number>[1]> = {}): string | null => {
    const askable = withBuyers({ formula: 'sum(weight)', looks_back: undefined, day: undefined, ...more })
    const number = [...askable.numbers, ...askable.overThings!.numbers].find(({ id }) => id === 'active-buyers')
    if (!number) throw new Error(`Nobody can ask for ${JSON.stringify(more)}`)
    const found = sumWithoutToday(askable, number, askable.tables.filter(({ name }) => name === 'customer'), 'max(customer.credit_limit)')
    return found && `${found.without} | ${found.query}`
  }
  test('has the rows, the way to them and every other condition of the number', () => {
    expect(other({ where: 'state != "cancelled" and ordered_on < today() and customer.region != "North"' })).toBe("counted.ordered_on < today() | SELECT customer.account_no FROM customer JOIN order counted ON counted.buyer_no = customer.account_no WHERE customer.region != 'North' AND counted.state != 'cancelled' GROUP BY customer.account_no HAVING sum(counted.weight) > max(customer.credit_limit)")
    expect(other({ where: 'ordered_on < today()' })).toContain('ON counted.buyer_no = customer.account_no GROUP BY customer.account_no')
  })
  test('takes the amounts of one currency, where each row names its own', () => {
    expect(other({ formula: 'sum(net_amount)', where: 'ordered_on < today()', unit: 'EUR', day: 'ordered_on', rates: { object: 'rate' } })).toEndWith(" WHERE counted.currency = 'EUR' GROUP BY customer.account_no HAVING sum(counted.net_amount) > max(customer.credit_limit)")
  })
  test('is a question that the program takes', () => {
    const query = other({ where: 'state != "cancelled" and ordered_on < today()' })!.split(' | ')[1]!.replace('max(customer.credit_limit)', '5')
    const found = check(query)
    expect([query, found.ok || found.problems.map(({ message }) => message)]).toEqual([query, true])
  })
  test('is none when the number says nothing about today, or counts them itself', () => {
    for (const more of [{ where: 'state != "cancelled"' }, { where: undefined }, { where: 'ordered_on < today() or channel == "web"' }, { formula: 'count_different(buyer_no)', where: 'ordered_on < today()' }]) expect([more, other(more)]).toEqual([more, null])
  })
})

test('the numbers that say whom they count, in short: so a card can say that the question names them and the query leaves them out', () => {
  const lines = linesOfWhom(withBuyers()).split('\n')
  expect(lines).toHaveLength(1)
  expect(lines[0]).toStartWith('- active_buyers: Active buyers. ')
  expect(lines[0]).toEndWith(`${WHOM} ${ACTIVE}.`)
  expect(linesOfWhom(withBuyers({ looks_back: undefined }))).toBe('')
})
