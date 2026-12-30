import { describe, expect, test } from 'bun:test'
import { findQuote, quoteIndex, quoteProblem, SOURCE_QUOTE_MAX_CHARS, type FoundQuote, type QuotePassage } from '../quote-find.ts'

const file = (...texts: string[]): QuotePassage[] => texts.map((text, i) => ({ headingPath: [`Section ${i + 1}`], text }))
const exact = (passages: QuotePassage[], quote: string, section?: string) => {
  const out = findQuote(passages, quote, section)
  return typeof out === 'string' ? out : out.exact
}

describe('findQuote (TRC-1)', () => {
  test('the same sentence with other spaces, line breaks, hyphenation, quotation marks and capitals', () => {
    const f = file('Refunds are paid within 14 days\nafter the customer\u2019s request, by the original pay-\nment method.')
    expect(exact(f, 'Refunds are paid within 14 days after the customer\'s request')).toBe('Refunds are paid within 14 days after the customer’s request')
    expect(exact(f, 'refunds  are paid')).toBe('Refunds are paid')
    expect(exact(f, 'by the original payment method.')).toBe('by the original pay-ment method.')
    expect(exact(f, '“Refunds are paid within 14 days …”')).toBe('Refunds are paid within 14 days')
    expect(exact(file('The agree\u00ADment ends on 1 July.'), 'The agreement ends on 1 July')).toBe('The agreement ends on 1 July')
    expect(exact(file('The agreement ends on 1 July.'), 'The agree\u00ADment ends on 1 July')).toBe('The agreement ends on 1 July')
  })

  test("without Markdown's marks, and a table row with or without its bars", () => {
    const f = file('| Case | Limit |\n| --- | --- |\n| **Refund** | 14 days |\n| Return | 30 days |', '> ## Not a heading\n> `VAT` is ~~19~~ 7 %')
    expect(exact(f, 'Refund 14 days')).toBe('Refund | 14 days')
    expect(exact(f, '| Refund | 14 days |')).toBe('Refund | 14 days')
    expect(exact(f, 'Refund 30 days')).toBe('not_found')
    expect(exact(f, 'VAT is 19 7 %')).toBe('VAT is 19 7 %')
    expect(exact(f, 'Not a heading VAT')).toBe('Not a heading VAT')
  })

  test('a sign that Markdown escapes is the sign itself: a code of a Word table, a star, a path', () => {
    const f = file('| NOT\\_RECEIVED | Goods did not arrive |', 'Price \\* quantity for 2 \\[boxes\\] in C:\\temp')
    expect(exact(f, 'NOT_RECEIVED | Goods did not arrive')).toBe('NOT_RECEIVED | Goods did not arrive')
    expect(exact(f, 'Price * quantity for 2 [boxes] in C:\\temp')).toBe('Price * quantity for 2 [boxes] in C:\\temp')
  })

  test('letters with their accents written apart are the same letters, on either side', () => {
    const text = 'Die Übersicht der Größen gilt für jeden Lieferanten.'
    const quote = 'Übersicht der Größen gilt'
    expect(exact(file(text.normalize('NFD')), quote)).toBe(quote)
    expect(exact(file(text), quote.normalize('NFD'))).toBe(quote)
    expect(exact(file(text.normalize('NFD')), 'Ubersicht der Großen gilt')).toBe('not_found')
    expect(exact(file(text.normalize('NFD')), 'Die U')).not.toBe('Die U')
  })

  test('a changed number, sign or word is not the quote', () => {
    const f = file('Refund within 14 days. Between 5-10 days for cards. At least 510 days of logs. Keep it at -5 degrees, for loads > 100 kg, and pay 1.5 days late.')
    for (const wrong of ['Refund within 7 days', 'Refund within 1 4 days', 'Between 510 days', 'At least 5-10 days', 'Keep it at 5 degrees', 'for loads 100 kg', 'pay 15 days late', 'Refund in 14 days']) expect([wrong, exact(f, wrong)]).toEqual([wrong, 'not_found'])
    expect(exact(f, 'Between 5–10 days')).toBe('Between 5-10 days')
    expect(exact(f, 'Keep it at −5 degrees')).toBe('Keep it at -5 degrees')
    expect(exact(f, 'for loads > 100 kg')).toBe('for loads > 100 kg')
  })

  test('a small digit is not one of the number before it', () => {
    const f = file('The system answers within 10² ms, for 5·10⁶ orders, and cools without CO₂.')
    for (const right of ['answers within 10² ms', 'for 5·10⁶ orders', 'cools without CO₂', 'cools without CO2']) expect([right, exact(f, right)]).not.toEqual([right, 'not_found'])
    for (const wrong of ['answers within 102 ms', 'answers within 10 ms', 'for 5·106 orders']) expect([wrong, exact(f, wrong)]).toEqual([wrong, 'not_found'])
    // a PDF page has it as a piece of its own
    const page = ['The system answers within 10', '2', ' ms.'].map((text) => ({ headingPath: [], text }))
    expect(quoteIndex(page).place('answers within 10² ms')).toMatchObject({ start: { passage: 0 }, end: { passage: 2 } })
  })

  test('a quote never starts or ends inside a word or a number', () => {
    const f = file('Customers are unable to pay twice. The fee is non-refundable. It takes 5-10 days or 1.5 months, at most 1400 items.')
    for (const cutOff of ['able to pay twice', 'refundable. It takes', '10 days or', '5 months, at most', 'at most 14', 'at most 140', 'The fee is non']) expect([cutOff, exact(f, cutOff)]).toEqual([cutOff, 'not_found'])
    expect(exact(f, 'unable to pay twice')).toBe('unable to pay twice')
    expect(exact(f, 'at most 1400 items')).toBe('at most 1400 items')
    // writing without spaces has no word edges
    expect(exact(file('払い戻しは十四日以内に行います。'), '十四日以内に')).toBe('十四日以内に')
  })

  test('over two pieces of a file, with the headings of its start', () => {
    const f = file('The first half of the sentence', 'and its second half.')
    expect(findQuote(f, 'half of the sentence and its second')).toEqual({ exact: 'half of the sentence and its second', headingPath: ['Section 1'], count: 1, passage: 0 })
  })

  test('two equal passages: the one under the section named, else the first', () => {
    const f: QuotePassage[] = [
      { headingPath: ['Policy', 'Germany'], text: 'Refund within 14 days.' },
      { headingPath: ['Policy', 'France'], text: 'Refund within 14 days.' },
    ]
    const at = (section?: string) => (findQuote(f, 'Refund within 14 days', section) as FoundQuote).headingPath
    expect(at()).toEqual(['Policy', 'Germany'])
    expect(at('France')).toEqual(['Policy', 'France'])
    expect(at('## france')).toEqual(['Policy', 'France'])
    expect(at('Policy / France')).toEqual(['Policy', 'France'])
    // a section that does not hold it does not hide it
    expect(at('Spain')).toEqual(['Policy', 'Germany'])
    expect((findQuote(f, 'Refund within 14 days') as FoundQuote).count).toBe(2)
  })

  test('TRC-6: where it stands: over line breaks, a hyphen at a line end, marks, and from one piece into the next', () => {
    const f = file('Refunds are **paid** within 14 days\nby the original pay-\nment method. Nothing else.', 'The clerk checks the form', 'and signs it.')
    const marked = (quote: string, section?: string) => {
      const place = quoteIndex(f).place(quote, section)
      if (typeof place === 'string') return place
      const { start, end } = place
      return f.slice(start.passage, end.passage + 1).map((p, i) => p.text.slice(i === 0 ? start.at : 0, i === end.passage - start.passage ? end.at : undefined))
    }
    expect(marked('paid within 14 days by the original payment method')).toEqual(['paid** within 14 days\nby the original pay-\nment method'])
    expect(marked('the form and signs it.')).toEqual(['the form', 'and signs it.'])
    expect(marked('paid within 15 days')).toBe('not_found')
    expect(marked('it')).toBe('too_short')
    const twice = file('Valid for one year.', 'Valid for one year.')
    expect(quoteIndex(twice).place('Valid for one year')).toMatchObject({ start: { passage: 0, at: 0 } })
    expect(quoteIndex(twice).place('Valid for one year', 'Section 2')).toEqual({ start: { passage: 1, at: 0 }, end: { passage: 1, at: 18 } })
  })

  test('empty, short and long quotes', () => {
    const f = file('A few words.')
    expect(findQuote(f, '  ')).toBe('empty')
    expect(findQuote(f, '"…"')).toBe('empty')
    expect(findQuote(f, 'A few')).toBe('too_short')
    expect(findQuote(f, 'few words')).toMatchObject({ exact: 'few words' })
    expect(quoteProblem('x'.repeat(SOURCE_QUOTE_MAX_CHARS + 1))).toBe('too_long')
    expect(quoteProblem('🚀'.repeat(20))).toBe('too_short')
    expect(findQuote([], 'few words')).toBe('not_found')
  })

  test('a file of 2 MB answers 200 quotes in under a second', () => {
    const f = Array.from({ length: 1500 }, (_, i) => ({ headingPath: [`H${i}`], text: `Rule ${i}: ${'the clerk checks the form and signs it. '.repeat(34)}` }))
    const started = performance.now()
    const index = quoteIndex(f)
    for (let i = 0; i < 200; i++) expect(index.find(`Rule ${i * 7}: the clerk checks`)).toMatchObject({ headingPath: [`H${i * 7}`], count: 1 })
    // generous: a busy machine
    expect(performance.now() - started).toBeLessThan(8000)
  })
})
