/** What most numbers leave out of a table, also where they belong to another one: a number of the customer counts jobs, and the mark for a test is at the customer (#2481). */
import { expect, test } from 'bun:test'
import { company, number } from '../../meanings/across/__tests__/company.ts'
import type { MapForNumbers } from '../../meanings/index.ts'
import type { PackageNumber } from '../../schema/index.ts'
import { askableOf, checkQuestion, COUNTED_MORE, tellTables } from '../index.ts'
import { usualOf } from '../usual.ts'

const askable = (numbers: Record<string, Partial<PackageNumber>>, change: (map: ReturnType<typeof company>) => void = () => undefined) => {
  const map = company()
  map.numbers = Object.fromEntries(Object.entries(numbers).map(([id, one]) => [id, number(id, one)]))
  change(map)
  return askableOf({ ...map, examples: {} } as MapForNumbers & { examples: {} }, Object.keys(map.objects), () => true, ['sales'], { things: Object.keys(map.things), connections: ['crm', 'erp', 'support', 'warehouse'] })
}
/** Numbers of the customer and of the order, of which each says that a test counts nowhere. */
const SAY = {
  customers: { thing: 'customer', formula: 'count()', where: 'not is_test' },
  'open-orders': { thing: 'order', formula: 'count()', where: 'state == "open" and not customer.is_test' },
  turnover: { thing: 'order', formula: 'sum(weight)', where: 'state != "cancelled" and not customer.is_test' },
} as const
const letters = { thing: 'customer', formula: 'count_different(letter.id)', where: 'not is_test' } as const
const notes = (over: ReturnType<typeof askable>, query: string): string[] => {
  const found = checkQuestion(query, over, { today: '2026-12-31', limit: 100 })
  if (!found.ok) throw new Error(found.problems.map(({ message }) => message).join(' '))
  return found.question.notes.filter((one) => one.startsWith(COUNTED_MORE))
}

test('a number of the customer that counts letters is one of the letters, with its conditions as a question over them writes them', () => {
  const over = askable({ letters: { ...letters, where: 'not is_test and letter.reason != "spam"' }, 'written-letters': { ...letters, where: 'letter.reason != "spam" and not is_test' } })
  expect(usualOf(over, 'letter')).toEqual(['not customer.is_test', "reason != 'spam'"])
  // and nobody says anything of the lines of an order
  expect(usualOf(over, 'order-line')).toEqual([])
  expect(tellTables(over, ['How many letters?']).text).toContain("most numbers of the company take only the rows with not customer.is_test and reason != 'spam'.")
})

test('one number of a table is no habit, and what the whole company says of the customer is', () => {
  expect(usualOf(askable({ letters }), 'letter')).toEqual([])
  const over = askable({ ...SAY, letters: { ...letters, where: 'not is_test and letter.reason != "spam"' } })
  // what it says of the letters themselves is its own affair
  expect(usualOf(over, 'letter')).toEqual(['not customer.is_test'])
  expect(notes(over, 'SELECT count(*) FROM letter')).toEqual([`${COUNTED_MORE}: most of them take only the rows of letter with not customer.is_test, and this question says nothing about that.`])
  for (const said of ['SELECT count(*) FROM letter JOIN customer ON letter.client_ref = customer.account_no WHERE NOT customer.is_test', 'SELECT customer.is_test, count(*) FROM letter JOIN customer ON letter.client_ref = customer.account_no GROUP BY customer.is_test']) expect(notes(over, said)).toEqual([])
})

test('what a number says of the orders is no habit of the customers whom it counts: a customer can have none', () => {
  const over = askable({ ...SAY, buyers: { thing: 'order', formula: 'count_different(customer.account_no)', where: 'state != "cancelled" and not customer.is_test' }, regulars: { thing: 'order', formula: 'count_different(customer.account_no)', where: 'state != "cancelled" and not customer.is_test' } })
  expect(usualOf(over, 'customer')).toEqual(['not is_test'])
  expect(notes(over, 'SELECT count(*) FROM customer WHERE NOT is_test')).toEqual([])
  expect(notes(over, 'SELECT count(*) FROM customer')).toEqual([`${COUNTED_MORE}: most of them take only the rows of customer with not is_test, and this question says nothing about that.`])
  // and of the orders it is one
  expect(usualOf(over, 'order')).toEqual(expect.arrayContaining(["state != 'cancelled'", 'not customer.is_test']))
})

