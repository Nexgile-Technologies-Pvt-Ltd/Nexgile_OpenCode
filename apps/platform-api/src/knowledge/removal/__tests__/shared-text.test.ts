import { describe, expect, test } from 'bun:test'
import { comparable, QUOTE_MIN_CHARS, SharedText, textsIn } from '../shared-text.ts'

const read = (text: string) => String.fromCharCode(...comparable([text]))
const FILE = 'A refund is paid within ten working days after the returned parcel reached the warehouse in Lyon. Gift cards are never paid out in cash.'

describe('comparable', () => {
  test('capitals, marks, dashes and line breaks do not count', () => {
    expect(read('## **Refunds** are\n  paid `in ten` days — or\u00a0less')).toBe('refunds are paid in ten days or less')
    expect(read('| Name | Days |\n| --- | --- |\n| Refund | 10 |')).toBe('name days refund 10')
    expect(read('\u201eRück\u00aderstattung\u201c \ufb01ndet statt')).toBe('"rückerstattung" findet statt')
    expect(read('   ')).toBe('')
  })
  test('parts stay apart', () => {
    expect([...comparable(['ab ', '', ' c'])]).toEqual([97, 98, 1, 99])
  })
})

describe('textsIn', () => {
  test('finds every text of a JSON value', () => {
    expect(textsIn({ a: 'x', b: [1, null, { c: 'y', d: ['z'] }], e: true })).toEqual(['x', 'y', 'z'])
    expect(textsIn(null)).toEqual([])
  })
})

describe('SharedText', () => {
  const shared = new SharedText([[FILE], ['Something else entirely stands in the second file, with other words in every line.']])

  test('a quote of 40 characters counts, wherever it starts in the file, and one of 39 does not', () => {
    const plain = read(FILE)
    for (let from = 0; from + QUOTE_MIN_CHARS <= plain.length; from++) {
      const quote = plain.slice(from, from + QUOTE_MIN_CHARS)
      // a space at an end of the quote is no part of it
      const chars = quote.trim().length
      expect({ from, found: [...shared.find([`#1:${quote}:2`])] }).toEqual({ from, found: chars < QUOTE_MIN_CHARS ? [] : [[0, { passages: 1, chars }]] })
      expect({ from, found: [...shared.find([quote.slice(0, QUOTE_MIN_CHARS - 1)])] }).toEqual({ from, found: [] })
    }
  })

  test('the quote may be wrapped, emphasised and in other capitals', () => {
    expect(shared.find(['> A refund is **paid within\n> ten working days** after the RETURNED parcel'])).toEqual(new Map([[0, { passages: 1, chars: 66 }]]))
  })

  test('two quotes of one file are two passages, and each file has its own', () => {
    const found = shared.find(['A refund is paid within ten working days after it. Gift cards are never paid out in cash. Something else entirely stands in the second file'])
    expect(found.get(0)).toEqual({ passages: 2, chars: 46 })
    expect(found.get(1)?.passages).toBe(1)
  })

  test('no run goes over two fields, two files or the files\u2019 parts', () => {
    expect(shared.find(['A refund is paid within ten wor', 'king days after the returned pa']).size).toBe(0)
    const parts = new SharedText([['the first part ends with these words here', 'and the second one starts with those']])
    expect(parts.find(['ends with these words here and the second one starts']).size).toBe(0)
  })

  test('lines, dots and empty tables are nobody\u2019s quote', () => {
    const lines = new SharedText([['. . . . . . . . . . . . . . . . . . . . . . . . . . . . . . . .\n| | | | | | | |\n1. 2. 3. 4. 5. 6. 7. 8. 9.']])
    expect(lines.find(['. . . . . . . . . . . . . . . . . . . . . . . . . . . . . . . .']).size).toBe(0)
  })

  test('other scripts are compared too', () => {
    const file = '退货的包裹到达里昂仓库后，退款将在十个工作日内支付。礼品卡不得兑换成现金，也不得转让给其他客户或公司使用。'
    expect(new SharedText([[file]]).find([`见：${file.slice(3, 48)}`]).get(0)?.passages).toBe(1)
  })

  test('a file with the same row many thousand times, and long texts, take no time', () => {
    const row = '| 2026-01-01 | the same row of the same table once more | 100 |\n'
    const words = Array.from({ length: 200_000 }, (_, i) => `word${(i * 7919) % 104_729}`).join(' ')
    const began = performance.now()
    const many = new SharedText([[row.repeat(20_000)], [words]])
    const found = many.find([`${row}${'x'.repeat(100)} ${words.slice(500_000, 1_500_000)}`])
    expect(found.get(0)?.passages).toBe(1)
    expect(found.get(1)?.chars).toBeGreaterThan(900_000)
    expect(performance.now() - began).toBeLessThan(5_000)
  })
})
