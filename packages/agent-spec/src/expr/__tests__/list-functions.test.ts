/** What `where`, `sort`, `first`, `unique`, `pick`, `sum` and `join` promise beyond the shared list of cases: types, warnings, order and time. */
import { describe, expect, test } from 'bun:test'
import { checkExpression, evaluate, sayType, typeOfData } from '../index.ts'
import type { ExprTypes, Json } from '../index.ts'
import { randomFrom, Writer, groupOf, schemaOf, referencesTo, valueOf } from '../../testing/index.ts'

const run = { id: 'run-1', caseId: 'case-1', startedAt: '2027-03-27T23:30:00Z', timeZone: 'Europe/Berlin' }

const types: ExprTypes = {
  input: typeOfData({
    type: 'object',
    required: ['lines', 'names'],
    properties: {
      lines: {
        type: 'array',
        maxItems: 10_000,
        items: {
          type: 'object',
          required: ['id', 'amount', 'due', 'price', 'currency'],
          properties: {
            id: { type: 'string' },
            amount: { type: 'string', format: 'decimal', currency: 'EUR' },
            due: { type: 'string', format: 'date' },
            price: { type: 'string', format: 'decimal', currency_field: 'currency' },
            currency: { type: 'string' },
            discount: { type: 'string', format: 'decimal' },
            customer: { type: 'object', required: ['country'], properties: { country: { type: 'string', enum: ['DE', 'AT'] } } },
          },
        },
      },
      names: { type: 'array', minItems: 2, maxItems: 5, items: { type: 'string' } },
    },
  }),
}
const LINES = '${input.lines}'

const line = (id: string, amount: string, more: Record<string, Json> = {}): Json => ({ id, amount, due: '2027-03-01', price: amount, currency: 'EUR', ...more })
const checked = (text: string) => checkExpression(text, types)
function valueFor(text: string, lines: Json[], names: Json[] = ['b', 'a']) {
  const { expression, errors } = checked(text)
  if (!expression) throw new Error(errors.map(({ message }) => message).join('\n'))
  const result = evaluate(expression, { input: { lines, names }, run })
  return result.ok ? result.value : `! ${result.problem.code}`
}

describe('the type of the result', () => {
  test.each([
    [`where(${LINES}, "amount", ">", 5)`, 'list'],
    [`sum(${LINES}, "amount")`, 'money'],
    [`pick(${LINES}, "due")`, 'list'],
    [`join(\${input.names}, ", ")`, 'text'],
    [`len(first(${LINES}, 3))`, 'whole'],
  ])('%s', (text, kind) => {
    const { type, errors, warnings } = checked(text)
    expect({ kind: type?.kind, errors, warnings }).toEqual({ kind: kind as never, errors: [], warnings: [] })
  })

  test('the sum of amounts keeps their currency, so it cannot be added to another one', () => {
    expect(checked(`sum(${LINES}, "amount")`).type).toEqual({ kind: 'money', currency: 'EUR' })
  })

  test('the first three are at most three, and so a step that takes three gets no warning', () => {
    expect(checked(`first(${LINES}, 3)`).type).toMatchObject({ kind: 'list', most: 3 })
    expect(checked('first(${input.names}, 4)').type).toMatchObject({ most: 4, least: 2 })
  })

  test('a filter may leave nothing, so the list has no smallest length any more', () => {
    expect(checked('where(${input.names}, "!=", "a")').type).not.toHaveProperty('least')
    expect(checked('max(pick(where(${input.lines}, "amount", ">", 5), "amount"))').warnings.map(({ code }) => code)).toEqual(['may_be_missing'])
  })

  test('sayType has words for each of them', () => {
    expect(sayType(checked(`sort(${LINES}, "amount")`).type!)).toBe(sayType(checked(LINES).type!))
  })
})

describe('a field that may be missing in an item', () => {
  test.each(['sum', 'sort', 'unique', 'pick'])('%s warns, and is quiet when only the items with it are taken', (name) => {
    expect(checked(`${name}(${LINES}, "discount")`).warnings.map(({ code }) => code)).toEqual(['may_be_missing'])
    expect(checked(`${name}(where(${LINES}, "discount"), "discount")`).warnings).toEqual([])
  })

  test('a field in a group that may be missing', () => {
    expect(checked(`sort(${LINES}, "customer.country")`).warnings.map(({ code }) => code)).toEqual(['may_be_missing'])
    expect(checked(`sort(where(${LINES}, "customer.country"), "customer.country")`).warnings).toEqual([])
    expect(checked(`where(${LINES}, "customer.country", "==", "FR")`).errors.map(({ code }) => code)).toEqual(['never_equal'])
  })

  test('an item without it fits neither == nor !=', () => {
    const lines = [line('a', '1', { discount: '1' }), line('b', '2'), line('c', '3', { discount: null })]
    expect(valueFor(`pick(where(${LINES}, "discount", "!=", 7), "id")`, lines)).toEqual(['a'])
    expect(valueFor(`pick(where(${LINES}, "discount", "==", 1), "id")`, lines)).toEqual(['a'])
  })
})