test('not where the numbers of the company do not agree, or where no question may touch the column', () => {
  const some = (where: string) => ({ thing: 'order', formula: 'count()', where })
  // three say it, and four say another thing of the customer
  const unlike = askable({ ...SAY, letters, a: some('customer.region == "DE"'), b: some('customer.region == "AT"'), c: some('customer.region == "CH"'), d: some('customer.region == "FR"'), e: some('customer.region == "IT"') })
  expect(usualOf(unlike, 'letter')).toEqual([])
  const closed = askable({ ...SAY, letters }, (map) => { (map.objects['account']!.fields['is_test'] as { agents_may: unknown }).agents_may = 'never' })
  expect(usualOf(closed, 'letter')).toEqual([])
  // a number whose formula goes over two tables counts neither of them
  expect(usualOf(askable({ ...SAY, both: { thing: 'customer', formula: 'count_different(letter.id) / count_different(order.order_no)', where: 'not is_test' } }), 'letter')).toEqual([])
})

test('what a number needs to work at all says nothing of the rows that count', () => {
  const of = (more: Partial<PackageNumber>): Partial<PackageNumber> => ({ thing: 'customer', formula: 'count_different(letter.id)', ...more })
  // the average of the stars takes the letters with stars, and a number by its day takes those with a day: nine of ten letters may have neither
  const over = askable({
    stars: of({ formula: 'average(letter.stars)', where: 'not is_test and not is_missing(letter.stars)' }),
    'stars-of-old': of({ formula: 'max(letter.stars)', where: 'not (is_missing(letter.stars)) and not is_test' }),
    written: of({ where: 'not is_test and not is_missing(letter.written_at)', day: 'letter.written_at' }),
    'written-too': of({ where: 'not is_test and not is_missing(letter.written_at)', day: 'letter.written_at' }),
  })
  expect(usualOf(over, 'letter')).toEqual(['not customer.is_test'])
  // where it is no part of the formula, and not its day, somebody has chosen it
  const chosen = askable({ a: of({ where: 'not is_missing(letter.stars)' }), b: of({ where: 'not is_missing(letter.stars)', day: 'letter.written_at' }), c: of({ where: 'is_missing(letter.order_ref)' }), d: of({ formula: 'count_different(letter.order_ref)', where: 'is_missing(letter.order_ref) and not is_missing(letter.stars)' }) })
  expect(usualOf(chosen, 'letter')).toEqual(['not is_missing(stars)', 'is_missing(order_ref)'])
})

test('a table that leads a thing has the same rows, so what the numbers of the one say holds for the other', () => {
  const real = { where: 'not is_test' } as const
  const of = (more: Partial<PackageNumber>): Partial<PackageNumber> => ({ thing: 'customer', formula: 'count()', ...real, ...more })
  const over = askable({ customers: of({}), 'in-the-north': of({ where: 'not is_test and region == "North"' }), 'with-letters': of({ formula: 'count_different(letter.client_ref)' }) })
  expect(usualOf(over, 'customer')).toEqual(['not is_test'])
  expect(usualOf(over, 'account')).toEqual(['not is_test'])
  expect(notes(over, 'SELECT count(*) FROM account')).toEqual([`${COUNTED_MORE}: most of them take only the rows of account with not is_test, and this question says nothing about that.`])
  // the list of the ERP has customers who are in no other one, and the numbers say nothing of these
  expect(usualOf(over, 'buyer')).toEqual([])
  // and the other way round, with the names that the thing has
  const letters = askable({ a: { object: 'letter', formula: 'count()', where: 'reason != "spam"' }, b: { object: 'letter', formula: 'sum(stars)', where: 'reason != "spam" and stars > 0' } })
  expect([usualOf(letters, 'letter'), usualOf(letters, 'claim')]).toEqual([["reason != 'spam'"], ["reason != 'spam'"]])
})

test('the first of the lines in the order of an amount can be one that no number of the company takes, and the newest ones are only looked at', () => {
  const over = askable({ ...SAY })
  const said = (query: string) => expect(notes(over, query)).toEqual([`${COUNTED_MORE}: most of them take only the rows of order with not customer.is_test, and this question says nothing about that.`])
  said('SELECT order_no, weight FROM order ORDER BY weight DESC LIMIT 1')
  said("SELECT order_no FROM order WHERE during(ordered_on, '2026') ORDER BY weight LIMIT 5")
  said('SELECT order_no, weight * 2 AS twice FROM order ORDER BY twice DESC LIMIT 5')
  for (const looked of [
    // of a time nobody reads which one is the most, and all lines are what they are
    'SELECT order_no, weight FROM order ORDER BY ordered_on DESC LIMIT 5', 'SELECT order_no, weight FROM order LIMIT 5', 'SELECT order_no, weight FROM order ORDER BY weight DESC',
    'SELECT order_no, weight FROM order JOIN customer ON order.buyer_no = customer.account_no WHERE NOT customer.is_test ORDER BY weight DESC LIMIT 1',
    'SELECT id, reason FROM letter ORDER BY id DESC LIMIT 5',
  ]) expect(notes(over, looked)).toEqual([])
})
