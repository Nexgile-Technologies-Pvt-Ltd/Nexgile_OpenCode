/** What a program holds against the sources, case by case: each line is a rule that somebody could take out by mistake. */
import { describe, expect, test } from 'bun:test'
import { claimsOf, ReadIndex } from '../index.ts'
import { isOneOff } from '../hold.ts'

/** A string is a text, anything else the answer of a system. */
const indexOf = (...sources: unknown[]): ReadIndex => new ReadIndex(sources.map((one, at) => ({ title: `source ${'abcdef'[at]}`, isData: true, parts: [{ place: '', text: typeof one === 'string' ? one : JSON.stringify(one) }] })))
const claim = (sentence: string) => claimsOf(sentence)[0]!
const missing = (sentence: string, ...sources: unknown[]): string[] => indexOf(...sources).missing(claim(sentence))

describe('what no source says', () => {
  test.each<[string, string, unknown, string[]]>([
    ['a word that counts what the writer counts is no mistake', 'There are two ways.', 'We pay.', []],
    ['with a unit it is', 'It takes two days.', 'We pay.', ['two days']],
    ['a currency that stands beside the amount', 'You get USD 512.40.', { amount: 512.4, currency: 'USD' }, []],
    ['another one', 'You get EUR 512.40.', { amount: 512.4, currency: 'USD' }, ['EUR 512.40']],
    ['an amount beside no currency', 'You get EUR 512.40.', { amount: 512.4, days: 3 }, []],
    ['a day with the year of another day', 'It was sent on 4 May 2026.', 'Sent on 4 May 2025. Paid on 5 June 2026.', ['4 May 2026']],
    ['a day whose year stands somewhere else', 'It was sent on 4 May 2026.', 'This is the year 2026. Sent on 4 May.', []],
    ['a day whose year is the one of another day', 'It was sent on 4 May 2026.', 'Sent on 4 May. Paid on 5 June 2026.', []],
    ['a day whose year is nowhere', 'It was sent on 4 May 2026.', 'Sent on 4 May.', ['4 May 2026']],
    ['a month in which a day of a source lies', 'It was sent in May 2026.', 'Sent on 4 May 2026.', []],
    ['and another month', 'It was sent in June 2026.', 'Sent on 4 May 2026.', ['June 2026']],
    ['the digits of a code', 'It is about invoice 123.', 'See INV-123.', []],
    ['a full hour as a number', 'We close at 14.', 'We close at 14:00.', []],
    ['which counts nothing', 'It takes 14 days.', 'We close at 14:00.', ['14 days']],
    ['the minutes are part of an hour', 'We close at 14.', 'We close at 14:30.', ['14']],
    ['the number of an item', 'It is point 2.', '1. We pay.\n2. We write.', []],
    ['which counts nothing, too', 'It takes 2 days.', '1. We pay.\n2. We write.', ['2 days']],
    ['what looks like a day can be an amount', 'It costs 22.06.', { price: 22.06 }, []],
    ['and what looks like an amount a day', 'It was paid on 22.06.', 'Paid on 22 June.', []],
    ['also with one digit', 'The factor is 1.5.', { factor: 1.5 }, []],
    ['or as a day of a month', 'Das Geld kam am 1.5.', 'Bezahlt am 1. Mai.', []],
    ['an amount at the end of a sentence is no day', 'You get EUR 1.5.', 'Paid on 1 May.', ['EUR 1.5']],
    ['and a day before an amount is one', 'Am 22.06. EUR 500 bezahlt.', 'EUR 500 am 22. Juni.', []],
    ['but not when a source says neither', 'It costs 22.06.', 'We pay.', ['22.06']],
    ['two numbers with a gap are one, or two that a source says', 'Rooms 431 123 are free.', 'The rooms 431 and 123.', []],
    ['not when it says only one of them', 'Rooms 431 123 are free.', 'The room 123.', ['431 123']],
    ['a phone number as people of the country write it', 'Call 0431 123456.', 'Our number is +49 431 123456.', []],
    ['of a country with one digit', 'Call 0202 555 0123.', 'Our number is +1 202 555 0123.', []],
    ['and with three', 'Call 01 234 5678.', 'Our number is +353 1 234 5678.', []],
    ['with one wrong digit', 'Call 0431 123457.', 'Our number is +49 431 123456.', ['0431 123457']],
    ['with another country', 'Call +43 431 123456.', 'Our number is +49 431 123456.', ['+43 431 123456']],
    ['the currency before an amount is named with it', 'EUR 500 is paid.', 'We pay.', ['EUR 500']],
  ])('%s: %s', (_, sentence, source, said) => expect(missing(sentence, source)).toEqual(said))

  test('about: as far as the number is rounded, and never more than a tenth', () => {
    const about = (said: string, is: number): boolean => missing(`It costs about ${said}.`, { price: is }).length === 0
    expect([about('500', 550), about('500', 551), about('500', 450), about('500', 449)]).toEqual([true, false, true, false])
    expect([about('1,500', 1550), about('1,500', 1551), about('1,500', 1450), about('1,500', 1449)]).toEqual([true, false, true, false])
    expect([about('1.5', 1.55), about('1.5', 1.56), about('1.5', 1.45), about('1.5', 1.44)]).toEqual([true, false, true, false])
    // among many others the search starts at the right place
    const many = Array.from({ length: 300 }, (_, i) => ({ price: 10_037 + i * 1000 }))
    for (const at of [0, 1, 149, 298, 299]) expect(missing(`It costs about ${10_000 + at * 1000}.`, many)).toEqual([])
    expect([missing('It costs about 9,000.', many), missing('It costs about 311,000.', many)]).toEqual([['9,000'], ['311,000']])
  })
})