describe('an amount whose currency stands beside it', () => {
  test('the check knows the currency once a filter has named it', () => {
    expect(checked(`sum(where(${LINES}, "currency", "==", "EUR"), "price") > 5`).errors).toEqual([])
    expect(checked(`sum(where(${LINES}, "currency", "==", "EUR"), "price")`).type).toEqual({ kind: 'money', currency: 'EUR' })
    expect(checked(`sum(where(${LINES}, "currency", "!=", "EUR"), "price")`).type).toEqual({ kind: 'money', currency: null } as never)
  })

  test('two currencies are never added, and one unknown currency of nothing is no zero', () => {
    const mixed = [line('a', '1'), line('b', '2', { currency: 'USD' })]
    expect(valueFor(`sum(${LINES}, "price")`, mixed)).toBe('! wrong_currency')
    expect(valueFor(`sum(${LINES}, "price")`, [])).toBe('! missing')
    expect(checked(`sum(${LINES}, "price")`).warnings.map(({ code }) => code)).toEqual(['may_be_missing'])
  })
})

describe('the order', () => {
  test('equal ones keep their order, up and down', () => {
    const lines = [line('a', '1'), line('b', '2'), line('c', '1.0'), line('d', '2.00')]
    expect(valueFor(`pick(sort(${LINES}, "amount"), "id")`, lines)).toEqual(['a', 'c', 'b', 'd'])
    expect(valueFor(`pick(sort(${LINES}, "amount", "down"), "id")`, lines)).toEqual(['b', 'd', 'a', 'c'])
  })

  test('texts go by letters and not by the language of the machine', () => {
    expect(valueFor('sort(${input.names})', [], ['Zoe', 'ärger', 'adam', 'Bob', '10', '9'])).toEqual(['10', '9', 'adam', 'Bob', 'Zoe', 'ärger'])
  })

  test('the list that went in stays as it is', () => {
    const lines = [line('b', '2'), line('a', '1')]
    valueFor(`sort(${LINES}, "amount")`, lines)
    expect(lines.map((item) => (item as { id: string }).id)).toEqual(['b', 'a'])
  })
})

describe('exact numbers', () => {
  test('a thousand times 0.1 is 100', () => {
    expect(valueFor(`sum(${LINES}, "amount") == 100`, Array.from({ length: 1000 }, (_, at) => line(`${at}`, '0.1')))).toBe(true)
  })

  test('too many digits stop the run and are never rounded', () => {
    expect(valueFor(`sum(${LINES}, "amount")`, [line('a', '9'.repeat(40)), line('b', '9'.repeat(40))])).toBe('! too_large')
  })
})

describe('10,000 items', () => {
  const lines = Array.from({ length: 10_000 }, (_, at) => line(`id-${at}`, `${(at * 7919) % 10_007}.50`))

  test.each([
    [`sum(${LINES}, "amount") > 0`, true],
    [`len(where(${LINES}, "amount", ">=", 0))`, 10_000],
    [`len(unique(${LINES}, "id"))`, 10_000],
    [`pick(first(sort(${LINES}, "amount"), 1), "id")`, ['id-0']],
  ])('%s has its result within a second', (text, wanted) => {
    const start = performance.now()
    const value = valueFor(text, lines)
    expect(performance.now() - start).toBeLessThan(1_000)
    expect(value as unknown).toEqual(wanted)
  })
})

test('names that every object of JavaScript has are no fields', () => {
  for (const name of ['constructor', '__proto__', 'toString', 'hasOwnProperty', 'customer.constructor', '', '.', 'id.', '.id', 'id.length']) {
    expect({ name, codes: checked(`pick(${LINES}, ${JSON.stringify(name)})`).errors.map(({ code }) => code) }).toEqual({ name, codes: ['unknown_field'] })
  }
})

test('the made-up expressions use each function, and many of them have a value', () => {
  const seen: Record<string, number> = {}
  for (let seed = 0; seed < 12_000; seed++) {
    const random = randomFrom(seed)
    const input = groupOf(random, 2)
    const item = schemaOf(random, 1)
    const known: ExprTypes = { input: typeOfData(input), item: typeOfData(item) }
    const text = new Writer(random, [...referencesTo('input', known.input!), ...referencesTo('item', known.item!)]).number(2)
    const { expression } = checkExpression(text, known)
    if (!expression || !evaluate(expression, { input: valueOf(input, random), item: valueOf(item, random), index: 0, run }).ok) continue
    for (const [name] of text.matchAll(/\b(where|sort|first|unique|pick|sum)(?=\()/g)) seen[name] = (seen[name] ?? 0) + 1
  }
  for (const name of ['where', 'sort', 'first', 'unique', 'pick', 'sum']) expect({ name, often: (seen[name] ?? 0) > 5 }).toEqual({ name, often: true })
})
