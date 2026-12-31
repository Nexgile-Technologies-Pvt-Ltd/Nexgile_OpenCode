import { describe, expect, test } from 'bun:test'
import { randomFrom } from '../../testing/index.ts'
import { factsIn, numberOfWord, readingsOf, sumOf } from '../facts.ts'

/** `kind:readings unit`, with the year of a day. */
const plain = (text: string): string[] => factsIn(text).map(({ kind, readings, unit, year }) => `${kind}:${readings.join('|')}${unit === null ? '' : ` ${unit}`}${year === undefined ? '' : ` ${year}`}`)

describe('what a program finds in a sentence', () => {
  test.each<[string, string[]]>([
    // amounts, as different countries write them
    ['EUR 1,500.00', ['number:1500 EUR']],
    ['1.500,00 €', ['number:1500 EUR']],
    ["CHF 1'500.50", ['number:1500.5 CHF']],
    ['1 500,50 EUR', ['number:1500.5 EUR']],
    ['$12.40', ['number:12.4 USD']],
    ['1.500 Euro', ['number:1500|1.5 EUR']],
    ['0,500 kg', ['number:0.5 kg']],
    ['3 million euros', ['number:3000000 EUR']],
    ['2,5 Mio. €', ['number:2500000 EUR']],
    ['3k USD', ['number:3000 USD']],
    ['₹1,00,000', ['number:100000 INR']],
    ['500EUR', ['number:500 EUR']],
    ['合計は5000円です', ['number:5000 JPY']],
    // the unit stands right at the digits
    ['129.00EUR', ['number:129 EUR']],
    ['1.299,00EUR', ['number:1299 EUR']],
    ['EUR129.00', ['number:129 EUR']],
    ['EUR129', ['number:129 EUR']],
    ['2.5kg', ['number:2.5 kg']],
    ['1.500kg', ['number:1500|1.5 kg']],
    ['1.5–2.5kg', ['number:1.5', 'number:2.5 kg']],
    ['1,5-fach', ['number:1.5']],
    ['€2.5bn', ['number:2500000000 EUR']],
    ['EUR 1.5m', ['number:1500000 EUR']],
    ['1.5m', ['number:1.5 m']],
    ['a EUR 5 m cable', ['number:5 m']],
    ['٣٠ days', ['number:30 day']],
    ['twenty-one days', ['number:21 day']],
    ['zweitausendfünfhundert Euro', ['number:2500 EUR']],
    ['between twenty and thirty days', ['number:20', 'number:30 day']],
    ['10.0.0.12', ['code:10.0.0.12']],
    ['v2.10', ['number:2.1']],
    ['acme.example/a', ['address:acme.example/a']],
    // counts and lengths of time
    ['within 30 days', ['number:30 day']],
    ['a 30-day limit', ['number:30 day']],
    ['14-tägige Frist', ['number:14 day']],
    ['the 2nd letter', ['number:2']],
    ['zwei Tage', ['number:2 day']],
    ['two working days', ['number:2 day']],
    ['2-3 days', ['number:2', 'number:3 day']],
    ['12.5 %', ['number:12.5 %']],
    ['80 Prozent', ['number:80 %']],
    // days
    ['2026-05-04', ['date:05-04 2026']],
    ['4 May 2026', ['date:05-04 2026']],
    ['May 4th, 2026', ['date:05-04 2026']],
    ['4. Mai 2026', ['date:05-04 2026']],
    ['04.05.2026', ['date:05-04 2026']],
    ['04.05.26', ['date:05-04 2026']],
    ['4.5.', ['date:05-04']],
    ['le 4 mai 2026', ['date:05-04 2026']],
    ['4 de mayo de 2026', ['date:05-04 2026']],
    ['05/04/2026', ['date:04-05|05-04 2026']],
    ['25/04/2026', ['date:04-25 2026']],
    ['2026年5月4日', ['date:05-04 2026']],
    ['in May 2026', ['date:05 2026']],
    ['13 to 24 July 2026', ['date:07-13 2026', 'date:07-24 2026']],
    ['vom 13. bis zum 24. Juli', ['date:07-13', 'date:07-24']],
    ['13.–24.07.2026', ['date:07-13 2026', 'date:07-24 2026']],
    ['July 13–24, 2026', ['date:07-13 2026', 'date:07-24 2026']],
    ['2026-05-04T09:30:00Z', ['date:05-04 2026', 'time:09:30:00']],
    // times
    ['at 14:30', ['time:14:30']],
    ['at 2:30 pm', ['time:14:30']],
    ['um 14.30 Uhr', ['time:14:30']],
    ['at 12 am', ['time:00:00']],
    ['at 5 pm', ['time:17:00']],
    // numbers of orders and accounts
    ['+49 (431) 12 34-56', ['code:49431123456']],
    ['0431 / 123456', ['code:0431123456']],
    ['Days: 45', ['number:45 day']],
    ['min: 5', ['number:5']],
    ['2 working days', ['number:2 day']],
    ['drei Werktagen', ['number:3 day']],
    ['It is 22.06.', ['date:06-22']],
    ['It is EUR 22.06.', ['number:22.06 EUR']],
    ['INV-2026-001', ['code:INV2026001']],
    ['order A4711', ['code:A4711']],
    ['file 2026/118', ['code:2026118']],
    ['DE89 3704 0044 0532 0130 00', ['code:DE89370400440532013000']],
    // addresses
    ['write to help@shop.test.', ['address:help@shop.test']],
    ['see https://shop.test/refund/.', ['address:shop.test/refund']],
    // names that something says to be names
    ['Dear Ms Weber', ['name:weber']],
    ['Herr Dr. von Müller-Lind', ['name:mueller|lind']],
    ['Muster Handels GmbH pays', ['name:muster|handels']],
    // nothing of it
    ['The refund is paid.', []],
    ['You may pay later.', []],
    ['[email 1 kfzqt] and [source 1]', []],
    ['Due on [date 1 kfzqt 21 April 2026], not on [date 2.1 kfzqt 2026-04-28] or [date 0 kfzqt 5 May 2026]', []],
    // no day: the digits count
    ['99.99.2026', ['number:99.99']],
  ])('%s', (text, facts) => expect(plain(text)).toEqual(facts))

  test('it stands where it says', () => {
    const text = 'We pay EUR 1,500.00 on 4 May 2026 to Ms Weber (INV-7), help@shop.test.'
    for (const { start, end, text: said } of factsIn(text)) expect(text.slice(start, end)).toBe(said)
  })

  test.each<[string, string[]]>([['1500', ['1500']], ['0042', ['42']], ['1,500', ['1500', '1.5']], ['5.000', ['5000']], ['1,00,000', ['100000']], ['12,34,567.50', ['1234567.5']], ['1.234.567', ['1234567']], ['1,234.5', ['1234.5']], ['1.234,50', ['1234.5']], ['12.50', ['12.5']], ['0.500', ['0.5']], ['0', ['0']]])('digits %s', (digits, readings) => expect(readingsOf(digits)).toEqual(readings))

  test('an amount means the same however one writes it', () => {
    for (let seed = 0; seed < 2_000; seed++) {
      const random = randomFrom(seed)
      const cents = 1 + random.below(random.pick([1_000, 100_000, 500_000_000]))
      const value = cents / 100
      const whole = Math.floor(value)
      const part = String(cents % 100).padStart(2, '0')
      const grouped = (sign: string): string => String(whole).replace(/\B(?=(\d{3})+(?!\d))/gu, sign)
      for (const text of [`EUR ${whole}.${part}`, `${grouped('.')},${part} €`, `€${grouped(',')}.${part}`, `${grouped('\u00a0')},${part} EUR`, `EUR ${grouped("'")}.${part}`]) {
        const [fact, ...more] = factsIn(`We pay ${text} today.`)
        expect({ text, readings: fact?.readings, unit: fact?.unit, more }).toEqual({ text, readings: [String(value)], unit: 'EUR', more: [] })
      }
    }
  })

  test('a day means the same however one writes it', () => {
    const months = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
    const german = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember']
    for (let month = 1; month <= 12; month++)
      for (const day of [1, 9, 13, 28]) {
        const [mm, dd] = [String(month).padStart(2, '0'), String(day).padStart(2, '0')]
        for (const text of [`2026-${mm}-${dd}`, `${dd}.${mm}.2026`, `${day}. ${german[month - 1]!} 2026`, `${day} ${months[month - 1]!} 2026`, `${months[month - 1]!} ${day}, 2026`, `${months[month - 1]!.slice(0, 3)} ${day}, 2026`])
          expect({ text, facts: plain(`Paid on ${text}.`) }).toEqual({ text, facts: [`date:${mm}-${dd} 2026`] })
      }
  })

  test.each(['9', '1,', 'A-1-', 'a1', 'Ab ', 'a@', 'A.b-', '4 May ', 'www.', '[a 1] ', 'Mr ', 'ü', '1 000 ', '- ', '\n', '1.', '1.5kg', 'EUR1', '٣', 'einund', 'hundert', 'two ', 'one hundred and ', 'a.de', 'v1.'].map((one) => one.repeat(Math.ceil(60_000 / one.length))))('a long text takes no time: %#', (text) => {
    const before = performance.now()
    factsIn(text)
    expect(performance.now() - before).toBeLessThan(1_500)
  })
})

