import { describe, expect, test } from 'bun:test'
import { markOf, passagesOf } from '../index.ts'

/** Where what is read is cut, to the character: a person who follows a mark comes to one of these places. */
const textsOf = (value: unknown, place = ''): Array<[string, string]> => passagesOf([{ place, text: JSON.stringify(value) }], true).map((one) => [one.place, one.text])
const a = (many: number): string => 'a'.repeat(many)

describe('the passages of data', () => {
  test('an entry of up to 400 characters stands together, and what is longer goes on in the next one', () => {
    // the names, colons and commas count, too: 153 + 2 + 153 + 92
    const both = { x: a(150), y: a(150), z: 'b'.repeat(89) }
    expect(textsOf(both)).toEqual([['', `x: ${both.x}, y: ${both.y}, z: ${both.z}`]])
    const more = { ...both, z: `${both.z}b` }
    expect(textsOf(more)).toEqual([['', `x: ${both.x}, y: ${both.y}`], ['', `z: ${more.z}`]])
  })

  test('a text of up to 160 characters stays beside the other fields, and a longer one or one of several lines is read as a text', () => {
    expect(textsOf({ a: 1, note: a(160) })).toEqual([['', `a: 1, note: ${a(160)}`]])
    expect(textsOf({ a: 1, note: a(161) })).toEqual([['', 'a: 1'], ['note', a(161)]])
    expect(textsOf({ a: 1, note: 'It came.\nIt went.' })).toEqual([['', 'a: 1'], ['note', 'It came.'], ['note', 'It went.']])
  })

  test('without a sign of a list there is none', () => {
    for (const one of passagesOf([{ place: '', text: 'The money comes. It takes five days.' }])) expect('sign' in one).toBe(false)
    expect(passagesOf([{ place: '', text: '1. The money comes.\n2. It takes five days.' }]).map(({ sign }) => sign)).toEqual(['1.', '2.'])
  })

  test('what lies twelve deep is read, and what lies deeper is not, so that no data can keep a run busy', () => {
    const deep = (levels: number): unknown => Array.from({ length: levels }).reduce((inner: unknown) => ({ in: inner, a: 1, b: 2, c: 3 }), 'the word')
    const holds = (levels: number): boolean => textsOf(deep(levels)).some(([, text]) => text.includes('the word'))
    expect([holds(1), holds(13), holds(14)]).toEqual([true, true, false])
  })

  test('a list of plain values stands in one line, one with a gap or with objects does not, and each says how many there are', () => {
    expect(textsOf({ codes: ['A1'] })).toEqual([['codes', 'codes: 1 entry'], ['codes', 'A1']])
    expect(textsOf({ codes: ['A1', 'B2'] })).toEqual([['codes', 'codes: 2 entries'], ['codes', 'A1, B2']])
    expect(textsOf({ codes: [] })).toEqual([['codes', 'codes: 0 entries']])
    expect(textsOf({ codes: ['A1', null, 'B2'] })).toEqual([['codes', 'codes: 3 entries'], ['codes 1', 'A1'], ['codes 3', 'B2']])
    expect(textsOf([{ no: 1 }, { no: 2 }], 'answer')).toEqual([['answer', '2 entries'], ['answer > 1', 'no: 1'], ['answer > 2', 'no: 2']])
  })

  test('an empty field says nothing', () => {
    expect(textsOf({ a: null, b: 2 })).toEqual([['', 'b: 2']])
    expect(textsOf({ a: null })).toEqual([])
  })

  test('up to three short values are one value to a reader, such as an amount with its currency', () => {
    expect(textsOf({ total: { amount: '500.00', currency: 'EUR' } })).toEqual([['', 'total: 500.00 EUR']])
    expect(textsOf({ total: { amount: '500.00', currency: 'EUR', note: null } })).toEqual([['', 'total: 500.00 EUR']])
    expect(textsOf({ total: { a: 1, b: 2, c: 3 } })).toEqual([['', 'total: 1 2 3']])
    expect(textsOf({ total: { a: 1, b: 2, c: 3, d: 4 } })).toEqual([['total', 'a: 1, b: 2, c: 3, d: 4']])
    expect(textsOf({ total: { a: a(40) } })).toEqual([['', `total: ${a(40)}`]])
    expect(textsOf({ total: { a: a(41) } })).toEqual([['total', `a: ${a(41)}`]])
    expect(textsOf({ total: { a: 1, b: a(41) } })).toEqual([['total', `a: 1, b: ${a(41)}`]])
    expect(textsOf({ total: { a: 1, b: { c: 2 } } })).toEqual([['total', 'a: 1, b: 2']])
    expect(textsOf({ total: [1, 2] })).toEqual([['total', 'total: 2 entries'], ['total', '1, 2']])
  })

  test('the mark of a passage tells one from another, and does not mind how the spaces and signs are written', () => {
    expect(markOf('Zürich  is\nfar ')).toBe(markOf('Zu\u0308rich is far'))
    // the record of a run keeps these marks: one that is written differently would say that every source has changed since
    expect(['', 'a', 'Up to EUR 500.00 nobody is asked.', '🚢 القاهرة'].map(markOf)).toEqual(['wvjl67o803', '262p94epp1d', '1zxsdatp2np', 'm4lljxb0pr'])
    const marks = new Set(Array.from({ length: 20_000 }, (_, i) => markOf(`Order ${i} is paid.`)))
    expect(marks.size).toBe(20_000)
    for (const one of marks) expect(one).toMatch(/^[0-9a-z]{1,11}$/u)
  })
})
