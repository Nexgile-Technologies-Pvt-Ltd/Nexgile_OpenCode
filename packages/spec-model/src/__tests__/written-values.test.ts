import { describe, expect, test } from 'bun:test'
import { valuePattern } from '../value-search.ts'
import { numberInWords, writtenAs } from '../written-as.ts'
import { valueKey, valuesIn, type ValueLanguage, type WrittenValue } from '../written-values.ts'

const first = (text: string): WrittenValue => valuesIn(text)[0]!
/** Every text that writes `value`, however it does. */
const WAYS: Record<string, readonly string[]> = {
  '5,000 euros': [
    // English
    '5,000 euros', '5000 euros', 'EUR 5,000', 'EUR 5000', 'EUR5,000', '€5,000', '€ 5,000.00', '5,000 EUR', '5k euros', 'EUR 5k', '€5k', '5 thousand euros', 'five thousand euros', 'Five thousand euros', 'five-thousand-euro limit', '5,000-euro limit', '5_000 EUR',
    // German
    '5.000 Euro', '5.000,00 €', '5 000 Euro', "5'000 Euro", '5’000 €', '5 Tsd. Euro', '5 tausend Euro', 'fünftausend Euro', 'Fünftausend Euro', '5.000,- Euro',
    // French
    '5 000 euros', '5\u00a0000 €', '5\u202f000,00 euros', 'cinq mille euros', '5 mille euros',
    // Japanese and Chinese
    '５，０００ユーロ', '五千ユーロ', '5千欧元',
  ],
  '14 days': ['14 days', '14-day', 'fourteen days', 'two weeks', '2 weeks', 'two-week', '336 hours', '14 calendar days', '14 Tage', 'nach 14 Tagen', 'vierzehn Tage', 'zwei Wochen', '2 Wochen', '14-tägig', '14-tägige', 'zweiwöchig', 'zweiwöchigen', '14 jours', 'quatorze jours', 'deux semaines', '2 semaines', '14日間', '2週間'],
  '10 December 2026': ['10 December 2026', '10 Dec 2026', 'December 10, 2026', 'Dec 10, 2026', '10th of December 2026', '10th December 2026', '2026-12-10', '10.12.2026', '10. Dezember 2026', '10. Dez. 2026', '10 décembre 2026', '2026年12月10日'],
  '18:00': ['18:00', '6 pm', '6 p.m.', '6:00 PM', '18 Uhr', '18:00 Uhr', '18 h 00', '18h00', '18:00:00'],
  '7.5%': ['7.5%', '7.5 %', '7.5 percent', '7,5 %', '7,5 Prozent', '7,5 pour cent', '7.5 per cent', '7.50 %'],
  '2 MB': ['2 MB', '2MB', '2048 KB', 'two MB'],
  '1.5 million dollars': ['1.5 million dollars', '$1.5 million', '$1.5M'.replace('M', ' million'), 'USD 1,500,000', '1,5 Mio. USD', '1.500.000 $', '1,5 million de dollars'.replace(' de', '')],
}

describe('a value in every way of writing it', () => {
  test('are more than eighty, in three languages', () => expect(Object.values(WAYS).flat().length).toBeGreaterThanOrEqual(80))
  for (const [value, ways] of Object.entries(WAYS)) {
    test.each(ways.map((w) => [w]))(`${value}: %s`, (way) => {
      const text = `It says ${way} here.`
      expect(valuesIn(text).map(valueKey)).toContain(valueKey(first(value)))
      // the database finds the text before it is read
      expect(text).toMatch(new RegExp(valuePattern(first(value)), 'iu'))
    })
  }

  test('each stands where it is written', () => {
    const text = 'Above EUR 5.000 or five thousand dollars within 14 days, until 10 December at 6 p.m.'
    expect(valuesIn(text).map((v) => text.slice(v.from, v.to))).toEqual(['EUR 5.000', 'five thousand dollars', '14 days', '10 December', '6 p.m.'])
    expect(valuesIn(text).map((v) => text.slice(v.number.from, v.number.to))).toEqual(['5.000', 'five thousand', '14', '10 December', '6 p.m.'])
  })
  test('a list or a range has its unit once', () => {
    const said = (text: string) => valuesIn(text).map(valueKey)
    expect(said('at 14, 28 or 60 days')).toEqual(said('at 14 days, 28 days or 60 days'))
    expect(said('nach 14 bis 28 Tagen')).toEqual(said('14 days to 28 days'))
    expect(said('EUR 5,000 to 10,000')).toEqual(said('EUR 5,000 to EUR 10,000'))
    expect(said('between 5,000 and 10,000 euros')).toEqual(said('EUR 5,000 and EUR 10,000'))
    expect(said('5 à 10 jours')).toEqual(said('5 days or 10 days'))
    // these are two things
    expect(said('5 people and 10 euros')).toEqual(['5 ', '10 EUR'])
  })
  test('what is counted is known by its words', () => {
    expect(first('5 wrong attempts').counted).toEqual(['wrong', 'attempt'])
    expect(first('nach 5 Versuchen').counted).toEqual(first('5 Versuche').counted)
    expect(first('at most 5 per day').counted).toEqual([])
  })
})