describe('numbers in words', () => {
  const ones = 'ein zwei drei vier fünf sechs sieben acht neun zehn elf zwölf dreizehn vierzehn fünfzehn sechzehn siebzehn achtzehn neunzehn'.split(' ')
  const tens = 'zwanzig dreißig vierzig fünfzig sechzig siebzig achtzig neunzig'.split(' ')
  const german = (value: number): string =>
    value >= 1000 ? `${german(Math.floor(value / 1000))}tausend${value % 1000 === 0 ? '' : german(value % 1000)}` : value >= 100 ? `${german(Math.floor(value / 100))}hundert${value % 100 === 0 ? '' : german(value % 100)}` : value < 20 ? ones[value - 1]! : `${value % 10 === 0 ? '' : `${ones[(value % 10) - 1]}und`}${tens[Math.floor(value / 10) - 2]}`
  const [units, decades] = ['one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'.split(' '), 'twenty thirty forty fifty sixty seventy eighty ninety'.split(' ')]
  const english = (value: number): string =>
    value >= 1000 ? `${english(Math.floor(value / 1000))} thousand${value % 1000 === 0 ? '' : `${value % 1000 < 100 ? ' and' : ''} ${english(value % 1000)}`}` : value >= 100 ? `${units[Math.floor(value / 100) - 1]} hundred${value % 100 === 0 ? '' : ` and ${english(value % 100)}`}` : value < 20 ? units[value - 1]! : `${decades[Math.floor(value / 10) - 2]}${value % 10 === 0 ? '' : `-${units[(value % 10) - 1]}`}`
  test('from 2 to 999,999, in German and in English', () => {
    for (let value = 2; value < 1_000_000; value += value < 1_300 ? 1 : 1_237)
      for (const [words, unit] of [[german(value), 'Euro'], [english(value), 'euros']] as const) expect([words, plain(`${words} ${unit}`)]).toEqual([words, [`number:${value} EUR`]])
  })
  test.each(['Hunderte', 'jahrhundertelang', 'hundertprozentig', 'Tausende', 'Wunderdrei', 'einundzwanzigste', 'undzwanzig'])('%s is none', (word) => expect(numberOfWord(word)).toBeNull())
  test.each<[string, number | null]>([['twenty five', 25], ['two hundred thousand', 200_000], ['a hundred and five', 105], ['twelve hundred', 1200], ['quatre cent', 400], ['treinta y dos', 32], ['one million two thousand', 1_002_000], ['two three', null], ['twenty and thirty', null], ['two and five', null], ['two thousand three thousand', null], ['thousand million', null], ['five one hundred', null]])('%s', (words, value) => expect(sumOf(words.split(' '))).toBe(value))
})

