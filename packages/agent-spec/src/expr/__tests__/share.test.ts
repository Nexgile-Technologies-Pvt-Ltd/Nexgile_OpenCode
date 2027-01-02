/** An amount that goes to several: whatever the amount and the shares are, all parts together are the amount, and nobody gets more than a coin too much or too little. */
import { describe, expect, test } from 'bun:test'
import { checkExpression, evaluate } from '../index.ts'
import type { ExprType, ExprValues, Json } from '../index.ts'
import { partsOf } from '../share-functions.ts'

/** The same numbers in each run of the test. */
function numbers(seed: number): (most: number) => number {
  let state = seed
  return (most) => {
    state = (Math.imul(state, 1_103_515_245) + 12_345) >>> 0
    return (state >>> 8) % most
  }
}

const decimal: ExprType = { kind: 'decimal' }
const money = (currency: string): ExprType => ({ kind: 'money', currency })
const item = (fields: Record<string, ExprType>, optional: readonly string[] = []): ExprType => ({ kind: 'object', fields: Object.fromEntries(Object.entries(fields).map(([name, type]) => [name, { type, ...(optional.includes(name) && { optional: true as const }) }])) })
const input: ExprType = item({
  euros: money('EUR'), yen: money('JPY'), dinars: money('KWD'), hours: decimal, pieces: { kind: 'whole' }, text: { kind: 'text' },
  centres: { kind: 'list', least: 1, of: item({ id: { kind: 'text' }, share: decimal, price: money('EUR'), none: decimal, below: decimal }) },
  maybe: { kind: 'list', of: item({ id: { kind: 'text' }, share: decimal }, ['share']) },
  free: { kind: 'list', of: { kind: 'unknown' } },
})
const values: ExprValues = {
  input: {
    euros: '100.00', yen: '100', dinars: '10.000', hours: '7.5', pieces: 10, text: '100',
    centres: [{ id: 'a', share: '33.3', price: '10.00', none: '0', below: '-1' }, { id: 'b', share: '33.3', price: '0.00', none: '0', below: '2' }, { id: 'c', share: '33.4', price: '20.00', none: '0', below: '3' }],
    maybe: [], free: [{ id: 'a' }],
  },
}
function gives(source: string, from: ExprValues = values): Json {
  const { expression, errors } = checkExpression(source, { input })
  if (!expression) return errors.map(({ message }) => message).join(' ')
  const result = evaluate(expression, from)
  return result.ok ? result.value! : result.problem.message
}
const parts = (source: string, name: string) => (gives(source) as Record<string, Json>[]).map((one) => one[name])

describe('the parts of an amount', () => {
  test('are together always the amount, and each differs from its exact share by less than one coin', () => {
    for (let seed = 1; seed <= 3_000; seed++) {
      const any = numbers(seed)
      const coins = BigInt(any(2) === 0 ? any(1_000) : any(1_000_000_000)) * (any(4) === 0 ? -1n : 1n)
      const weights = Array.from({ length: 1 + any(40) }, () => BigInt(any(5) === 0 ? 0 : any(10_000)))
      if (!weights.some((one) => one > 0n)) weights[0] = 1n
      const all = weights.reduce((sum, one) => sum + one, 0n)
      const found = partsOf(coins, weights)
      expect(found.reduce((sum, one) => sum + one, 0n)).toBe(coins)
      found.forEach((part, place) => {
        const off = part * all - coins * weights[place]!
        expect(off > -all && off < all, `seed ${seed}, part ${place}`).toBe(true)
        // who has no share gets nothing, and nobody gets a part with the other sign
        if (weights[place] === 0n) expect(part).toBe(0n)
        expect(part * coins >= 0n).toBe(true)
      })
      expect(partsOf(coins, weights)).toEqual(found)
      // a credit note takes back exactly what the invoice shared out
      expect(partsOf(-coins, weights)).toEqual(found.map((part) => -part))
      // twice the shares are the same shares
      expect(partsOf(coins, weights.map((one) => one * 2n))).toEqual(found)
    }
  })

  test('that are left go to those that lost the most, and of equal ones to the first', () => {
    expect(partsOf(100n, [1n, 1n, 1n])).toEqual([34n, 33n, 33n])
    expect(partsOf(2n, [1n, 1n, 1n])).toEqual([1n, 1n, 0n])
    expect(partsOf(7n, [2n, 1n, 3n, 5n])).toEqual([1n, 1n, 2n, 3n])
    expect(partsOf(0n, [1n, 2n])).toEqual([0n, 0n])
    expect(partsOf(5n, [0n, 1n, 0n])).toEqual([0n, 5n, 0n])
  })

  test('of a long list are there at once', () => {
    const lines = Array.from({ length: 50_000 }, (_, index) => ({ id: String(index), share: String(index % 97) }))
    const from: ExprValues = { input: { ...(values.input as Record<string, Json>), maybe: lines } }
    const before = performance.now()
    expect(gives('sum(share_out(where(${input.maybe}, "share"), 123456.78, "part", "share"), "part") == 123456.78', from)).toBe(true)
    expect(performance.now() - before).toBeLessThan(5_000)
  })
})

