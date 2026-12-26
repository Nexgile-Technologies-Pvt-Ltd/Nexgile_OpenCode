/** Where a sentence ends. A number counts as proven when it stands in the sentence of its rule, so one that runs on into the next proves too much. */
import { describe, expect, test } from 'bun:test'
import { checkAnswer, nothingThrown } from '../answer.ts'
import { readDocument } from '../document.ts'
import { documentParts } from '../model.ts'
import { QuoteBook } from '../quotes.ts'
import { answer, rule, row, value } from '../../../bench/answers.ts'

const DE = ' Das ist ein Satz, der mit der Sache nichts zu tun hat und in dem die Wörter stehen.'
const EN = ' This is a sentence that has nothing to do with it, and it is in English for the test.'

test.each([
  ['A clerk may approve a refund of up to EUR 500. A team lead may approve one of up to EUR 800.', 'A clerk may approve a refund of up to EUR 500.'],
  ['Der Sachbearbeiter genehmigt bis EUR 500. Der Teamleiter genehmigt bis EUR 800.', 'Der Sachbearbeiter genehmigt bis EUR 500.'],
  ['The customer pays fees, taxes, etc. The team lead decides about more than EUR 800.', 'The customer pays fees, taxes, etc.'],
  ['With a receipt yes, otherwise no. The team lead decides about more than EUR 800.', 'With a receipt yes, otherwise no.'],
  ['The poster says “the clerk decides up to EUR 500.” The team lead decides about more than EUR 800.', 'The poster says “the clerk decides up to EUR 500.”'],
])('a limit of the next sentence is not proven by this one: %s', (text, quote) => {
  const document = readDocument({ name: 'refunds.md', text: `# Refunds\n\n${text}\n` })
  const thrown = nothingThrown()
  const said = answer([rule('Who decides', quote, { asks: [value('amount', 'Amount', 'amount:EUR')], gives: value('allowed', 'Allowed', 'yes_no'), rows: [row(['amount at_most 800'], 'yes')], otherwise: 'no' })])
  const { rules: [found] } = checkAnswer(said as unknown as Record<string, unknown>, documentParts(document)[0]!, new QuoteBook(document), 'test-model-1', thrown)
  expect(found).toMatchObject({ statements: [{ found: { sentence: quote } }], reading: null })
  expect(thrown.misread).toBe(1)
})

describe('a point behind a number or a short form', () => {
  test.each([
    // the 14th of something, in German also with other words behind it
    ['Die Frist endet am 14. Januar 2027. Danach nicht.', 'Die Frist endet am 14. Januar 2027.'],
    ['Am 14. 3. 2026 endet die Frist. Dann ist es aus.', 'Am 14. 3. 2026 endet die Frist.'],
    ['Nach der 3. Mahnung sperrt die Buchhaltung den Kunden. Dann gilt Vorkasse.', 'Nach der 3. Mahnung sperrt die Buchhaltung den Kunden.'],
    ['Der Rabatt ist höchstens 20. Der Vertrieb fragt.', 'Der Rabatt ist höchstens 20.'],
    ['Der Betrag ist höchstens 500. Rechnungen darüber prüft die Leitung.', 'Der Betrag ist höchstens 500.'],
    ['Es gilt § 14. Rechnungen prüft die Leitung.', 'Es gilt § 14.'],
    ['Wir zahlen Gebühren, Steuern usw. Die Leitung prüft sie.', 'Wir zahlen Gebühren, Steuern usw.'],
    ['Der Kunde trägt die Gebühren usw. Rechnungen zahlen wir. Den Rest nicht.', 'Der Kunde trägt die Gebühren usw. Rechnungen zahlen wir.'],
  ])('in German: %s', (text, first) => {
    const document = readDocument({ name: 'a.md', text: text + DE })
    expect(document.language).toBe('de')
    expect(new QuoteBook(document).find(first)).toMatchObject({ sentence: first })
  })
  test.each([
    ['The 14. January is the last day. Then it is over.', 'The 14. January is the last day.'],
    ['The customer pays within 14. Goods stay with us.', 'The customer pays within 14.'],
    ['The rest is in No. 7. Goods stay with us.', 'The rest is in No. 7.'],
    ['Article No. 5 is not for sale. It is gone.', 'Article No. 5 is not for sale.'],
    ['Fees, taxes, etc. are paid by us. The rest is not.', 'Fees, taxes, etc. are paid by us.'],
    ['It takes min. 5 days and max. 3 weeks. Then we ask.', 'It takes min. 5 days and max. 3 weeks.'],
  ])('in English: %s', (text, first) => {
    const document = readDocument({ name: 'a.md', text: text + EN })
    expect(document.language).toBe('en')
    expect(new QuoteBook(document).find(first)).toMatchObject({ sentence: first })
  })
  test('the number of an item belongs to its item', () => {
    const book = new QuoteBook(readDocument({ name: 'a.md', text: `1. The manager approves it. 2. The clerk pays it.${EN}` }))
    expect(book.find('The manager approves it')).toMatchObject({ sentence: '1. The manager approves it.' })
    expect(book.find('The clerk pays it')).toMatchObject({ sentence: '2. The clerk pays it.' })
  })
})

