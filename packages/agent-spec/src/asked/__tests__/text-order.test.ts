/** "9994.41" stands behind "10721.52" when both are texts, and then the largest invoice is a wrong one. */
import { describe, expect, test } from 'bun:test'
import { object } from '../../meanings/across/__tests__/company.ts'
import { askableOf, type CheckedQuestion, checkQuestion, firstByText, inOrderOfNumbers } from '../index.ts'

type Field = Record<string, unknown>
const text = (title: string, more: Field = {}): Field => ({ type: 'string', title, agents_may: ['show', 'group'], ...more })
const FIELDS = { no: text('Number', { agents_may: ['show', 'group', 'join'] }), customer: text('Customer'), day: text('Day', { format: 'date' }), net: text('Net amount'), paid: { type: 'string', format: 'decimal', title: 'Paid', agents_may: ['show', 'add_up'] } }
const askable = askableOf({ objects: { invoice: object('invoice', 'erp', ['no'], FIELDS as never) }, links: {}, numbers: {}, things: {}, matches: {}, examples: {} } as never, ['invoice'], () => true, ['sales'])
const asked = (query: string): CheckedQuestion => {
  const found = checkQuestion(query, askable, { today: '2026-12-31', limit: 500 })
  if (!found.ok) throw new Error(found.problems.map(({ message }) => message).join(' '))
  return found.question
}
const ALL = 'select no, net from invoice order by net'
/** The amounts as a program puts them. */
const sorted = (amounts: Array<string | null>, query = ALL): Array<string | null> => inOrderOfNumbers(asked(query), amounts.map((net, at) => [String(at), net])).map(([, net]) => net!)
const FIRST = 'select no, net from invoice order by net desc limit 2'
/** Why the first two lines are not believed, when these came and those are among the rows. */
const problem = (came: string[], among: string[], query = FIRST): string | null => firstByText(asked(query), came.map((net, at) => [String(at), net]), askable)?.problem(among.map((net) => [net, '1'])) ?? null

describe('all lines of an answer', () => {
  test.each([
    ['with a point', ['10.50', '9.00', '120.00'], ['9.00', '10.50', '120.00']],
    ['as in German', ['1.234,56', '12,50', '999,00'], ['12,50', '999,00', '1.234,56']],
    ['as in English', ['1,234.56', '12.50', '999.00'], ['12.50', '999.00', '1,234.56']],
    ['with the sign of the money', ['1.234,56 €', '12,50 €', '999,00 €'], ['12,50 €', '999,00 €', '1.234,56 €']],
    ['with its code', ['EUR 1,234.56', 'EUR 12.50', '999.00 EUR'], ['EUR 12.50', '999.00 EUR', 'EUR 1,234.56']],
    ['whole numbers, such as a week', ['1', '10', '11', '2', '9'], ['1', '2', '9', '10', '11']],
    ['below nothing, also with the minus behind it', ['-5.00', '-10.00', '3.00', '7.00-'], ['-10.00', '7.00-', '-5.00', '3.00']],
  ])('stand in the order of their numbers, %s', (_, came, wanted) => {
    expect(sorted(came)).toEqual(wanted)
    expect(sorted(came, `${ALL} desc`)).toEqual(wanted.toReversed())
  })
  test('what is no number, and what is missing, stays where it is', () => {
    const many = Array.from({ length: 20 }, (_, at) => String(at + 1))
    expect(sorted(['-', ...many.toSorted(), null])).toEqual(['-', ...many, null])
  })
  test('the next column still decides between two of the same', () => {
    const query = 'select no, net from invoice order by net, no desc'
    expect(inOrderOfNumbers(asked(query), [['3', '10'], ['1', '10'], ['9', '9'], ['4', '9']])).toEqual([['9', '9'], ['4', '9'], ['3', '10'], ['1', '10']])
  })
  test.each([
    ['names', ['Ada 10', 'Ada 9'], ALL], ['numbers of bills, also where their letter is the sign of a currency', ['R10', 'R9', 'R100'], ALL], ['numbers among many words', ['10', '9', 'none', 'open', 'paid'], ALL], ['codes of the same length', ['000123', '000009'], ALL], ['one line', ['10'], ALL], ['nothing at all', [], ALL],
    ['a question without an order', ['10', '9'], 'select no, net from invoice'], ['one that is sorted by something else', ['10', '9'], 'select no, net from invoice order by no'],
  ])('%s are left alone', (_, came, query) => { expect(sorted(came, query)).toEqual(came) })
  test('an order that no line shows is left alone here', () => {
    const rows = [['a'], ['b']]
    expect(inOrderOfNumbers(asked('select no from invoice order by net'), rows)).toBe(rows)
  })
})

describe('only the first lines', () => {
  test('are not believed when other values have more digits', () => {
    const said = problem(['9994.41', '9990.00'], ['9994.41', '10721.52', '120.00'])
    expect(said).toStartWith('"Net amount" of "Invoices" holds numbers, and the source keeps them as texts.')
    for (const value of ['9994', '10721']) expect(said).not.toContain(value)
  })
  test('nor when the order is in no line', () => expect(problem([], ['999', '1000'], 'select no from invoice order by net desc limit 2')).not.toBeNull())
  test.each([
    ['all values have as many digits', ['80331', '80333'], ['10115', '80331', '01067']],
    ['they are words', ['Zoe', 'Yan'], ['Ada', 'Zoe']],
    ['they are words with digits in them', ['Z9', 'Y10'], ['Z9', 'A100']], ['they are the numbers of bills', ['R9', 'R10'], ['R9', 'R100']],
    ['there is one line only', ['999'], ['999']],
    ['the source says nothing more', ['999', '998'], []],
  ])('are believed when %s', (_, came, among) => expect(problem(came, among)).toBeNull())
  test('a list of names costs its source nothing more', () => {
    expect(firstByText(asked(FIRST), [['1', 'Zoe'], ['2', 'Yan']], askable)).toBeNull()
    expect(firstByText(asked(FIRST), [['1', '999'], ['2', '998']], askable)?.values.limit).toBe(200)
  })
  test.each(['select no, net from invoice order by day desc limit 2', 'select no, paid from invoice order by paid desc limit 2', 'select customer, count(*) from invoice group by customer order by 2 desc limit 2', 'select no, net from invoice limit 2'])('%s is not looked at', (query) => {
    expect(firstByText(asked(query), [['1', '999'], ['2', '998']], askable)).toBeNull()
  })
})