describe('what is another thing, or none', () => {
  test.each([
    // the same number of something else
    ['5,000 rows', '5000 '], ['5,000 dollars', '5000 USD'], ['5,000 metres', '5000000 mm'], ['14 months', '14 months'], ['14 working days', '14 workdays'], ['14 people', '14 '],
    ['5.000 kg', '5000000 g'], ['14 hours', '50400 s'], ['5,000 ms', '5 s'], ['minus 5', '5 '], ['SEK 5,000', '5000 SEK'], ['30 sek', '30 s'], ['0.125', '0.125 '], ['1.500', '1500 '],
  ])('%s is %s', (text, key) => expect(valuesIn(text).map(valueKey)).toEqual([key]))
  test.each([
    'REQ-APR-5000 says it.', 'INV-31 is open.', 'APR-T-12 fails.', 'See 002.1 and 3.1.4.', 'Version v5 and release 12.', 'ISO 27001 holds.', 'https://shop.example/a/5000?n=14', 'mail to a5000@shop.example',
    'Phase 2 and step 3.', 'since 2026', 'PRMDUE14 runs.', 'a 3D view', '#5000', '24/7', '550e8400-e29b-41d4-a716-446655440000', 'a user has one of them'.replace('one of', 'some of'), 'half a million', '+49 30 1234567', '', 'nothing here', 'Seite 14', 'chapitre 3',
    // the number of an open point, a question or a criterion, also in a row of them
    'closes it (open point 3).', '(REQ-ADD-001.2; open points 1, 2 and 3)', 'Steps are open: see step 1, 2, 3.', 'offener Punkt 3', 'offene Punkte 2 und 3', 'question ouverte 4', 'see decision 5.', 'criterion 4 or 5',
  ])('no value: %s', (text) => expect(valuesIn(text)).toEqual([]))
  test.each([
    ['At this point 3 members wait.', ['3']], ['In phase 2, 5 testers look.', ['5']], ['points: 3', ['3']], ['open points 1, 2 and 14 days', ['14 days']],
  ])('a number that counts something stays one: %s', (text, written) => expect(valuesIn(text).map((v) => v.written)).toEqual(written))
  test('a very long text, and one of signs only, end', () => {
    const started = performance.now()
    expect(valuesIn('5,'.repeat(20_000)).length).toBeGreaterThan(0)
    valuesIn(' .,-'.repeat(20_000))
    valuesIn('fünf'.repeat(5_000))
    expect(performance.now() - started).toBeLessThan(3_000)
  })
})