describe('the lists of words', () => {
  const daysOf = (word: string): string | undefined => factsIn(`${word} days`, { hasNames: false }).find(({ kind }) => kind === 'number')?.readings[0]
  test.each<[string, number]>([
    ['thirty dreißig dreissig trente treinta trenta dertig', 30], ['forty vierzig quarante cuarenta quaranta veertig', 40], ['fifty fünfzig cinquante cincuenta cinquanta vijftig', 50], ['sixty sechzig soixante sesenta sessanta zestig', 60],
    ['seventy siebzig setenta settanta zeventig', 70], ['eighty achtzig ochenta ottanta tachtig', 80], ['ninety neunzig noventa novanta negentig', 90], ['hundred hundert einhundert cien cento honderd', 100],
  ])('%s', (words, value) => {
    for (const word of words.split(' ')) expect([word, daysOf(word)]).toEqual([word, String(value)])
  })
  test('and a word that means something else as well is no number', () => {
    for (const word of ['sei', 'once', 'cent', 'mil', 'due']) expect([word, daysOf(word)]).toEqual([word, undefined])
  })
  test.each<[string, string]>([['4 Jänner', '01-04'], ['4 Mär', '03-04'], ['4 Mrz', '03-04'], ['4. Mai', '05-04'], ['4 Sept', '09-04'], ['4. Okt', '10-04'], ['4. Dez', '12-04']])('%s', (text, day) => {
    expect(factsIn(`Am ${text} 2026`, { hasNames: false }).map(({ kind, readings, year }) => [kind, readings, year])).toEqual([['date', [day], '2026']])
  })
})

