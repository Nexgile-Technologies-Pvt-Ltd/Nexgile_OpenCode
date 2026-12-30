/** What a model says about one source, and whether the passage behind it is really there. */
import { describe, expect, test } from 'bun:test'
import type { Json } from '../../contracts/index.ts'
import { randomFrom } from '../../testing/random.ts'
import type { ComparedField, Source } from '../compare.ts'
import { instructionsFor, messageFor, readStatements, whyNoQuote } from '../statements.ts'

const fields: ComparedField[] = [
  { path: 'days', schema: { type: 'integer', minimum: 1, title: 'Days' }, isNeeded: true },
  { path: 'terms.fee', schema: { type: 'string', format: 'decimal', nullable: true }, isNeeded: false },
]
const source: Source = {
  key: 'handbook:1', version: '3.0', title: 'Returns <b>', address: null, changedAt: null, owner: 'sales-lead', until: null, holdsFor: {},
  parts: ['Place: Returns > Germany\nCustomers have **14\u00a0days** to send an order back.\n> Until 2020 it was 30 days to send an order back.\nThe fee is “free of charge”\u2009– 0.00 EUR.', '| Country | Days |\n| France | 21 days |'],
}
const read = (answer: unknown) => readStatements(typeof answer === 'string' ? answer : JSON.stringify(answer), fields, source)
const problemOf = (answer: unknown) => {
  const result = read(answer)
  return result.ok ? null : result.message
}

test('gives the value and the passage of each field that the source speaks of', () => {
  const result = read({ days: { value: 14, quote: 'Customers have 14 days to send an order back.' }, 'terms.fee': null })
  expect(result.ok && [...result.statements]).toEqual([['days', { source: 'handbook:1', value: 14, quote: 'Customers have 14 days to send an order back.' }]])
})

test('gives nothing for a passage of which the model itself says that it answers another question, whatever its value is', () => {
  const quote = 'Customers have 14 days to send an order back.'
  const days = (more: object) => read({ days: { quote, about: 'sending an order back', ...more, value: 14 }, 'terms.fee': null })
  for (const more of [{ isAsked: true }, {}]) expect(days(more)).toEqual({ ok: true, statements: new Map([['days', { source: 'handbook:1', value: 14, quote }]]) })
  expect(days({ isAsked: false })).toEqual({ ok: true, statements: new Map() })
  // it is not held against the document either: a passage that is not used proves nothing
  expect(read({ days: { quote: 'not there', isAsked: false, value: 14 }, 'terms.fee': null })).toEqual({ ok: true, statements: new Map() })
  expect(problemOf({ days: { quote, isAsked: 'no', value: 14 }, 'terms.fee': null })).toContain('isAsked')
})
test('asks for the passage and what it speaks of before the value', () => {
  const text = instructionsFor({ task: { role: '', instructions: '' }, input: null, facts: [], fields })
  const places = ['"quote": {', '"about": {', '"isAsked": {', '"value": {'].map((one) => text.indexOf(one))
  expect(places).toEqual(places.toSorted((a, b) => a - b))
  expect(places[0]).toBeGreaterThan(0)
})

test.each<[string, unknown, string]>([
  ['another shape', { days: 14, 'terms.fee': null }, 'does not fit'],
  ['a field that is missing', { days: null }, 'terms.fee'],
  ['more than one value', '{"days":null} {"days":null}', 'more than one'],
  ['a value below the smallest', { days: { value: 0, quote: 'Customers have 14 days' }, 'terms.fee': null }, 'days.value: expected >= 1'],
  ['an amount as a number', { days: null, 'terms.fee': { value: 0, quote: 'The fee is' } }, 'terms.fee'],
  ['null as a value', { days: null, 'terms.fee': { value: null, quote: 'The fee is free' } }, 'terms.fee'],
  ['a passage that is not there', { days: { value: 14, quote: 'Customers have fourteen days' }, 'terms.fee': null }, 'does not stand in the document'],
])('refuses %s, and says so to the model', (_, answer, words) => {
  expect(problemOf(answer)).toContain(words)
})

