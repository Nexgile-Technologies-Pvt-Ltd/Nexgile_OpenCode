/** How a text is cut into parts, and which of them fit a question. */
import { describe, expect, test } from 'bun:test'
import type { Block } from '../blocks.ts'
import { chooseParts, partsOf, type Part } from '../parts.ts'
import { likeness, wordsOf } from '../words.ts'

const textOf = (blocks: Block[]) => ({ blocks })
const sentence = (n: number) => `This is the sentence with the number ${n}. `

describe('parts', () => {
  test('two chapters or two pages never share a part, and small pieces of one do', () => {
    expect(partsOf(textOf([{ text: 'A', level: 1 }, { text: 'one' }, { text: 'two' }, { text: 'B', level: 2 }, { text: 'three' }, { text: 'C', level: 1 }, { text: 'four' }]))).toEqual([
      { place: 'A', text: 'one\ntwo' }, { place: 'A > B', text: 'three' }, { place: 'C', text: 'four' },
    ])
    expect(partsOf(textOf([{ text: 'one', page: 1 }, { text: 'two', page: 2 }, { text: 'three', page: 2 }]))).toEqual([{ place: 'Page 1', text: 'one' }, { place: 'Page 2', text: 'two\nthree' }])
  })

  test('a long piece is cut at the ends of sentences, and nothing of it is lost', () => {
    const long = Array.from({ length: 200 }, (_, i) => sentence(i)).join('').trim()
    const parts = partsOf(textOf([{ text: 'Rules', level: 1 }, { text: long }]))
    expect(parts.length).toBeGreaterThan(4)
    for (const { place, text } of parts) {
      expect(place).toBe('Rules')
      expect(text.length).toBeLessThanOrEqual(1_600)
      expect(text).toEndWith('.')
    }
    expect(parts.map(({ text }) => text).join(' ')).toBe(long)
  })

  test('one without a sentence is cut anywhere, but never inside a sign', () => {
    const long = 'x😀'.repeat(3_000)
    const parts = partsOf(textOf([{ text: long }]))
    expect(parts.map(({ text }) => text).join('')).toBe(long)
    expect(parts.every(({ text }) => text.isWellFormed())).toBe(true)
    expect(partsOf(textOf([{ text: '返品は三十日以内です。'.repeat(400) }])).every(({ text }) => text.endsWith('。'))).toBe(true)
  })

  test('headings without a text are what there is', () => {
    expect(partsOf(textOf([{ text: 'A', level: 1 }, { text: 'B', level: 2 }]))).toEqual([{ place: '', text: 'A\nB' }])
  })
})

describe('words', () => {
  test('in scripts with and without spaces', () => {
    expect(wordsOf('Wie lange ist die Rücksendefrist?')).toEqual(['wie', 'lange', 'ist', 'die', 'rücksendefrist'])
    expect(wordsOf('متى يعود المال؟')).toEqual(['متى', 'يعود', 'المال'])
    expect(wordsOf('返品の期限は何日ですか')).toContain('返品')
    expect(wordsOf('ﬁle Ａ')).toEqual(['file', 'a'])
    expect(wordsOf('?! …')).toEqual([])
  })

  test.each([['return', 'return', 1], ['return', 'returned', 0.6], ['Rücksendung', 'Rücksendungen', 0.6], ['order', 'ordinary', 0], ['reimbursement', 'reimburse', 0.6], ['orders', 'order', 0.6], ['refund', 'refuse', 0], ['the', 'them', 0], ['tax', 'taxi', 0]])('%s and %s: %p', (a, b, much) => {
    expect(likeness(a, b)).toBe(much)
    expect(likeness(b, a)).toBe(much)
  })
})

describe('the choice', () => {
  const document = (title: string, ...parts: Array<string | Part>) => ({ of: { title }, parts: parts.map((part, i) => (typeof part === 'string' ? { place: `Page ${i + 1}`, text: part } : part)) })
  const chosen = (question: string, documents: Parameters<typeof chooseParts>[1], most = 5) => {
    const { chosen: found, more } = chooseParts(question, documents, most)
    return { found: found.map(({ of, place }) => `${of.title}, ${place}`), more }
  }

  test('a word that few parts have counts more than one that all have', () => {
    const documents = [document('A', 'The order is sent. The order is packed. The order is paid.', 'The order has a voucher.'), document('B', 'The order leaves the house.')]
    expect(chosen('Which order has a voucher?', documents, 1)).toEqual({ found: ['A, Page 2'], more: true })
  })

  test('the place and the title count too, less than the text', () => {
    const documents = [document('Handbook', { place: 'Fees', text: 'Five for each parcel.' }, { place: 'Greeting', text: 'Hello.' }), document('Parcels abroad', { place: 'Page 1', text: 'Nothing more.' }), document('Letter', { place: 'Page 1', text: 'The fees for parcels are five.' })]
    expect(chosen('fees parcels', documents).found).toEqual(['Letter, Page 1', 'Handbook, Fees', 'Parcels abroad, Page 1'])
  })

  test('of a document that the search found by another word, the beginning comes last', () => {
    expect(chosen('reimbursement', [document('Refunds', 'Money goes back.', 'Within five days.'), document('B', 'Every reimbursement is checked.')])).toEqual({ found: ['B, Page 1', 'Refunds, Page 1'], more: false })
  })

  test('the same score: the document that the search put first', () => {
    expect(chosen('fee', [document('First', 'The fee.'), document('Second', 'The fee.')]).found).toEqual(['First, Page 1', 'Second, Page 1'])
  })

  test('Japanese and Arabic', () => {
    const documents = [document('規則', '配送は無料です。', '返品の期限は三十日です。'), document('قواعد', 'الشحن مجاني.', 'يعود المال خلال خمسة أيام.')]
    expect(chosen('返品の期限は何日ですか', documents, 1).found).toEqual(['規則, Page 2'])
    expect(chosen('متى يعود المال؟', documents, 1).found).toEqual(['قواعد, Page 2'])
  })

  test('a question without a word gives the beginnings', () => {
    expect(chosen('???', [document('A', 'one', 'two'), document('B', 'three')])).toEqual({ found: ['A, Page 1', 'B, Page 1'], more: false })
    expect(chosen('x', [])).toEqual({ found: [], more: false })
  })
})