describe('days and hours, however they are written', () => {
  const all = (text: string): string[] => factsIn(text, { hasNames: false }).map(({ kind, readings, year }) => `${kind}:${readings.join('|')}${year ? ` ${year}` : ''}`)
  test.each<[string, string[]]>([
    ['2026-5-4', ['date:05-04 2026']], ['2026-05-04', ['date:05-04 2026']], ['3 to 5 July 2026', ['date:07-03 2026', 'date:07-05 2026']], ['July 3 to 5, 2026', ['date:07-03 2026', 'date:07-05 2026']],
    // the zone of a moment is no hour of its own
    ['2026-05-04T14:30:00.123+02:00', ['date:05-04 2026', 'time:14:30:00']], ['2026-05-04 14:30Z', ['date:05-04 2026', 'time:14:30']], ['2026年5月4日', ['date:05-04 2026']],
    ['+1 202 555 0123', ['code:12025550123']], ['+49 (0431) 12-34', ['code:4904311234']], ['0431 123456', ['code:0431123456']], ['08 12 34 56', ['code:08123456']],
  ])('%s', (text, facts) => expect(all(text)).toEqual(facts))
  test.each<[string, string[]]>([
    ['23:59', ['time:23:59']], ['24:00', ['number:24', 'number:0']], ['14:60', ['number:14', 'number:60']], ['12 am', ['time:00:00']], ['12 pm', ['time:12:00']],
    ['31.12.2026', ['date:12-31 2026']], ['12/31/2026', ['date:12-31 2026']], ['32.12.2026', ['number:32.12']],
    // from 7 digits on it is a phone number, and up to 15
    ['0431 123', ['code:0431123']], ['+49 431 1234567890', ['code:494311234567890']],
    ['DE89 3704 0044 0532 0130 00', ['code:DE89370400440532013000']], ['AB12 3456 7890', ['code:AB1234567890']],
    ['12ab', ['code:12AB']], ['12abc', ['number:12']], ['12kg', ['number:12']],
  ])('at the border: %s', (text, facts) => expect(all(text)).toEqual(facts))
  test('what a number counts stands beside it, or behind one more word', () => {
    expect(['3 full days', '3 days', 'days: 3', '3 of them', '3 big blue days'].map((text) => factsIn(text, { hasNames: false })[0]!.unit)).toEqual(['day', 'day', 'day', null, null])
  })
})
