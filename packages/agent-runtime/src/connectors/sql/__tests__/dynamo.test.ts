/** How a read of DynamoDB is planned and compared, without a server. `dynamo-tests.ts` asks a real one the same. */
import { describe, expect, test } from 'bun:test'
import { randomFrom } from '../../../testing/random.ts'
import { compareNumbers, compareTexts, fitting, plainNumber, sorting } from '../documents/compare.ts'
import { DIGITS, docOf, type Key, keyCondition, type Keys, planFor } from '../documents/dynamo-plan.ts'
import { pathOf } from '../documents/value.ts'
import type { Condition } from '../driver.ts'
import { itemOf, raw } from './dynamo-world.ts'

describe('numbers with every digit', () => {
  /** In whole pieces of 1E-40, so that whole numbers of JavaScript can compare them. */
  const piecesOf = (text: string): bigint => {
    const [mantissa = '', exponent = '0'] = text.toLowerCase().split('e')
    const [whole = '', fraction = ''] = mantissa.replace('-', '').split('.')
    return BigInt(`${whole}${fraction}`) * 10n ** BigInt(Number(exponent) - fraction.length + 80) * (mantissa.startsWith('-') ? -1n : 1n)
  }
  test('two of them are compared as whole numbers would be, however they are written', () => {
    const random = randomFrom(7)
    const digits = (count: number) => Array.from({ length: count }, () => random.below(10)).join('')
    const some = () => `${random.pick(['', '-'])}${random.pick(['0', '00', digits(1 + random.below(20))])}${random.pick(['', `.${digits(1 + random.below(18))}`, '.0', '.10'])}${random.pick(['', '', `E+${random.below(9)}`, `e-${random.below(9)}`])}`
    for (let round = 0; round < 5_000; round++) {
      const a = some()
      const b = random.below(4) === 0 ? plainNumber(a) : some()
      const [one, other] = [piecesOf(a), piecesOf(b)]
      expect({ a, b, sign: Math.sign(compareNumbers(a, b)) }).toEqual({ a, b, sign: one < other ? -1 : one > other ? 1 : 0 })
      expect({ a, plain: piecesOf(plainNumber(a)) }).toEqual({ a, plain: one })
    }
    expect(['80.10', '-0.0', '1E+3', '007', '1e-3', '-12.50'].map(plainNumber)).toEqual(['80.1', '0', '1000', '7', '0.001', '-12.5'])
  })
  test('texts stand in the order of their bytes, as the database has it', () => {
    // JavaScript has the first of these two behind the second one
    expect(['\u{1F9FE}', '\uFFFD', 'z', 'Z', '', 'ä'].toSorted(compareTexts)).toEqual(['', 'Z', 'z', 'ä', '\uFFFD', '\u{1F9FE}'])
  })
})

describe('conditions held against a document', () => {
  const document = docOf(itemOf({ n: raw({ N: '7.0' }), word: 'seven', yes: false, none: null, empty: '', list: [], tags: ['a', 7], items: [{ sku: 'P-1' }, { sku: 'P-2', count: 3 }], file: raw({ B: 'Nw==' }), files: raw({ BS: ['Nw=='] }), set: raw({ NS: ['1', '2'] }), inside: { deep: { er: 1 } } }))
  const fits = (column: string, is: string, value?: unknown) => fitting([{ column, is, ...(value !== undefined && (is === 'one_of' ? { values: value } : { value })) } as unknown as Condition], pathOf, DIGITS)(document)
  test('what is empty, and what is not', () => {
    for (const name of ['none', 'empty', 'list', 'nothing', 'inside.nothing', 'word.x']) expect({ name, is: [fits(name, 'is_empty'), fits(name, 'is_not_empty')] }).toEqual({ name, is: [true, false] })
    for (const name of ['n', 'word', 'yes', 'tags', 'items', 'file', 'inside', 'inside.deep.er']) expect({ name, is: [fits(name, 'is_empty'), fits(name, 'is_not_empty')] }).toEqual({ name, is: [false, true] })
  })
  test('a list fits when one of its items does, also a field of its documents, and an item by its place', () => {
    expect([fits('tags', 'equals', 'a'), fits('tags', 'equals', 7), fits('tags', 'equals', 'b'), fits('set', 'equals', 2), fits('set', 'more', 2)]).toEqual([true, true, false, true, false])
    expect([fits('items.sku', 'equals', 'P-2'), fits('items.1.sku', 'equals', 'P-2'), fits('items.0.sku', 'equals', 'P-2'), fits('items.count', 'at_least', 3)]).toEqual([true, true, false, true])
    expect([fits('items.sku', 'not_equals', 'P-2'), fits('nothing', 'not_equals', 'x'), fits('tags', 'one_of', []), fits('tags', 'one_of', ['x', '7'])]).toEqual([false, true, false, true])
  })
  test('only like is compared with like, and a file with nothing', () => {
    expect([fits('n', 'less', 'x'), fits('word', 'more', 5), fits('yes', 'less', true), fits('yes', 'less', 5), fits('file', 'at_least', ''), fits('file', 'equals', 'Nw=='), fits('files', 'equals', '1')]).toEqual([false, true, true, false, false, false, false])
    expect([fits('n', 'begins_with', '7'), fits('n', 'begins_with', '7.'), fits('word', 'begins_with', 'sev'), fits('word', 'begins_with', 's.v')]).toEqual([true, false, true, false])
  })
  test('the empty ones are the last in both directions, and values of several sorts have an order', () => {
    const all = [['e', null], ['a', 2], ['b', '10'], ['c', 10], ['d', true], ['f', undefined]].map(([id, v]) => docOf(itemOf({ id, ...(v !== undefined && { v }) })))
    const of = (down: boolean) => all.toSorted(sorting([{ column: 'v', down }], pathOf)).map((one) => one.get('id')).join('')
    expect([of(false), of(true)]).toEqual(['acbdef', 'dbcaef'])
  })
})

