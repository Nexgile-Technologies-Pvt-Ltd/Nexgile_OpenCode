/**
 * What the functions of a list give, as types and at the run: the fields that the editor offers are the fields that the format knows.
 * The compiler checks the lines with `@ts-expect-error`; the test checks that the same names are refused in plain JavaScript.
 */
import { describe, expect, test } from 'bun:test'
import { oneOf, optional, decimal, list, type Shape } from '../data.ts'
import { expressionText, ExpressionError, root, type BooleanExpr, type DecimalExpr, type IntegerExpr, type ObjectExpr, type TextExpr, type UnknownExpr } from '../expr.ts'

const INPUT = {
  lines: list({ part: 'text', quantity: 'integer', price: 'decimal', note: optional('text'), place: { city: 'text' } }),
  prices: list({ number: 'text', price: decimal({ currency: 'EUR' }), state: oneOf('open', 'old') }),
  table: 'text',
  groups: list({ id: 'text', tags: list('text') }),
} satisfies Shape
const input = () => root('input', INPUT, 'the input') as ObjectExpr<typeof INPUT>
const text = (value: unknown) => expressionText(value, 'x')

describe('the fields of what a list gives', () => {
  test('two lists that are merged have the fields of both, and the second price is price_2', () => {
    const both = input().lines.mergedWith(input().prices, 'part = number', 'both')
    const cities: string = text(both.where('state', '==', 'open').pick('price_2'))
    expect(cities).toBe('pick(where(merge(${input.lines}, ${input.prices}, "part = number", "both"), "state", "==", "open"), "price_2")')
    const largest: DecimalExpr = both.pick('price').largest()
    expect(text(largest)).toBe('max(pick(merge(${input.lines}, ${input.prices}, "part = number", "both"), "price"))')
    // @ts-expect-error the key of the second list stands once, under the name of the first one
    void (() => both.pick('number'))
    // @ts-expect-error a state is one of its values
    void (() => both.where('state', '==', 'closed'))
  })

  test('groups have the key and their items, and sums the key and the sum', () => {
    const groups = input().lines.groupedBy('part, place.city')
    expect(text(groups.flattened('items').pick('quantity').sum())).toBe('sum(pick(flatten(group(${input.lines}, "part, place.city"), "items"), "quantity"))')
    expect(text(groups.pick('city').contains('Berlin'))).toBe('contains(pick(group(${input.lines}, "part, place.city"), "city"), "Berlin")')
    const sums = input().lines.sumsBy('part', 'quantity, price')
    const whole: IntegerExpr = sums.pick('quantity').largest()
    const exact: DecimalExpr = sums.pick('price').sum()
    expect([text(whole), text(exact)]).toEqual(['max(pick(group_sum(${input.lines}, "part", "quantity, price"), "quantity"))', 'sum(pick(group_sum(${input.lines}, "part", "quantity, price"), "price"))'])
    // @ts-expect-error what is neither a key nor a sum is gone
    void (() => sums.pick('note'))
  })

  test('the parts of an amount stand in a new field, and are whole numbers when nothing can be cut', () => {
    const shared = input().lines.sharing('100.00', 'freight', { by: 'quantity' })
    const freight: DecimalExpr = shared.pick('freight').largest()
    expect(text(freight)).toBe('max(pick(share_out(${input.lines}, 100.00, "freight", "quantity"), "freight"))')
    expect(text(shared.pick('part').joined(', '))).toBe('join(pick(share_out(${input.lines}, 100.00, "freight", "quantity"), "part"), ", ")')
    const pallets: IntegerExpr = input().lines.sharing('7', 'pallets', { digits: 0 }).pick('pallets').largest()
    expect(text(pallets)).toBe('max(pick(share_out(${input.lines}, 7, "pallets", 0), "pallets"))')
    const [months, pieces]: [DecimalExpr, IntegerExpr] = [input().lines.sum('price').inParts(12).largest(), input().lines.sum('quantity').inParts(12, 0).largest()]
    expect([text(months), text(pieces)]).toEqual(['max(in_parts(sum(${input.lines}, "price"), 12))', 'max(in_parts(sum(${input.lines}, "quantity"), 12, 0))'])
    // @ts-expect-error a part is as large as a field says that the items have
    void (() => input().lines.sharing('100.00', 'freight', { by: 'weight' }))
    // @ts-expect-error nobody has seven digits after the point
    void (() => input().lines.sum('price').inParts(12, 7))
    const plain = input().lines as never as { sharing(...args: unknown[]): unknown }
    expect(() => plain.sharing('100.00', 5)).toThrow(ExpressionError)
    expect(() => plain.sharing('100.00', 'freight', { digits: 7 })).toThrow('.sharing() takes the digits after the point, from 0 to 6.')
  })

  test('the rows of a table have the types of their columns', () => {
    const rows = input().table.asRows('part = Part number, price: decimal, day: date?, ok: boolean', { separator: ';' })
    const price: DecimalExpr = rows.pick('price').largest()
    expect(text(price)).toBe('max(pick(parse_csv(${input.table}, "part = Part number, price: decimal, day: date?, ok: boolean", ";"), "price"))')
    // @ts-expect-error the heading is not the name
    void (() => rows.pick('Part number'))
    // @ts-expect-error an exact number is compared with an exact number
    void (() => rows.where('price', '>', true))
  })

  test('a name that is put together by the program is a value without a type, and nothing is refused too early', () => {
    const key: string = ['part', 'price'].join(', ')
    const sums = input().lines.sumsBy('part', key)
    expect(text(sums.pick('anything'))).toBe('pick(group_sum(${input.lines}, "part", "part, price"), "anything")')
  })

  test('texts, lists of lists and simple lists', () => {
    const tags = input().groups.flattened('tags')
    const has: BooleanExpr = tags.contains('x')
    const joined: TextExpr = tags.joined(', ')
    expect([text(has), text(joined)]).toEqual(['contains(flatten(${input.groups}, "tags"), "x")', 'join(flatten(${input.groups}, "tags"), ", ")'])
    const json: UnknownExpr = input().table.asJson()
    expect(text(json.is('x'))).toBe('parse_json(${input.table}) == "x"')
    // @ts-expect-error a list of texts has no field to sort by
    void (() => input().table.asRows('a').sortedBy('b'))
  })

  test('what no type can see is said when the package is built', () => {
    const lines = input().lines as never as { mergedWith(...args: unknown[]): unknown; where(...args: unknown[]): unknown }
    expect(() => lines.mergedWith('prices', 'part')).toThrow(ExpressionError)
    expect(() => lines.mergedWith(input().table, 'part')).toThrow(ExpressionError)
    expect(() => lines.mergedWith(input().prices, 5)).toThrow(ExpressionError)
    expect(() => lines.where('price', '=>', 5)).toThrow(ExpressionError)
  })
})
