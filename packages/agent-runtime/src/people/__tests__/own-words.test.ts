import { describe, expect, test } from 'bun:test'
import type { JsonObject } from '../../contracts/index.ts'
import { isTheirs, saysTheSame } from '../own-words.ts'

const [WROTE, WANTED] = ['Our lamp of April!!! Only today!!!', 'Our lamp of April is made of brass from old ships.']
const post = (text: string, more: JsonObject = {}): JsonObject => ({ text, picture: 'file-1', pictureText: 'A lamp on a table', ...more })
const said = { actionId: 'post-on-linkedin', refused: post(WROTE), wanted: post(WANTED) }
const theirs = (input: JsonObject, actionId = said.actionId) => isTheirs(said, { actionId, input })

describe('a text that somebody wrote anew', () => {
  test('is theirs, whatever the agent does with the rest', () => {
    expect(theirs(said.wanted)).toBe(true)
    expect(theirs(post(`  our lamp of April is made\nof brass from  old ships. `))).toBe(true)
    expect(theirs(post(`${WANTED} #lamps`, { picture: 'file-2' }))).toBe(true)
    expect(theirs({ text: WANTED })).toBe(true)
    // on another network, and as one text of several
    expect(theirs({ text: 'News', row: ['One', WANTED] }, 'post-on-x')).toBe(true)
    expect(isTheirs({ actionId: 'a', refused: { text: 'うちの新しいランプです' }, wanted: { text: '四月のランプは古い船の真鍮でできています' } }, { actionId: 'b', input: { text: '四月のランプは古い船の真鍮でできています。' } })).toBe(true)
  })

  test('is not theirs when the agent writes another one, or takes what stood there already', () => {
    expect(theirs(post('Come and see our new lamp in the shop today.'))).toBe(false)
    expect(theirs(post(WROTE))).toBe(false)
    // the words for the picture were the agent's before, and they still are
    expect(theirs({ pictureText: 'A lamp on a table' }, 'post-on-x')).toBe(false)
  })
})

describe('a value that somebody wants instead', () => {
  const refund = { actionId: 'book-refund', refused: { invoice: 'inv-4', amount: '500.00' }, wanted: { invoice: 'inv-4', amount: '300' } }
  test('is theirs when all of it is as they said', () => {
    expect(isTheirs(refund, { actionId: 'book-refund', input: { amount: '300.00', invoice: 'INV-4' } })).toBe(true)
    expect(isTheirs(refund, { actionId: 'book-refund', input: { amount: '300.00', invoice: 'inv-4', note: '' } })).toBe(true)
  })

  test('is theirs when they have typed the account number in groups of four, and the action got it without spaces', () => {
    const change = { actionId: 'change-account', refused: { supplier: 's-1', account: 'GB82WEST12345698765432' }, wanted: { supplier: 's-1', account: 'IBAN de89 3704 0044 0532 0130 00' } }
    expect(isTheirs(change, { actionId: 'change-account', input: { supplier: 's-1', account: 'DE89370400440532013000' } })).toBe(true)
    expect(isTheirs(change, { actionId: 'change-account', input: { supplier: 's-1', account: 'AT611904300234573201' } })).toBe(false)
  })

  test('is not theirs for another invoice, another amount or another action: a number or a name alone is nobody’s', () => {
    for (const input of [{ invoice: 'inv-5', amount: '300.00' }, { invoice: 'inv-4', amount: '300.01' }, { invoice: 'inv-4', amount: '300.00', note: 'For the lamp' }, {}] as JsonObject[]) expect(isTheirs(refund, { actionId: 'book-refund', input })).toBe(false)
    expect(isTheirs(refund, { actionId: 'charge', input: refund.wanted })).toBe(false)
  })
})

test('two values say the same', () => {
  for (const [a, b] of [[1, '1.00'], [null, undefined], ['', []], [true, true], [{ a: [1, { b: 'X y' }] }, { a: ['1.0', { b: 'x  Y', c: null }] }], [0, '0.00'], ['\u00fc', 'u\u0308']] as const) expect([a, b, saysTheSame(a as never, b as never)]).toEqual([a, b, true])
  for (const [a, b] of [[1, 2], [0, null], [false, null], [[1], [1, 2]], [[1], { 0: 1 }], [{ a: 1 }, { b: 1 }], ['a b', 'ab'], ['1', {}], [{}, '1']] as const) expect([a, b, saysTheSame(a as never, b as never)]).toEqual([a, b, false])
})