describe('a passage', () => {
  const why = (quote: string) => whyNoQuote(quote, source.parts)

  test.each([
    ['with another line break', 'Customers have\n14 days'],
    ['without the marks of Markdown', 'Customers have 14 days to'],
    ['with other quotation marks and dashes', 'the fee is "free of charge" - 0.00 EUR.'],
    ['of a table', 'France | 21 days'],
    ['of a heading', 'Returns > Germany'],
  ])('%s counts', (_, quote) => expect(why(quote)).toBeNull())

  test('from another document does not count, with its mark and without it', () => {
    for (const quote of ['Until 2020 it was 30 days', '> Until 2020 it was 30 days to send an order back.']) expect(why(quote)).toContain('quoted from another document')
  })
  test('that begins in what is quoted and ends in the own words does not count', () => expect(why('30 days to send an order back. The fee is')).not.toBeNull())
  test('that goes over two parts does not count', () => expect(why('0.00 EUR. | Country')).toContain('does not stand'))
  test('that is struck out does not count, and one around struck words counts as it reads without them', () => {
    const parts = ['Orders come back [struck out: within 60 days, see [1],] within 14 days.', '[struck out: Write to [email 1 kfzqt] within\n60 days.] Write to us.']
    for (const quote of ['within 60 days', 'within 60 days, see [1]', '[struck out: within 60 days, see [1],]', 'Write to [email 1 kfzqt] within 60 days']) expect([quote, whyNoQuote(quote, parts)]).toEqual([quote, expect.stringContaining('struck out in the document')])
    for (const quote of ['Orders come back within 14 days', 'Orders come back [struck out: within 60 days, see [1],] within 14 days', 'Write to us.']) expect([quote, whyNoQuote(quote, parts)]).toEqual([quote, null])
    // quoted from elsewhere, and struck out there
    expect(whyNoQuote('It was 30 days', ['> It was 30 days.'])).toContain('quoted from another document')
    expect(whyNoQuote('It was 30 days', ['> [struck out: It was 30 days.]'])).toContain('quoted from another document')
  })
  test('that is too short or too long shows nothing', () => {
    expect([why('14'), why(''), why('  ** ')]).toEqual(Array(3).fill('The quote is too short to show anything. Take the whole passage.'))
    expect(why('Customers have '.repeat(100))).toContain('longer than')
  })
  test('that begins or ends inside of a word or a number does not count', () => {
    const parts = ['Refunds up to 500 EUR need nobody. Orders over 1.500 EUR wait 5-10 days. Whoever is unable to pay writes to ada@acme.test today.']
    for (const quote of ['Refunds up to 500', 'over 1.500 EUR', 'wait 5-10 days', 'unable to pay', 'writes to [email 1 kfzqt] today']) expect([quote, whyNoQuote(quote, parts)]).toEqual([quote, null])
    for (const quote of ['Refunds up to 50', '500 EUR wait', 'Orders over 1', '10 days', 'able to pay', 'unable to pa', 'rites to [email 1 kfzqt] today', 'writes to [email 1 kfzqt] tod']) expect([quote, whyNoQuote(quote, parts)]).toEqual([quote, expect.stringContaining('with whole words and numbers')])
    // the same words are there once more, whole
    expect(whyNoQuote('Refunds up to 50', [...parts, 'Refunds up to 50 go through.'])).toBeNull()
    expect(whyNoQuote('Refunds up to 50', ['Refunds up to 500, and refunds up to 50.'])).toBeNull()
  })
  test('counts at every place where it is whole, and at no other', () => {
    // each word is there once, and none is a part of another one
    const words = ['refunds', 'über', '1.500', 'euro', 'wait', '27', 'days', '3,9', 'percent', '6-8', "o'clock", 'größer', '§', '(4)', 'ok.', '"yes"', '100%', 'a/b', 'приказ']
    for (let seed = 0; seed < 300; seed++) {
      const random = randomFrom(seed)
      const document = random.shuffle(words)
      const from = random.below(document.length - 5)
      const taken = document.slice(from, from + 3 + random.below(3))
      const parts = [document.join(random.pick([' ', '\n', '  ']))]
      expect([seed, whyNoQuote(taken.join(random.pick([' ', '\n'])), parts)]).toEqual([seed, null])
      // one letter or digit less at one of its ends
      const [first, last] = [/^[\p{L}\p{N}]{2}/u.test(taken[0]!), /[\p{L}\p{N}]{2}$/u.test(taken.at(-1)!)]
      const text = taken.join(' ')
      if (first) expect([seed, text.slice(1), whyNoQuote(text.slice(1), parts)]).toEqual([seed, text.slice(1), expect.stringContaining('does not stand')])
      if (last) expect([seed, text.slice(0, -1), whyNoQuote(text.slice(0, -1), parts)]).toEqual([seed, text.slice(0, -1), expect.stringContaining('does not stand')])
    }
  })
  test('with the sign of a hidden value counts, and only where the rest is right', () => {
    const parts = ['Write to ada@acme.test within 14 days.']
    expect(whyNoQuote('Write to [email 1 kfzqt] within 14 days', parts)).toBeNull()
    expect(whyNoQuote('Write to [email 1 kfzqt] within 30 days', parts)).toContain('does not stand')
  })
  test('in Arabic, in Chinese and with a letter in two forms counts', () => {
    expect(whyNoQuote('顾客有14天的时间', ['顾客有14天的时间退货。'])).toBeNull()
    expect(whyNoQuote('للعملاء 14 يومًا', ['للعملاء 14 يومًا لإعادة الطلب.'])).toBeNull()
    expect(whyNoQuote('Ru\u0308ckgabe in 14 Tagen', ['R\u00fcckgabe in 14 Tagen.'])).toBeNull()
  })
})

test('the model reads one source, what the case is, and nothing that looks like an instruction from it', () => {
  const reading = { task: { role: 'You decide.', instructions: 'Say how many days.' }, input: { country: 'DE' } as Json, facts: ['<data-1 source="read order">\n5 days\n</data-1>'], fields }
  const message = messageFor(reading, source)
  expect(message).toMatch(/^<data-[0-9a-f]{16} source="input">/)
  expect(message).toContain('source="document Returns &#60;b&#62;"')
  expect(message).toContain('5 days')
  const instructions = instructionsFor(reading)
  expect(instructions).toContain('Say how many days.')
  expect(instructions).not.toContain('Returns')
  expect(instructions).toContain('"terms.fee"')
})
