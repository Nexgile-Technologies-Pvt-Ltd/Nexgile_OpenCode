/** How large a value may become. */
import { describe, expect, test } from 'bun:test'
import { VALUE_LIMIT } from '../../schema/limits.ts'
import { checkTemplate, checkValue, evaluateTemplate, evaluateValue, type ExprTypes, type ExprValues, type Json, sizeOf, typeOfData, whyTooLarge } from '../index.ts'

/** Always the same numbers for one seed. */
function numbers(seed: number): (below: number) => number {
  let state = seed
  return (below) => {
    state = (state * 1_103_515_245 + 12_345) % 2_147_483_648
    return Math.floor((state / 2_147_483_648) * below)
  }
}
function madeUp(next: (below: number) => number, depth = 0): Json {
  const kind = next(depth > 4 ? 6 : 9)
  if (kind === 0) return null
  if (kind === 1) return next(2) === 0
  if (kind === 2) return next(1_000_000)
  if (kind === 3) return -next(1000) / 8
  if (kind < 6) return 'abcdefghij'.slice(0, next(11))
  if (kind < 7) return Array.from({ length: next(5) }, () => madeUp(next, depth + 1))
  return Object.fromEntries(Array.from({ length: next(5) }, (_, index) => [`field${index}`, madeUp(next, depth + 1)]))
}

describe('the size of a value', () => {
  test('is the length of its JSON', () => {
    for (const value of [null, true, false, 0, -1.5, 1e21, '', 'a', [], {}, [1], [1, 2], { a: 1 }, { a: [], b: {} }] as Json[]) expect([value, sizeOf(value)]).toEqual([value, JSON.stringify(value).length])
    for (let seed = 1; seed <= 3_000; seed++) {
      const value = madeUp(numbers(seed))
      const { length } = JSON.stringify(value)
      expect([seed, sizeOf(value), sizeOf(value, length), sizeOf(value, length - 1)]).toEqual([seed, length, length, Infinity])
    }
  })

  test('nobody counts further than it matters, and a value that is deep is counted too', () => {
    let twice: Json = { text: 'x' }
    for (let level = 0; level < 200; level++) twice = { a: twice, b: twice }
    expect(sizeOf(twice, 1_000_000)).toBe(Infinity)
    let deep: Json = []
    for (let level = 0; level < 200_000; level++) deep = [deep]
    expect(sizeOf(deep)).toBe(400_002)
  })
})

describe('a value that is written', () => {
  const types: ExprTypes = { input: typeOfData({ type: 'object', properties: { text: { type: 'string' }, lines: { type: 'array', items: { type: 'object', properties: { amount: { type: 'string', format: 'decimal' } }, required: ['amount'] } } }, required: ['text', 'lines'] }) }
  const lines = Array.from({ length: 500_000 }, () => ({ amount: '1.00' }))
  const values: ExprValues = { input: { text: 'x'.repeat(VALUE_LIMIT / 4), lines } }
  const result = (json: Json, over = values) => {
    const { value, errors } = checkValue(json, types)
    expect(errors).toEqual([])
    return evaluateValue(value!, over)
  }
  const TOO_LARGE = 'This would hold more than 20 million characters, and no value of a run may be larger. Hand on only the fields that are needed, or a part of the list at a time.'

  test('holds as much as the limit says, and one character more is refused at the place where it comes', () => {
    const exactly = (more: number) => result({ a: '${input.text}', b: ['${input.text}'] }, { input: { text: 'x'.repeat(VALUE_LIMIT / 2 + more), lines: [] } })
    // {"a":"…","b":["…"]}
    const around = '{"a":"","b":[""]}'.length
    expect(exactly(-(around + 1) / 2).ok).toBe(true)
    expect(exactly(0)).toEqual({ ok: false, problem: { code: 'value_too_large', message: TOO_LARGE, from: 0, to: 0, path: ['b', 0] } })
  })

  test('a text of many texts stops at the first one that is too much', () => {
    const { template } = checkTemplate(Array(100_000).fill('${input.text}').join(' '), types)
    const at = performance.now()
    expect(evaluateTemplate(template!, values)).toMatchObject({ ok: false, problem: { code: 'value_too_large', message: TOO_LARGE } })
    expect(performance.now() - at).toBeLessThan(500)
  })

  test('lists in lists are not copied more often than they fit', () => {
    const at = performance.now()
    // each inner list fits alone, and all of them together would be 50 times too large
    expect(result(Array.from({ length: 50 }, () => ({ lines: ['${input.lines}', '${input.lines}'] })))).toMatchObject({ ok: false, problem: { code: 'value_too_large', path: [1, 'lines', 0] } })
    expect(performance.now() - at).toBeLessThan(4_000)
  })

  test('a field that is left out takes no room', () => {
    const optional: ExprTypes = { input: typeOfData({ type: 'object', properties: { a: { type: 'string' } } }) }
    const { value } = checkValue({ a: '${input.a}', b: 'x' }, optional)
    expect(evaluateValue(value!, { input: {} })).toEqual({ ok: true, value: { b: 'x' } })
  })

  test('a value that comes from somewhere else is asked with `whyTooLarge`', () => {
    expect([whyTooLarge('x'.repeat(VALUE_LIMIT - 2)), whyTooLarge('x'.repeat(VALUE_LIMIT - 1))?.code]).toEqual([null, 'value_too_large'])
  })
})
