import { describe, expect, test } from 'bun:test'
import { fixture } from '../../schema/__tests__/fixtures.ts'
import type { ObjectField } from '../../schema/index.ts'
import { parseExpression, writeReference } from '../../expr/index.ts'
import { ROW_FUNCTIONS, ROW_HELP, allOf, checkRows, columnsIn, fixedIn, isNever, rightsOf, type AskedTable, type RowsOptions } from '../index.ts'

const order = fixture('sales').objects.order!
const said = (text: string, table: AskedTable = order, options?: RowsOptions) => checkRows(text, table, options).errors.map(({ code, message }) => `${code}: ${message}`)
const ofPerson = (text: string) => said(text, order, { person: true })
const treeOf = (text: string) => {
  const parsed = parseExpression(text, { inRows: true })
  if (!parsed.ok) throw new Error(parsed.problem.message)
  return parsed.expr
}

describe('a condition over the rows of a table', () => {
  test('names the columns as they are', () => {
    for (const text of [
      'region == "DE"', 'region == "DE" and state != "cancelled"', 'not (region == "DE" or region == "AT")', 'one_of(region, "DE", "AT", "CH")', 'is_missing(shipped_day)', 'not is_missing(shipped_day)',
      'starts_with(product, "HB-")', 'contains(product, "drill")', 'net_amount >= 100', 'net_amount * 2 > 100.50', 'pieces > 3', 'shipped_day <= promised_day', 'order_day >= 2027-01-01', 'days_between(order_day, today()) < 30',
      'days_between(promised_day, shipped_day) > 0', '-pieces < 0',
    ]) expect([text, said(text)]).toEqual([text, []])
    expect(checkRows('shipped_day <= promised_day and region == "DE" and region != "AT"', order).columns).toEqual(['shipped_day', 'promised_day', 'region'])
  })

  test('a column that is not there is named, with the one that was meant', () => {
    expect(said('regoin == "DE"')).toEqual(['unknown_field: This table has no column "regoin". Did you mean "region"?'])
    expect(said('x == 1')[0]).toStartWith('unknown_field: This table has no column "x". It has order_no, order_day,')
    // the names of every object of the language, and one of another table
    for (const name of ['constructor', '__proto__', 'toString', 'segment']) expect([name, said(`is_missing(${name})`).map((one) => one.split(':')[0])]).toEqual([name, ['unknown_field']])
  })

  test('a value of another kind is no comparison', () => {
    expect(said('region == 3')[0]).toStartWith('wrong_type')
    expect(said('net_amount == "a lot"')[0]).toStartWith('wrong_type')
    expect(said('state == "paid"')[0]).toStartWith('never_equal')
    expect(said('region')[0]).toStartWith('wrong_type')
    expect(said('order_day == "2027-01-01"').length).toBe(1)
  })

  test('only what a database can say is possible', () => {
    expect(said('len(region) == 2')).toEqual([`not_allowed: "len" is not possible in a condition over rows. There are ${ROW_FUNCTIONS.filter((name) => name !== 'working_days_between').join(', ')}.`])
    expect(said('matches(region, "D.")')[0]).toStartWith('not_allowed')
    expect(said('sum(net_amount) > 100').some((one) => one.includes('"sum"'))).toBeTrue()
    expect(Object.keys(ROW_HELP)).toEqual([...ROW_FUNCTIONS])
  })

  test('an empty text is asked for with is_missing, and a column with a list not at all', () => {
    expect(said('region == ""')).toEqual(['not_allowed: A text without a letter is nothing, and an empty column fits no comparison. Ask is_missing(region), or not is_missing(region).'])
    expect(said('one_of(region, "DE", " ")')).toHaveLength(1)
    const table = { fields: { tags: { type: 'array' as const, items: { type: 'string' as const }, agents_may: ['show' as const] } } }
    for (const text of ['contains(tags, "x")', 'is_missing(tags)']) expect(said(text, table)).toEqual(['not_allowed: "tags" holds several values in one row, and a condition compares one. Let the database give what you need in a column of its own.'])
  })
  test('other notations are explained', () => {
    expect(said('${input.region} == "DE"')[0]).toContain('Write the name of a column as it is, without "${ }"')
    expect(said('order.region == "DE"')[0]).toContain('write only the name of the column')
    expect(said('region in ("DE", "AT")')[0]).toContain('one_of(country, "DE", "AT")')
    expect(said('shipped_day == null')[0]).toContain('is_missing(column)')
    expect(said("region = 'DE'").length).toBe(1)
    // nothing of the text is ever a second statement
    for (const text of ['region == "DE"; drop table x', 'region == "DE" -- and', '1 = 1 or region == "DE"', 'region == "DE" /* */']) expect([text, said(text).length > 0]).toEqual([text, true])
  })

  test('a column whose name is a word of the language has another way to be written', () => {
    const table: AskedTable = { fields: { not: { type: 'boolean', agents_may: ['show'] }, In: { type: 'string', agents_may: ['show'] } } }
    expect(said('${row.not} and ${row.In} == "x"', table)).toEqual([])
    expect(columnsIn(treeOf('${row.not}'))).toEqual(['not'])
    expect(['not', 'In', 'region'].map((name) => writeReference({ root: 'row', path: [name] }))).toEqual(['${row.not}', '${row.In}', 'region'])
    expect(said('not', table).length).toBe(1)
  })

  test('the person who asks is known only where it stands which rows a role sees', () => {
    expect(ofPerson('sales_person == ${person.email}')).toEqual([])
    expect(ofPerson('sales_person == ${person.id}')).toEqual([])
    expect(ofPerson('sales_person == ${person.name}')[0]).toContain('${person.email} and ${person.id}')
    expect(said('sales_person == ${person.email}')[0]).toContain('The person who asks is only known where it stands which rows a role sees')
  })

  test('personal data never stands in a condition', () => {
    const mistakes = ['sales_person == "mia@acme.test"', 'one_of(sales_person, "mia@acme.test")', 'starts_with(sales_person, "mia")', '"mia@acme.test" == sales_person', 'region == "DE" and sales_person != "mia@acme.test"']
    for (const text of mistakes) {
      const [one, ...others] = ofPerson(text)
      expect([text, others]).toEqual([text, []])
      expect(one).toContain('"sales_person" says something about a person')
      expect(one).not.toContain('mia')
    }
    expect(ofPerson('is_missing(sales_person)')).toEqual([])
  })

  test('that a column can be empty is no question', () => {
    const { errors, warnings } = checkRows('shipped_day > promised_day', order)
    expect([errors, warnings]).toEqual([[], []])
  })

  test('two currencies are not compared', () => {
    const product = fixture('sales').objects.product!
    expect(said('list_price > 100', product)).toEqual(['wrong_currency: The amounts in "list_price" are in the currency that "price_currency" names in each row. Say which one is meant: price_currency == "EUR" and … .'])
    expect(said('price_currency == "EUR" and list_price > 100', product)).toEqual([])
    expect(checkRows('list_price > 100', product, { fixed: new Map([['price_currency', 'EUR']]) }).errors).toEqual([])
    expect(said('price_currency == "EUR" or list_price > 100', product)[0]).toStartWith('wrong_currency')
  })

  test('the words are those of a table, and never a function that a database does not have', () => {
    const texts = ['region > 3', 'region + 1 == 2', 'region == 3', 'net_amount == "5"', 'pieces == "5"', 'region * 2 > 3', '-region > 1', 'state < "open"', 'round(net_amount) > 1', 'is_missing(net_amount * 2)', 'order_day > "x"']
    for (const text of texts) {
      const all = said(text)
      expect([text, all.length > 0]).toEqual([text, true])
      for (const one of all) expect([text, one]).toEqual([text, expect.not.stringMatching(/decimal\(|in the run|\$\{input|\$\{ \}/)])
    }
    expect(said('region > 3')).toEqual(['wrong_type: A text and a number cannot be compared. When "region" holds numbers, its table says so with "format: decimal".'])
  })

  test('an expression that is too long, or too deep, is refused', () => {
    expect(said(`${'('.repeat(60)}region == "DE"${')'.repeat(60)}`)[0]).toStartWith('too_deep')
    expect(said(`region == "${'x'.repeat(2_000)}"`)[0]).toStartWith('too_long')
  })
})

test('what nobody has said is not allowed', () => {
  const field = (agents_may?: ObjectField['agents_may']): ObjectField => ({ type: 'string', ...(agents_may && { agents_may }) })
  expect([field(), field('never'), field(['show', 'group'])].map((one) => [isNever(one), [...rightsOf(one)]])).toEqual([[true, []], [true, []], [false, ['show', 'group']]])
  expect([isNever(undefined), rightsOf(undefined).length]).toEqual([true, 0])
})

test('what always holds is known for each row that fits', () => {
  expect(allOf(treeOf('a == 1 and b == 2 and (c == 3 or d == 4)'))).toHaveLength(3)
  expect([...fixedIn([treeOf('currency == "EUR" and "DE" == region and pieces > 3')])]).toEqual([['currency', 'EUR'], ['region', 'DE']])
  // an "or" or a "not" holds for other rows too
  expect([...fixedIn([treeOf('currency == "EUR" or region == "DE"'), treeOf('not (currency == "EUR")'), treeOf('currency != "EUR"'), null, undefined])]).toEqual([])
})