describe('names', () => {
  test.each<[string, string, string, string[]]>([
    ['one letter too many', 'We wrote to Webber.', 'Weber wrote.', ['Webber']],
    ['the right one, also where a source has both', 'We wrote to Weber.', 'Weber wrote, and Webber did not.', []],
    ['four letters are enough to see it', 'We wrote to Lund.', 'Lind wrote.', ['Lund']],
    ['three are not', 'We wrote to Ane.', 'Ave wrote.', []],
    ['at the beginning of a sentence any word has a capital letter', 'Webber wrote.', 'Weber wrote.', []],
    ['there the name behind it says what is meant', 'Petter Example wrote.', 'Peter Example wrote.', ['Petter']],
    ['but only when a source has both together', 'Petter Example wrote.', 'Peter wrote. Example did not.', []],
    ['in German the name before it does', 'Das ist der Vertrag von Ada Webber, und wir zahlen ihn.', 'Ada Weber schreibt.', ['Webber']],
    ['in German a word in the middle is no name for its capital letter alone', 'Wir haben den Beitrag bezahlt, der offen war.', 'Der Betrag ist offen.', []],
    ['the thing of a person belongs to no name', 'Der Vertrag von Herrn Webers Tochter endet, und wir zahlen ihn.', 'Herr Weber hat einen Vertrag.', []],
    ['a person of whom no source says anything', 'Der Vertrag von Herrn Lunds Tochter endet, und wir zahlen ihn.', 'Herr Weber hat einen Vertrag.', ['Lunds Tochter']],
    ['one right part of a name is not enough', 'Dr. Ada Lund wrote.', 'Ada Weber wrote.', ['Ada Lund']],
  ])('%s: %s', (_, sentence, source, said) => expect(missing(sentence, source)).toEqual(said))

  test.each<[string, string, boolean]>([
    ['weber', 'weber', false], ['weber', 'webber', true], ['webber', 'weber', true], ['weber', 'weder', true], ['brian', 'brain', true], ['weber', 'weebre', false], ['weber', 'wedor', false],
    ['weber', 'leber', false], ['weber', 'webers', false], ['webers', 'weber', false], ['weber', 'webel', false], ['weber', 'webbber', false], ['lind', 'lund', true], ['martha', 'marhta', true], ['martha', 'mrathx', false],
  ])('%s and %s differ in one letter: %p', (a, b, is) => expect(isOneOff(a, b)).toBe(is))

  test('a value has up to eight words', () => {
    const eight = 'Ada Example of Example Street 1 in Kiel'.replace(' in ', ' and ')
    const index = indexOf(`I am ${eight} North.`)
    expect([index.quoting(claim(eight)), index.quoting(claim(`${eight} North`))]).toEqual([[1], null])
  })
})

