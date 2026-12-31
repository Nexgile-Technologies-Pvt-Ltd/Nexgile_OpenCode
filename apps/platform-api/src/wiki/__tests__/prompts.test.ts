import { describe, expect, test } from 'bun:test'
import { checkQuestion, wrongIn } from '../prompts.ts'

describe('the check of what a page says', () => {
  const said = (n: number, right: unknown, beyond = '') => ({ n, beyond, right })

  test('each statement stands with the names of its lines, and lines that two share stand there once', () => {
    const range = { path: 'src/pay.ts', from: 3, to: 5 }
    const { message } = checkQuestion([{ words: 'It asks\nfor the money.', ranges: [range] }, { words: 'It writes the receipt.', ranges: [range, { path: 'src/mail.ts', from: 1, to: 1 }] }], ({ path }) => `the lines of ${path}`)
    expect(message.match(/<file lines="src\/pay\.ts:3-5">/g)).toHaveLength(1)
    expect(message).toContain('1. It asks for the money. (src/pay.ts:3-5)\n2. It writes the receipt. (src/pay.ts:3-5, src/mail.ts:1)')
  })

  test('what is wrong is named with what its lines do not show, and so is what the answer leaves out', () => {
    expect(wrongIn({ statements: [said(1, true), said(2, false, ' that MOST\n is 20 '), said(3, true)] }, 3)).toEqual(new Map([[1, 'that MOST is 20']]))
    expect(wrongIn({ statements: [said(3, true), said(1, true)] }, 3)).toEqual(new Map([[1, '']]))
    // said twice, once yes and once no: the order does not matter
    expect(wrongIn({ statements: [said(1, true), said(1, false)] }, 1)).toEqual(new Map([[0, '']]))
    expect(wrongIn({ statements: [said(1, false), said(1, true)] }, 1)).toEqual(new Map([[0, '']]))
    expect(wrongIn({ statements: [{ n: 1, beyond: 7, right: false }] }, 1)).toEqual(new Map([[0, '']]))
  })

  test('an answer in another shape is none', () => {
    for (const answer of [null, {}, { statements: 'all right' }, { statements: [said(4, true)] }, { statements: [said(0, true)] }, { statements: [said(1, 'yes')] }, { statements: [1, 2, 3] }, { statements: [null] }, { statements: [said(2, true)] }, { statements: [] }]) expect(wrongIn(answer, 3)).toBeNull()
  })
})