describe('the plan', () => {
  const key = (index: string | null, partition: string[], sort: string[], has: string[] | null = null): Key => ({ index, partition, sort, has: has && new Set(has), isLater: index !== null })
  const types = new Map(Object.entries({ shop: 'S', id: 'N', blob: 'B', a: 'S', b: 'S' }))
  const plan = (where: object[], { all = [key(null, ['shop'], ['id'])], order = [], wholeTable = false, fields = ['id'] }: { all?: Key[]; order?: { column: string; down: boolean }[]; wholeTable?: boolean; fields?: string[] } = {}) =>
    planFor({ kind: 'table', table: ['t'], columns: [], where: where as Condition[], order, wholeTable }, { table: 't', types, all } satisfies Keys, new Set(fields))
  const is = (column: string, value: unknown, how = 'equals') => ({ column, is: how, ...(how === 'one_of' ? { values: value } : { value }) })

  test('more than a thousand keys are refused', () => {
    const many = Array.from({ length: 40 }, (_, at) => String(at))
    expect(() => plan([is('a', many, 'one_of'), is('b', many, 'one_of')], { all: [key('two', ['a', 'b'], [])] })).toThrow('This read asks for 1,600 keys of "t". At most 1,000 are possible for one question.')
    // the second part of a key is left out before that, and compared afterwards
    expect(plan([is('shop', many, 'one_of'), is('id', many, 'one_of')])).toMatchObject({ by: 'key', asks: { length: 40 } })
  })
  test('of two conditions on one field the shorter list is asked for, and the other one is compared afterwards', () => {
    expect(plan([is('shop', ['x', 'y'], 'one_of'), is('shop', 'y')])).toMatchObject({ asks: [[{ name: 'shop', is: '=', values: [{ S: 'y' }] }]] })
    expect(plan([is('shop', 'x'), is('id', 5, 'more'), is('id', 7, 'more'), is('id', '9.50', 'at_most')])).toMatchObject({ asks: [[{}, { is: 'between', values: [{ N: '7' }, { N: '9.50' }] }]] })
    expect(plan([is('shop', 'x'), is('id', 9, 'more'), is('id', 7, 'less')])).toEqual({ by: 'nothing' })
  })
  test('a key of bytes cannot be named, and says so', () => {
    expect(() => plan([is('blob', 'Nw==')], { all: [key(null, ['blob'], []), key('by_a', ['a'], [])] })).toThrow('Compare with "equals" or "one_of": "a" (index by_a).')
    expect(() => plan([is('blob', 'Nw==')], { all: [key(null, ['blob'], [])] })).toThrow('and this read names none. A read that may')
  })
  test('the key of the table goes before an index, a range before none, and an order costs no document', () => {
    const all = [key(null, ['shop'], ['id']), key('by_a', ['shop'], ['a']), key('by_b', ['shop'], ['b'])]
    const of = (where: object[], more: object = {}) => { const found = plan([is('shop', 'x'), ...where], { all, ...more }); return found.by === 'key' ? found.key.index : found.by }
    expect([of([]), of([is('b', 'y', 'begins_with')]), of([is('id', 7)]), of([], { order: [{ column: 'b', down: true }] }), of([is('b', '', 'is_not_empty')], { order: [{ column: 'b', down: true }] })]).toEqual([null, 'by_b', 'documents', null, 'by_b'])
  })
  test('a name or a value never stands in the text of a condition', () => {
    const parts = [{ name: 'a = :v or #x', is: '=' as const, values: [{ S: ':v0_0' }] }, { name: 'id', is: 'between' as const, values: [{ N: '1' }, { N: '2' }] }]
    expect(keyCondition(parts)).toEqual({ KeyConditionExpression: '#k0 = :v0_0 and #k1 between :v1_0 and :v1_1', ExpressionAttributeNames: { '#k0': 'a = :v or #x', '#k1': 'id' }, ExpressionAttributeValues: { ':v0_0': { S: ':v0_0' }, ':v1_0': { N: '1' }, ':v1_1': { N: '2' } } })
  })
})