describe('the passages that a model names', () => {
  // each sentence is a passage: 1 to 6 of the first source, and 7 of the second one
  const index = indexOf('A parcel is lost. We pay it back. It takes 5 days. It takes 9 hours. The order is 4711. It cost EUR 500.00 at 14:30.', 'It is 7 weeks.')
  const beside = (sentence: string, ...cited: number[]) => index.beside(claim(sentence), cited)
  test('what stands in them, or two away in the same source, is enough', () => {
    expect(beside('It takes 5 days.', 3)).toEqual({ missing: [], more: [] })
    expect(beside('It takes 5 days.', 1)).toEqual({ missing: [], more: [3] })
    expect(beside('It takes 5 days.', 5)).toEqual({ missing: [], more: [3] })
    expect(beside('It takes 5 days.', 7, 1)).toEqual({ missing: [], more: [3] })
    expect(beside('It takes 9 hours.', 1)).toEqual({ missing: [{ text: '9 hours', passages: [4] }], more: [] })
    // the next passage, but of another source
    expect(beside('It takes 7 weeks.', 6)).toEqual({ missing: [{ text: '7 weeks', passages: [7] }], more: [] })
  })
  test('the number of an order, an exact amount and a day with its year mean one thing wherever they stand, and an hour does not', () => {
    expect(beside('Your order is 4711.', 1)).toEqual({ missing: [], more: [5] })
    expect(beside('You get EUR 500.00.', 1)).toEqual({ missing: [], more: [6] })
    expect(beside('You get EUR 500.', 1)).toEqual({ missing: [{ text: 'EUR 500', passages: [6] }], more: [] })
    expect(beside('It came at 14:30.', 1)).toEqual({ missing: [{ text: '14:30', passages: [6] }], more: [] })
  })
  test('what no source says is named without a passage, and a count of the writer is nothing', () => {
    expect(beside('It takes 6 days.', 1)).toEqual({ missing: [{ text: '6 days', passages: [] }], more: [] })
    expect(beside('There are two ways.', 1)).toEqual({ missing: [], more: [] })
  })
})

describe('the same in another unit', () => {
  const sameAs = (sentence: string, source: string): boolean => missing(`It is ${sentence} long.`, `It has ${source} in all.`).length === 0
  test.each<[string, string, string]>([
    ['1 day', '24 hours', '25 hours'], ['2 weeks', '14 days', '15 days'], ['2 years', '24 months', '25 months'], ['EUR 2', '200 cents', '201 cents'], ['2 hours', '120 minutes', '121 minutes'], ['2 kg', '2000 g', '2001 g'],
    ['2 km', '2000 m', '2001 m'], ['2 l', '2000 ml', '2001 ml'], ['2 cm', '20 mm', '21 mm'], ['2 m', '200 cm', '201 cm'], ['2 GB', '2000 MB', '2001 MB'], ['2 tons', '2000 kg', '2001 kg'],
  ])('%s is %s and not %s', (large, small, other) => {
    expect([sameAs(large, small), sameAs(small, large), sameAs(large, other), sameAs(other, large)]).toEqual([true, true, false, false])
  })
  test('a month has no number of days that holds for each', () => expect([sameAs('1 month', '30 days'), sameAs('1 year', '365 days')]).toEqual([false, false]))
})