describe('share_out', () => {
  test('gives each part in the coins of its currency', () => {
    expect(parts('share_out(${input.centres}, ${input.euros}, "part")', 'part')).toEqual(['33.34', '33.33', '33.33'])
    expect(parts('share_out(${input.centres}, ${input.yen}, "part")', 'part')).toEqual(['34', '33', '33'])
    expect(parts('share_out(${input.centres}, ${input.dinars}, "part")', 'part')).toEqual(['3.334', '3.333', '3.333'])
    expect(parts('share_out(${input.centres}, ${input.euros}, "part", "share")', 'part')).toEqual(['33.30', '33.30', '33.40'])
    // an amount is a share too, and who has none gets nothing
    expect(parts('share_out(${input.centres}, ${input.euros}, "part", "price")', 'part')).toEqual(['33.33', '0.00', '66.67'])
  })

  test('gives pieces as whole numbers, and other numbers with the digits that are asked for', () => {
    expect(parts('share_out(${input.centres}, ${input.pieces}, "part", 0)', 'part')).toEqual([4, 3, 3])
    expect(parts('share_out(${input.centres}, ${input.hours}, "part", "price", 1)', 'part')).toEqual(['2.5', '0.0', '5.0'])
    expect(checkExpression('share_out(${input.centres}, ${input.pieces}, "part", 0)', { input }).expression!.type).toMatchObject({ kind: 'list', of: { fields: { part: { type: { kind: 'whole' } }, id: { type: { kind: 'text' } } } }, least: 1 })
    expect(checkExpression('share_out(${input.centres}, ${input.euros}, "part")', { input }).expression!.type).toMatchObject({ of: { fields: { part: { type: { kind: 'money', currency: 'EUR' } } } } })
  })

  test('says what is wrong instead of losing a part of the amount', () => {
    const said = (source: string) => gives(source) as string
    expect(said('share_out(${input.centres}, 100.005, "part")')).toContain('Round it first: round(…, 2)')
    expect(said('share_out(${input.centres}, 10 / 3, "part")')).toContain('more digits after the point')
    expect(said('share_out(${input.centres}, ${input.yen} / 3, "part")')).toContain('which is 0')
    expect(said('share_out(${input.centres}, ${input.euros}, "part", "none")')).toBe('"none" is 0 in every item, so nobody gets the amount.')
    expect(said('share_out(${input.centres}, ${input.euros}, "part", "below")')).toContain('below zero')
    expect(said('share_out(${input.maybe}, ${input.euros}, "part")')).toContain('The list is empty')
  })

  test('says before a run what cannot be right', () => {
    const said = (source: string) => { const { errors } = checkExpression(source, { input }); return errors.map(({ message }) => message).join(' ') }
    expect(said('share_out(${input.centres}, ${input.euros}, "share")')).toContain('have a field "share" already')
    expect(said('share_out(${input.centres}, ${input.euros}, "my part")')).toContain('has a name in quotes')
    expect(said('share_out(${input.centres}, ${input.text}, "part")')).toContain('Write decimal(…) around a text')
    expect(said('share_out(${input.centres}, ${input.euros}, "part", "id")')).toContain('"id" is a text')
    expect(said('share_out(${input.centres}, ${input.euros}, "part", "gone")')).toContain('gone')
    expect(said('share_out(${input.centres}, ${input.euros}, "part", "share", 9)')).toContain('from 0 to 6')
    expect(said('share_out(${input.centres}, ${input.euros}, "part", "share", ${input.pieces})')).toContain('from 0 to 6')
    expect(said('share_out(${input.free}, ${input.euros}, "part")')).toContain('Describe them in the schema')
  })

  test('warns of a list that may be empty and of a share that may be missing', () => {
    const warned = (source: string) => checkExpression(source, { input }).warnings.map(({ message }) => message).join(' ')
    expect(warned('share_out(${input.maybe}, ${input.euros}, "part")')).toContain('This list may be empty')
    expect(warned('share_out(${input.maybe}, ${input.euros}, "part", "share")')).toContain('"share" may be missing in an item')
    expect(warned('share_out(${input.centres}, ${input.euros}, "part", "share")')).toBe('')
  })
})

describe('in_parts', () => {
  test('gives equal parts, the larger ones first', () => {
    expect(gives('in_parts(${input.euros}, 3)')).toEqual(['33.34', '33.33', '33.33'])
    expect(gives('in_parts(0.01, 3)')).toEqual(['0.01', '0.00', '0.00'])
    expect(gives('in_parts(-0.05, 3)')).toEqual(['-0.02', '-0.02', '-0.01'])
    expect(gives('in_parts(${input.pieces}, 3, 0)')).toEqual([4, 3, 3])
    expect(gives('in_parts(${input.euros}, ${input.pieces})')).toHaveLength(10)
  })
  test('stops at a count that is none, and at one that is too large', () => {
    const counted = (pieces: number) => gives('in_parts(${input.euros}, ${input.pieces})', { input: { ...(values.input as Record<string, Json>), pieces } })
    expect(counted(0)).toBe('The count is a whole number, and at least 1.')
    expect(counted(-3)).toBe('The count is a whole number, and at least 1.')
    expect(counted(1)).toEqual(['100.00'])
    expect(counted(5_000_000)).toContain('longer than')
  })
})