test('in random texts, in paragraphs, short lines and pages, each sentence is found whole, and none of them with a word or a digit less', () => {
  let state = 1642
  const below = (n: number): number => { state = (Math.imul(state, 1103515245) + 12345) >>> 0; return Math.floor((((state >>> 8) & 0xffffff) / 0x1000000) * n) }
  const pick = <T>(list: readonly T[]): T => list[below(list.length)]!
  const WORDS = 'the customer pays one refund and manager approves within days unless goods broken order larger smaller invoice for supplier must never always Köln re-check e-mail his/her'.split(' ')
  const NUMBERS = ['500', '5,000', '14', '3.5', '10-15', '2026-12-01', 'EUR 300', '€40', '7%', '§ 4', 'No. 7', 'e.g.', 'Dr. Meyer']
  // not 14: at the beginning of a line, "14." is the number of an item for everybody
  const LAST = ['order', 'goods', 'EUR 300', '500', '€40', 'No. 7', 'e-mail', '2026-12-01']
  const FIRST = ['The', 'Goods', 'Each', 'Nobody', 'Suppliers', 'If', 'Köln']
  /** Lines of about 60 letters, as they come out of a PDF. */
  const lines = (text: string): string => { const all = ['']; for (const word of text.split(' ')) if (all.at(-1)!.length + word.length > 60) all.push(word); else all[all.length - 1] += (all.at(-1) === '' ? '' : ' ') + word; return all.join('\n') }
  for (let round = 0; round < 300; round++) {
    const paragraphs = Array.from({ length: 2 + below(5) }, () => Array.from({ length: 1 + below(4) }, () => `${pick(FIRST)} ${Array.from({ length: 5 + below(14) }, () => (below(5) === 0 ? pick(NUMBERS) : pick(WORDS))).join(' ')} ${pick(LAST)}${pick(['.', '.', '.', '!', '?', '.”'])}`))
    const inLines = below(2) === 0
    const book = new QuoteBook(readDocument({ name: 'a.txt', text: `${paragraphs.map((some) => { const text = some.join(' '); return inLines ? lines(text) : text }).join(inLines && below(2) === 0 ? '\f' : '\n\n')}\n\n${EN}` }))
    const all = paragraphs.flat()
    for (const sentence of all) {
      expect(book.find(sentence)).toMatchObject({ sentence })
      const words = sentence.split(' ')
      const at = 1 + below(words.length - 2)
      const shorter = words.toSpliced(at, 1).join(' ')
      if (words[at] !== words[at + 1] && words[at]?.toLowerCase() !== words[at - 1]?.toLowerCase()) expect([shorter, book.find(shorter)]).toEqual([shorter, 'not_there'])
      const number = /\d+/.exec(sentence)?.[0]
      if (number !== undefined && number.length > 1) expect([sentence, book.find(sentence.replace(number, number.slice(0, -1)))]).toEqual([sentence, 'not_there'])
    }
  }
})