describe('the new value in the way of the old one', () => {
  const says = (was: string, now: string, place: string, language: ValueLanguage = 'en') => {
    const v = first(place)
    const made = writtenAs(v, first(now), first(was), language)
    return made && `${place.slice(0, v.from)}${made.text}${place.slice(v.to)}${made.grammar ? ' (?)' : ''}`
  }
  test.each([
    ['5,000 euros', '10,000 euros', [['5,000 euros', '10,000 euros'], ['5.000 Euro', '10.000 Euro'], ['EUR 5k', 'EUR 10k'], ['€5,000.00', '€10,000.00'], ['Five thousand euros', 'Ten thousand euros'], ['fünftausend Euro', 'zehntausend Euro'], ['cinq mille euros', 'dix mille euros'], ['5 000 €', '10 000 €'], ['limit = 5_000', 'limit = 10_000'], ['5000', '10000'], ["5'000 €", "10'000 €"], ['a five-thousand-euro limit', 'a ten-thousand-euro limit'], ['5 Tsd. Euro', '10 Tsd. Euro']]],
    ['500 euros', '1,500 euros', [['EUR 500,00', 'EUR 1.500,00'], ['EUR 500.00', 'EUR 1,500.00'], ['500 €', '1,500 €']]],
    ['14 days', '21 days', [['two weeks', 'three weeks'], ['14-day period', '21-day period'], ['zweiwöchig', 'dreiwöchig'], ['nach 14 Tagen', 'nach 21 Tagen'], ['336 hours', '504 hours'], ['deux semaines', 'trois semaines']]],
    ['14 days', '10 days', [['two weeks', 'ten days'], ['zwei Wochen', 'zehn Tage (?)'], ['deux semaines', 'dix jours'], ['zweiwöchig', null]]],
    ['5 days', '1 day', [['5 days', '1 day'], ['five days', 'one day'], ['5 Tage', '1 Tag (?)'], ['5 jours', '1 jour']]],
    ['1 day', '3 days', [['one day', 'three days'], ['einem Tag', 'drei Tage (?)'], ['un jour', 'trois jours (?)']]],
    ['5,000 euros', '8,000 dollars', [['EUR 5,000', 'USD 8,000'], ['five thousand euros', 'eight thousand dollars'], ['5000', null]]],
    ['10 December 2026', '1 February 2027', [['2026-12-10', '2027-02-01'], ['10.12.2026', '1.2.2027'], ['December 10, 2026', 'February 1, 2027'], ['10. Dezember', '1. Februar'], ['10th of December 2026', '1st of February 2027'], ['2026年12月10日', '2027年2月1日']]],
    ['18:00', '19:30', [['6 pm', '7:30 pm'], ['18 Uhr', '19 Uhr 30'], ['6:00 p.m.', '7:30 p.m.'], ['18h00', '19h30']]],
    ['3 attempts', '5 attempts', [['three failed attempts', 'five failed attempts'], ['3 Versuche', '5 Versuche']]],
    ['one approval', 'two approvals', [['one approval is enough', 'two approval is enough (?)']]],
    ['5 lakh rupees', '10 lakh rupees', [['5,00,000 INR', '10,00,000 INR'], ['INR 500000', 'INR 1000000']]],
  ] as Array<[string, string, Array<[string, string | null]>]>)('%s becomes %s', (was, now, places) => {
    for (const [place, expected] of places) expect([place, says(was, now, place)]).toEqual([place, expected])
  })
  test('a small number takes its signs from the language of the text', () => {
    expect(says('5%', '7.5%', '5 %', 'de')).toBe('7,5 %')
    expect(says('5%', '7.5%', '5 Prozent')).toBe('7,5 Prozent')
    expect(says('500 euros', '1,500 euros', '500 €', 'de')).toBe('1.500 €')
  })
  test('numbers in words', () => {
    expect([21, 71, 80, 91, 200, 1000, 80_000].map((n) => numberInWords(n, 'fr'))).toEqual(['vingt et un', 'soixante et onze', 'quatre-vingts', 'quatre-vingt-onze', 'deux cents', 'mille', 'quatre-vingt mille'])
    expect([21, 101, 1_250].map((n) => numberInWords(n, 'en'))).toEqual(['twenty-one', 'one hundred and one', 'one thousand two hundred and fifty'])
    expect([21, 101, 12_500].map((n) => numberInWords(n, 'de'))).toEqual(['einundzwanzig', 'einhunderteins', 'zwölftausendfünfhundert'])
    expect(numberInWords(1.5, 'en')).toBeNull()
  })
  // what one of them writes the other one reads
  test.each(['en', 'de', 'fr'] as const)('every number from 13 on in %s is read again', (language) => {
    const unit = { en: 'days', de: 'Tage', fr: 'jours' }[language]
    const wrong = [...Array.from({ length: 287 }, (_, i) => i + 13), 999, 1000, 1001, 2100, 9_999, 10_000, 12_500, 80_000, 99_999, 100_000, 250_000].filter((n) => valueKey(first(`${numberInWords(n, language)} ${unit}`) ?? { amount: 0, unit: '' }) !== `${n * 86_400} s`)
    expect(wrong).toEqual([])
  })
})
