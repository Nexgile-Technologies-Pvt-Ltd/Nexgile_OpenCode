import { describe, expect, test } from 'bun:test'
import { randomFrom } from '../../testing/index.ts'
import { claimsOf, factsIn, heldByProgram, isEnough, markOf, passagesOf, percentOf, ReadIndex, type ReadSource } from '../index.ts'

const RULES: ReadSource = {
  title: 'Refund rules',
  parts: [
    { place: 'page 3', text: 'A lost delivery is paid back in full. Up to EUR 500.00, nobody is asked. Above that, the head of the team decides.' },
    { place: 'page 4, Returns within 30 days', text: 'The customer sends the goods back. A lamp has to be in its box.' },
    { place: 'page 5', text: '| Kind | Days |\n| --- | --- |\n| Lamp | 14 |\n| Sofa | 45 |' },
  ],
}
const ORDER: ReadSource = {
  title: 'the input',
  isData: true,
  parts: [{ place: '', text: JSON.stringify({ number: 'INV-00118', customer: 'Petra Weber', city: 'Lübeck', total: { amount: '512.40', currency: 'EUR' }, fee: 0.05, sent: '2026-05-04T09:30:00Z', lines: [{ id: 1, what: 'Lamp', price: '12.40' }, { id: 2, what: 'Sofa', price: '500.00' }], letter: 'My parcel never came.\nI want my money back!' }) }],
}
const index = new ReadIndex([RULES, ORDER])
const missingIn = (sentence: string, some = index): string[] => claimsOf(sentence).flatMap((claim) => some.missing(claim))

describe('what was read, in passages', () => {
  test('sentences of a text, rows of a table with their columns', () => {
    expect(passagesOf(RULES.parts).map(({ part, place, text }) => [part, place, text])).toEqual([
      [0, 'page 3', 'A lost delivery is paid back in full.'], [0, 'page 3', 'Up to EUR 500.00, nobody is asked.'], [0, 'page 3', 'Above that, the head of the team decides.'],
      [1, 'page 4, Returns within 30 days', 'The customer sends the goods back.'], [1, 'page 4, Returns within 30 days', 'A lamp has to be in its box.'],
      [2, 'page 5', 'Kind: Lamp; Days: 14'], [2, 'page 5', 'Kind: Sofa; Days: 45'],
    ])
  })

  test('data by its entries, with the way to each and the names of the fields', () => {
    expect(passagesOf(ORDER.parts, true).map(({ place, text }) => [place, text])).toEqual([
      ['', 'number: INV-00118, customer: Petra Weber, city: Lübeck, total: 512.40 EUR, fee: 0.05, sent: 2026-05-04T09:30:00Z'],
      ['lines', 'lines: 2 entries'], ['lines 1', 'id: 1, what: Lamp, price: 12.40'], ['lines 2', 'id: 2, what: Sofa, price: 500.00'],
      ['letter', 'My parcel never came.'], ['letter', 'I want my money back!'],
    ])
  })

  test('data that is no JSON is a text, and struck words are not there', () => {
    expect(passagesOf([{ place: 'x', text: '{ not json. At all' }], true).map(({ text }) => text)).toEqual(['{ not json.', 'At all'])
    expect(passagesOf([{ place: '', text: 'We pay [struck out: 500] 400 euros.' }]).map(({ text }) => text).join(' ')).not.toContain('500')
  })

  test('a list of plain values, a long entry, a very deep value', () => {
    expect(passagesOf([{ place: 'tool', text: '["a","b",3]' }], true).map(({ text }) => text)).toEqual(['3 entries', 'a, b, 3'])
    const many = Object.fromEntries(Array.from({ length: 80 }, (_, at) => [`field_${at}`, `value ${at}`]))
    const entries = passagesOf([{ place: '', text: JSON.stringify(many) }], true)
    expect(entries.length).toBeGreaterThan(2)
    expect(entries.map(({ text }) => text).join(', ').split(', ')).toHaveLength(80)
    const deep = `${'['.repeat(5_000)}1${']'.repeat(5_000)}`
    expect(passagesOf([{ place: '', text: deep }], true).length).toBeLessThan(20)
  })

  test('the mark of a passage says whether its words are still the same', () => {
    expect(markOf('We pay  it\nback. ')).toBe(markOf('We pay it back.'))
    expect(markOf('We pay it back.')).not.toBe(markOf('We pay it black.'))
    expect(new Set(Array.from({ length: 20_000 }, (_, at) => markOf(`Entry ${at}`))).size).toBe(20_000)
  })
})

describe('what no source says, a program finds', () => {
  test.each([
    'A lost delivery is paid back in full.',
    'You get 512.40 euros back.',
    'Sie erhalten 512,40 € zurück.',
    'Vous recevez 512,40 EUR.',
    'We sent it on 4 May 2026.',
    'We sent it on 4 May.',
    'Wir haben es am 4.5.2026 um 9:30 Uhr verschickt.',
    'It is about invoice INV-118, no. 118 or INV-00118.'.replace('INV-118, no. ', ''),
    'Up to 500 euros nobody is asked.',
    'You can return it within 30 days, that is 720 hours.',
    'A sofa has 45 days.',
    'The fee is 5 %.',
    'Your order has 2 lines.',
    'You have two ways to go on.',
    'About EUR 510 are paid.',
    'Dear Ms Weber,',
    'Petra Weber lives in Luebeck.',
    'Frau Webers Lampe kommt.',
    'It happened in 2026.',
    'First: 12.40 EUR for the lamp.',
  ])('right: %s', (sentence) => expect(missingIn(sentence)).toEqual([]))

  test.each<[string, string[]]>([
    ['You get 512.50 euros back.', ['512.50 euros']],
    ['You get 512.40 dollars back.', ['512.40 dollars']],
    ['We sent it on 5 May 2026.', ['5 May 2026']],
    ['We sent it on 4 May 2025.', ['4 May 2025']],
    ['We sent it at 9:45.', ['9:45']],
    ['Up to 5,000 euros nobody is asked.', ['5,000 euros']],
    ['The money is there within two days.', ['two days']],
    ['The money is there within 2 days.', ['2 days']],
    ['You have 31 days.', ['31 days']],
    ['A sofa has 45 weeks.', ['45 weeks']],
    ['The fee is 6 %.', ['6 %']],
    ['It is about invoice INV-00181.', ['INV-00181']],
    ['About EUR 610 are paid.', ['EUR 610']],
    ['Dear Ms Webber,', ['Webber']],
    ['Petra Webber gets it.', ['Webber']],
    ['Write to help@shop.test.', ['help@shop.test']],
    ['Call +49 431 123456.', ['+49 431 123456']],
    ['It happened in 2025.', ['2025']],
  ])('wrong: %s', (sentence, missing) => expect(missingIn(sentence)).toEqual(missing))

  test('behind "about" a number may be rounded, and it may be no other one', () => {
    const some = new ReadIndex([{ title: 'a', parts: [{ place: '', text: 'It is EUR 120.00 for 28 days, 1,480 pieces at 1.46 kg and 870 boxes.' }] }])
    for (const right of ['It takes about 30 days.', 'It takes about 28 days.', 'Das sind rund 1.500 Stück.', 'That is almost 900 boxes.', 'That is about 1.5 kg each.']) expect([right, missingIn(right, some)]).toEqual([right, []])
    for (const [wrong, what] of [
      // "about" is no roundness here: these are the cents of an invoice
      ['It is about EUR 121.00.', 'EUR 121.00'], ['It is about EUR 124.00.', 'EUR 124.00'], ['It is about 120.50 euros.', '120.50 euros'],
      ['It is about EUR 121.', 'EUR 121'], ['It is about EUR 130.', 'EUR 130'], ['It takes about 29 days.', '29 days'], ['It takes about 20 days.', '20 days'], ['That is almost 1,490 pieces.', '1,490 pieces'], ['That is about 1.4 kg each.', '1.4 kg'], ['That is almost 800 boxes.', '800'],
    ] as const) expect([wrong, missingIn(wrong, some)]).toEqual([wrong, [what]])
  })

  test('a German noun is no wrong name, a name beside a known one is', () => {
    const some = new ReadIndex([{ title: 'Brief', parts: [{ place: '', text: 'Der Beitrag von Petra Weber ist bezahlt.' }] }])
    expect(missingIn('Der Betrag ist bei uns, und die Webers wissen es.', some)).toEqual([])
    expect(missingIn('Wir haben es Petra Webber geschrieben.', some)).toEqual(['Webber'])
  })

  test('the title of a source says something, too', () => {
    const some = new ReadIndex([{ title: 'Notice of 12 January 2026', parts: [{ place: 'Returns within 30 days', text: 'Send it back. You get a new one.' }] }])
    expect(missingIn('The notice of 12 January 2026 gives you 30 days.', some)).toEqual([])
    expect(some.beside(claimsOf('The notice is from 12 January 2026.')[0]!, [2])).toEqual({ missing: [], more: [] })
  })

  test('what an agent has calculated itself stands in no source: a rule or a program calculates it', () => {
    const some = new ReadIndex([{ title: 'a', isData: true, parts: [{ place: '', text: '{"happened":"2026-02-08","reported":"2026-02-10","price":"12.00 EUR","pieces":3}' }] }])
    expect(missingIn('It was reported two days later.', some)).toEqual(['two days'])
    expect(missingIn('That makes 36.00 EUR.', some)).toEqual(['36.00 EUR'])
  })

  test('a phone number with and without its country', () => {
    const [away, home] = ['Call +49 (431) 12 34-56.', 'Call 0431 / 123456.'].map((text) => new ReadIndex([{ title: 'a', parts: [{ place: '', text }] }])) as [ReadIndex, ReadIndex]
    for (const some of [away, home]) for (const right of ['Ring 0431 123456.', 'Ring +49 431 123456.', 'Ring 0049 431 123456.']) expect(missingIn(right, some)).toEqual([])
    for (const some of [away, home]) for (const wrong of ['Ring 0431 123457.', 'Ring +49 131 123456.', 'Ring 0131 123456.']) expect(missingIn(wrong, some)).toHaveLength(1)
  })

  test('a day or a number that can be two is one only, where the same text shows how it is written (#2215)', () => {
    const of = (text: string, more = {}) => new ReadIndex([{ title: 'Letter', parts: text.split('|').map((text) => ({ place: '', text })), ...more }])
    const april = 'We deliver it on 3 April 2027.'
    const march = 'We deliver it on 4 March 2027.'
    // nothing says it: both are there
    for (const sentence of [april, march]) expect(missingIn(sentence, of('Please deliver it on 03/04/2027.'))).toEqual([])
    for (const text of ['I ordered it on 28/03/2027. Please deliver it on 03/04/2027.', 'I ordered it on 28/03/2027.|Please deliver it on 03/04/2027.', 'Please deliver it on Saturday, 03/04/2027.']) {
      expect({ text, april: missingIn(april, of(text)), march: missingIn(march, of(text)) }).toEqual({ text, april: [], march: ['4 March 2027'] })
    }
    expect(missingIn(march, of('I ordered it on 03/28/2027. Please deliver it on 03/04/2027.'))).toEqual([])
    expect(missingIn(april, of('I ordered it on 03/28/2027. Please deliver it on 03/04/2027.'))).toEqual(['3 April 2027'])
    const french = of('Merci de livrer la commande R-1 le 03/04/2027 à notre entrepôt.')
    expect([missingIn(april, french), missingIn(march, french)]).toEqual([[], ['4 March 2027']])
    // whoever writes it as it stands there says what the letter says
    expect(missingIn('We deliver it on 03/04/2027.', of('I ordered it on 03/28/2027. Please deliver it on 03/04/2027.'))).toEqual([])
    // a letter that writes it in both ways says nothing, and neither do the rows of a system, which can have a writer each
    expect(missingIn(march, of('From 28/03/2027 or 03/29/2027, and deliver it on 03/04/2027.'))).toEqual([])
    expect(missingIn(march, of('{"a":"28/03/2027","b":"03/04/2027"}', { isData: true }))).toEqual([])

    expect(missingIn('It weighs 1234 kg.', of('The load weighs 1.234 kg and costs 12,50 EUR.'))).toEqual([])
    expect(missingIn('It weighs 1234 kg.', of('The load weighs 1.234 kg and costs 12.50 EUR.'))).toEqual(['1234 kg'])
    expect(missingIn('It weighs 1.234 kg.', of('The load weighs 1.234 kg and costs 12,50 EUR.'))).toEqual([])
  })

  test('nothing was read: every number is missing', () => expect(missingIn('You get 5 euros on 4 May.', new ReadIndex([]))).toEqual(['5 euros', '4 May']))

  test('the passages that say it have to be those that were named, or stand beside them', () => {
    const [claim] = claimsOf('Up to EUR 500.00 nobody is asked.')
    expect(index.beside(claim!, [2])).toEqual({ missing: [], more: [] })
    expect(index.beside(claim!, [1])).toEqual({ missing: [], more: [2] })
    expect(index.beside(claim!, [7])).toEqual({ missing: [], more: [2] })
    expect(index.beside(claimsOf('A lamp has 45 days.')[0]!, [1])).toEqual({ missing: [{ text: '45 days', passages: [7] }], more: [] })
    // the number of an invoice is always the same thing, wherever it stands
    expect(index.beside(claimsOf('Invoice INV-00118 is paid back in full.')[0]!, [1])).toEqual({ missing: [], more: [8] })
    // and nothing beside the end of another source
    expect(index.beside(claimsOf('The fee is 5 %.')[0]!, [7])).toEqual({ missing: [{ text: '5 %', passages: [8] }], more: [] })
  })
})

describe('a number that differs from its source by one digit is always found, without a model', () => {
  const others = (digit: string, random: ReturnType<typeof randomFrom>, isFirst: boolean): string => random.pick([...'0123456789'].filter((one) => one !== digit && !(isFirst && one === '0')))
  const wrongDigit = (text: string, random: ReturnType<typeof randomFrom>): string => {
    const at = random.pick([...text].flatMap((sign, place) => (/\d/u.test(sign) ? [place] : [])))
    return text.slice(0, at) + others(text[at]!, random, at === 0 || !/\d/u.test(text[at - 1]!)) + text.slice(at + 1)
  }
  const writings = [
    (random: ReturnType<typeof randomFrom>) => {
      const cents = 100 + random.below(random.pick([10_000, 1_000_000, 100_000_000]))
      const [whole, part] = [String(Math.floor(cents / 100)), String(cents % 100).padStart(2, '0')]
      const grouped = (sign: string): string => whole.replace(/\B(?=(\d{3})+(?!\d))/gu, sign)
      const inArabic = (text: string): string => text.replace(/\d/gu, (digit) => String.fromCharCode(0x660 + Number(digit)))
      const all = [`EUR ${whole}.${part}`, `${grouped('.')},${part} €`, `€${grouped(',')}.${part}`, `${grouped(' ')},${part} EUR`, `${whole}.${part}EUR`, `${grouped('.')},${part}EUR`, `EUR${whole}.${part}`, `EUR${grouped(',')}.${part}`, `${inArabic(`${whole}٫${part}`)} €`]
      return { source: random.pick([...all, JSON.stringify({ amount: `${whole}.${part}`, currency: 'EUR' }), JSON.stringify({ total_eur: cents / 100 })]), answer: random.pick(all) }
    },
    (random: ReturnType<typeof randomFrom>) => {
      const days = 1 + random.below(random.pick([31, 400]))
      return { source: random.pick([`${days} days`, `${days} Tage`, `a ${days}-day limit`]), answer: random.pick([`${days} days`, `${days} Tagen`, `${days} jours`]) }
    },
    (random: ReturnType<typeof randomFrom>) => {
      const code = `${random.pick(['INV-', 'A', 'RMA/2026/', 'KD ', ''])}${10_000 + random.below(9_000_000)}`
      return { source: random.pick([code, JSON.stringify({ number: code })]), answer: code }
    },
    (random: ReturnType<typeof randomFrom>) => {
      const share = `${random.below(100)}.${1 + random.below(9)}`
      return { source: `${share} %`, answer: random.pick([`${share} %`, `${share.replace('.', ',')} Prozent`, `${share}%`]) }
    },
    (random: ReturnType<typeof randomFrom>) => {
      const phone = `+49 431 ${100_000 + random.below(900_000)}`
      return { source: phone, answer: phone }
    },
    (random: ReturnType<typeof randomFrom>) => {
      const [whole, part] = [1 + random.below(400), 1 + random.below(9)]
      return { source: random.pick([`${whole}.${part} kg`, `${whole},${part}kg`, `${whole}.${part}kg`]), answer: random.pick([`${whole}.${part} kg`, `${whole},${part}kg`, `${whole}.${part}kg`]) }
    },
    // so much for each month, and an hour with its seconds
    (random: ReturnType<typeof randomFrom>) => {
      const amount = `${1 + random.below(2_000)}.${String(random.below(100)).padStart(2, '0')}`
      const all = [`€${amount}/month`, `EUR ${amount}/Monat`, `${amount.replace('.', ',')} €/month`, `${amount}€/kg`, `EUR ${amount} per month`]
      return { source: random.pick(all), answer: random.pick(all) }
    },
    (random: ReturnType<typeof randomFrom>) => {
      const time = [10 + random.below(14), 10 + random.below(50), 10 + random.below(50)].join(':')
      return { source: random.pick([time, `2026-05-04T${time}Z`]), answer: time }
    },
    // the address of a computer, a version, the number of an article
    (random: ReturnType<typeof randomFrom>) => {
      const dotted = `${random.pick(['', '', 'B'])}${Array.from({ length: 3 + random.below(3) }, () => 1 + random.below(random.pick([9, 250]))).join('.')}`
      return { source: dotted, answer: dotted }
    },
  ]
  const around = ['We pay you {} for it.', 'It is {}.', 'Wir nennen Ihnen {}, wie besprochen.', '- {}', 'Le montant : {}', '| What | Value |\n| --- | --- |\n| it | {} |']

  test.each(['amounts', 'lengths of time', 'numbers of orders', 'shares', 'phone numbers', 'weights', 'prices for each month', 'hours', 'addresses and versions'].map((name, kind) => [name, kind] as const))('4,000 %s', (_, kind) => {
    for (let seed = 0; seed < 4_000; seed++) {
      const random = randomFrom(seed * 7 + kind)
      const { source, answer } = writings[kind]!(random)
      const read = new ReadIndex([{ title: 'a', isData: source.startsWith('{'), parts: [{ place: '', text: source.startsWith('{') ? source : `The case says ${source} and nothing else.` }] }])
      const put = (value: string): string[] => claimsOf(random.pick(kind === 0 ? [...around, 'It is about {}.', 'Das sind rund {}.'] : around).replace('{}', () => value)).flatMap((claim) => read.missing(claim))
      const missing = put(answer)
      if (missing.length > 0) expect({ seed, source, answer, missing }).toEqual({ seed, source, answer, missing: [] })
      const wrong = wrongDigit(answer, random)
      const found = put(wrong)
      if (found.length === 0) expect({ kind, seed, source, wrong }).toBeNull()
    }
  }, 30_000)

  test('days: each other day of the year, and each other year', () => {
    const read = new ReadIndex([{ title: 'a', parts: [{ place: '', text: 'It was sent on 14 May 2026.' }] }])
    for (let day = 1; day <= 31; day++) expect(missingIn(`Sent on ${day}.05.2026.`, read)).toHaveLength(day === 14 ? 0 : 1)
    for (let month = 1; month <= 12; month++) expect(missingIn(`Sent on 2026-${String(month).padStart(2, '0')}-14.`, read)).toHaveLength(month === 5 ? 0 : 1)
    for (let year = 2020; year <= 2030; year++) expect(missingIn(`Sent on May 14, ${year}.`, read)).toHaveLength(year === 2026 ? 0 : 1)
  })
})

describe('the same in other words and signs', () => {
  const held = (source: string, answer: string): string[] => missingIn(answer, new ReadIndex([{ title: 's', parts: [{ place: '', text: source }] }]))

  test.each<[string, string]>([
    ['Revenue: €2.5bn', 'Der Umsatz ist 2,5 Milliarden Euro.'], ['Revenue: €2.5m', 'Revenue is EUR 2,500,000.'], ['USD 3.2B', 'Revenue was $3.2 billion.'], ['a cable of 5m', 'The cable has 5 m.'], ['weighs 2.5kg', 'It weighs 2500 g.'], ['It costs 12.50EUR', 'It costs EUR 12.50.'], ['EUR12.50', 'It costs €12.50.'],
    // numbers in words, in the source or in the answer
    ['within 21 days', 'Within twenty-one days.'], ['within 21 days', 'Innerhalb von einundzwanzig Tagen.'], ['within 21 days', 'Dans vingt et un jours.'], ['EUR 45', 'Cuarenta y cinco euros.'], ['EUR 129', 'One hundred and twenty-nine euros.'], ['EUR 1,250', 'One thousand two hundred and fifty euros.'], ['EUR 1.250', 'Eintausendzweihundertfünfzig Euro.'], ['one million euros', 'EUR 1,000,000.'], ['20 to 30 days', 'Between twenty and thirty days.'],
    ['within a week', 'Within 7 days.'], ['innerhalb eines Tages', 'Within 24 hours.'], ['half an hour', 'It takes 30 minutes.'], ['ein halbes Jahr', 'It holds for 6 months.'], ['half of the price', 'You pay 50 %.'], ['ein Viertel des Preises', 'You pay 25 % of the price.'], ['open until noon', 'Until 12:00.'], ['closes at midnight', 'It ends at 00:00.'],
    // digits of other scripts
    ['30 days', 'بعد ٣٠ يوما'], ['30', '३० दिन'], ['1,290.00', '１，２９０．００ 円'],
    ['v2.10.1', 'It is version 2.10.1.'], ['version 2.4', 'It is v2.4.'], ['§ 3.2.1', 'See 3.2.1.'],
    ['Period 2026-05', 'It was in May 2026.'], ['05/2026', 'Im Mai 2026.'], ['Order 2026-05', 'Your order 2026-05 is here.'],
    ['https://acme.test/returns', 'See acme.test.'], ['https://www.acme.test/returns', 'See acme.test/returns.'], ['help@acme.test', 'See www.acme.test.'],
    // whoever writes the answer has counted
    ['Unplug it. Wait 30 seconds.', 'Step 1: Unplug it.\nStep 2: Wait 30 seconds.'], ['Unplug it.', 'Option 1 – unplug it.'],
    // so much for each of them, and seconds
    ['€12.50/month', 'You pay EUR 12.50 per month.'], ['You pay 12,50 € pro Monat', 'It is €12.50/month.'], ['EUR 1.250/Jahr', 'It costs €1,250 a year.'], ['€12/month', 'Das sind 12 € im Monat.'], ['5kg/box', 'There are 5 kg in a box.'], ['8h/day', 'Acht Stunden am Tag.'], ['5kg', 'It weighs 5kg/box.'],
    ['at 12:30:45', 'It was at 12:30.'], ['2026-05-04T12:30:45Z', 'On 4 May at 12:30:45.'], ['at 12:30', 'It was at 12:30:00.'], ['at 14:00:00', 'It was at 2 pm.'], ['14:00:00', 'Um 14 Uhr.'], ['2:30:15 pm', 'It was 14:30:15.'],
    ['4 May', '4. Mai: Beginn der Arbeit.'], ['1 May 2026', '1. Mai 2026 ist der Beginn.'], ['+49 30 1234567', 'Call 0049 30 1234567.'], ['030 1234567', 'Call +49 30 1234567.'],
    // words that are joined to a number, as in German
    ['within 14 days', 'Es gilt die 14-Tage-Frist.'], ['14-Tage-Frist', 'You have 14 days.'], ['24 months', 'Sie haben eine 2-Jahres-Garantie.'], ['EUR 50', 'Das ist ein 50-Euro-Gutschein.'], ['rated 5 stars', 'ein 5-Sterne-Hotel'], ['a wait of 30 days', 'a 30-day-long wait'], ['size A4', 'Auf A4-Papier.'], ['INV-4711', 'Ihre INV-4711-Rechnung.'],
    // hours and minutes
    ['90 minutes', 'It takes 1 hour 30 minutes.'], ['90 minutes', 'Es dauert 1 Std. 30 Min. ohne Pause.'], ['1 hour and 30 minutes', 'It takes 90 minutes.'], ['1h30', 'It takes 90 minutes.'], ['à 14h30', 'It begins at 2:30 pm.'], ['1:30 h', 'It takes 90 minutes.'], ['one and a half hours', 'Es dauert 90 Minuten.'], ['1 hour, or 30 minutes', 'It takes 1 hour and 30 minutes.'],
    ['{"ttl_seconds": 5400}', 'It holds for 1.5 hours.'], ['within 2 days', 'It takes 172800 seconds.'], ['1.5 t', 'It weighs 1,500,000 g.'], ['a cable of 1200 mm', 'It is 1.2 m long.'], ['EUR 1.50', 'It costs 150 cents.'],
    ['Open Mon-Fri 9-17', 'We are open from 9 am to 5 pm.'], ['Open 9 to 5', 'Bis 17:00 geöffnet.'], ['Open 09:00–17:00', 'We are open from 9 to 5.'], ['18:00', 'Um 6 Uhr abends.'], ['from 9 to 17 people', 'From 9 to 17 people.'],
    // how often, the how manieth, and parts
    ['twice a year', 'It happens 2 times a year.'], ['einmal im Monat', '1 time each month.'], ['every other week', 'It comes every 2 weeks.'], ['jede zweite Woche', 'Alle 14 Tage.'], ['on the third floor', 'It is on the 3rd floor.'], ['the first of May', 'Am 1. Mai.'], ['am zwölften Dezember', 'On 12 December.'], ['3/4 of it', 'That is 75 %.'], ['three quarters of the price', 'You pay 75 %.'],
    ['2026/27', 'In 2026 and 2027.'], ['from 2026 to 2027', 'In 2026/27.'],
    // a word of another language is no wrong name
    ['Der Versand ist im Dezember, und die Nummer steht auf dem Produkt.', 'We send it in December, and the Number is on the Product.'], ['Er kommt im Oktober.', 'It comes in October.'], ['We send it in December.', 'Der Versand ist im Dezember.'],
    // a long code with other gaps
    ['ORD-2026-00118', 'Your order ORD 2026 00118.'], ['order ORD 2026 00118', 'Your order ORD-2026-00118.'], ['SW1A 1AA', 'It is SW1A1AA.'], ['ISO 27001', 'It follows ISO27001.'], ['1Z 999 AA1 01 2345 6784', 'It is 1Z999AA10123456784.'], ['version 3.4.0', 'It is version 3.4.'], ['2 TB', 'You have 2000 GB.'], ['75 cl', 'A bottle has 0,75 l.'],
    // these are no numbers and no addresses
    ['We pay.', 'Tausend Dank.'], ['We pay.', 'Hunderttausende Kunden warten seit jahrhundertelanger Zeit, das ist hundertprozentig so.'], ['We pay.', 'We pay.Then we stop.'],
  ])('%s: %s', (source, answer) => expect(held(source, answer)).toEqual([]))

  test.each<[string, string, string]>([
    ['It costs 129.00EUR', 'You get 192.00EUR back.', '192.00EUR'], ['It costs EUR129.00', 'You get EUR129.50 back.', 'EUR129.50'], ['weighs 2.5kg', 'It weighs 5 kg.', '5 kg'], ['1.299,00EUR', 'It costs EUR 299.', 'EUR 299'], ['Revenue: €2.5bn', 'Revenue is EUR 5 billion.', 'EUR 5'], ['a cable of 5m', 'It costs EUR 5 million.', 'EUR 5'],
    ['within 21 days', 'Innerhalb von zweiundzwanzig Tagen.', 'zweiundzwanzig Tagen'], ['within 21 days', 'Within twenty-two days.', 'twenty-two days'], ['EUR 1.250', 'Eintausendzweihundertsechzig Euro.', 'Eintausendzweihundertsechzig Euro'], ['innerhalb einer Woche', 'Innerhalb von 14 Tagen.', '14 Tagen'], ['eine halbe Stunde', 'It takes 45 minutes.', '45 minutes'],
    ['30 days', 'بعد ٤٠ يوما', '٤٠'], ['129.50', 'المبلغ ١٢٩٫٠٥', '١٢٩٫٠٥'],
    ['10.0.0.12', 'Its address is 10.0.0.21.', '10.0.0.21'], ['version 2.10.1', 'It is v2.10.2.', 'v2.10.2'], ['Part B2.5', 'Part B2.6.', 'B2.6'],
    ['05/2026', 'Im Juni 2026.', 'Juni 2026'], ['Order 2026-05', 'Your order 2026-06 is here.', '2026-06'],
    ['https://acme.test/returns', 'See acme.test/refund.', 'acme.test/refund'], ['https://acme.test/returns', 'Pay at acme-test.com.', 'acme-test.com'],
    ['€12.50/month', 'It is €13.50/month.', '€13.50'], ['€12.50/month', 'You pay 12.80 € a month.', '12.80 €'], ['€12/month', 'It is €21/month.', '€21'], ['5kg/box', 'It has 6kg/box.', '6kg'],
    ['at 12:30:45', 'It was at 12:30:46.', '12:30:46'], ['at 12:30:45', 'It was at 12:30:00.', '12:30:00'], ['at 12:30', 'It was at 12:30:10.', '12:30:10'], ['2026-05-04T12:30:45Z', 'At 12:30:54.', '12:30:54'],
    ['4 May', '5. Mai: Beginn der Arbeit.', '5. Mai'], ['within 14 days', 'Es gilt die 30-Tage-Frist.', '30-Tage'], ['24 months', 'Sie haben eine 3-Jahres-Garantie.', '3-Jahres'], ['size A4', 'Auf A3-Papier.', 'A3'], ['INV-4711', 'Ihre INV-4712-Rechnung.', 'INV-4712'], ['the room srv-12-prod', 'It is srv-12-test.', 'srv-12-test'],
    ['1 hour 30 minutes', 'It takes 1 hour 50 minutes.', '50 minutes'], ['1h 15min', 'It takes 1h 75min.', '75min'], ['1h 15min', 'It takes 0h 15min.', '0h'], ['1h30', 'It takes 80 minutes.', '80 minutes'], ['Open 9-17', 'We are open until 6 pm.', '6 pm'], ['The parts 9-17', 'We are open until 5 pm.', '5 pm'],
    ['twice a year', 'It happens 3 times a year.', '3'], ['every other week', 'It comes every 3 weeks.', '3 weeks'], ['the first of May', 'Am 2. Mai.', '2. Mai'], ['3/4 of it', 'That is 70 %.', '70 %'], ['2026/27', 'In 2028.', '2028'],
    ['ORD-2026-00118', 'Your order ORD 2026 00181.', '00181'], ['SW1A 1AA', 'It is SW1A1AB.', 'SW1A1AB'], ['ISO 27001', 'It follows ISO27002.', 'ISO27002'], ['ISO 270010', 'It follows ISO27001.', 'ISO27001'], ['XISO 27001', 'It follows ISO27001.', 'ISO27001'], ['ISO 27. 001 pieces', 'It follows ISO-27-1.', 'ISO-27-1'],
 ['+49 30 1234567', 'Call +09 30 1234567.', '+09 30 1234567'],
    ['Unplug it. Wait 30 seconds.', 'Step 2: Wait 40 seconds.', '40 seconds'], ['Unplug it.', 'Point 7 says so.', '7'],
    ['Tom Berger leads it', 'Tim Berger leads it.', 'Tim'],
    ['Frau Weber leitet das Team, und sie ist im Haus.', 'We asked Ms Webber for it.', 'Webber'], ['Tom Berger leitet das Team, und er ist im Haus.', 'We asked Tom Burger for it.', 'Burger'], ['The team is led by Weber.', 'We asked Webber for it.', 'Webber'],
  ])('%s, and not: %s', (source, answer, missing) => expect(held(source, answer)).toEqual([missing]))

  test.each<[string, string, string[]]>([
    ['2026-07-13', 'On Monday, 13 July 2026.', []], ['2026-07-13', 'Am Montag, dem 13.07.', []], ['2026-07-13', 'Le lundi 13 juillet 2026.', []], ['07/13/2026', 'On Monday, 07/13/2026.', []], ['2026-07-13', 'On 13 July 2026 (Monday).', []],
    ['2026-07-13', 'On Tuesday, 13 July 2026.', ['Tuesday, 13 July 2026']], ['2026-07-13', 'Am Dienstag, den 13. Juli.', ['Dienstag, den 13. Juli']], ['2026-07-13', 'On 13 July 2026 (Friday).', ['13 July 2026 (Friday)']], ['2026-07-13 and 2026-07-14', 'On Monday, 13 July and Wednesday, 14 July.', ['Wednesday, 14 July']],
    // the source has it wrong, or nobody knows the year, or the days of a week are named
    ['Tuesday, 13 July 2026', 'On Tuesday, 13 July 2026.', []], ['13 July', 'On Tuesday, 13 July.', []], ['13 to 17 July 2026', 'Monday to Friday, 13 to 17 July 2026.', []], ['13 to 17 July 2026', 'Monday–Friday, 13–17 July 2026.', []],
  ])('the day of the week: %s, %s', (source, answer, missing) => expect(held(source, answer)).toEqual(missing))
})

describe('a value in a field of its own', () => {
  const index = new ReadIndex([{ title: 'the letter', parts: [{ place: '', text: 'I am Dr. Ada Example-Muster, Example Street 1, 24103 Kiel.' }, { place: '', text: 'My order INV-4711 never came. Bank of Kiel' }] }])
  const quoting = (text: string) => index.quoting(claimsOf(text)[0]!)
  test('is held by the passage that has it just so', () => {
    expect([quoting('Ada Example-Muster'), quoting('ada example-muster, EXAMPLE STREET 1'), quoting('INV-4711'), quoting('Bank of Kiel'), quoting('24103 Kiel')]).toEqual([[1], null, [2], [3], [1]])
  })
  test('of many places that have it, the first one is named', () => {
    const sources = ['one', 'two', 'three'].map((title) => ({ title, parts: [{ place: '', text: 'Order INV-4711.' }] }))
    expect(heldByProgram([{ field: 'order', text: 'INV-4711' }], sources).claims).toMatchObject([{ is: 'held', by: [1] }])
  })
  test('an amount with another sign than in the source is left to whoever reads both', () => {
    const among = (source: string, value: string): boolean => (new ReadIndex([{ title: 'The list', parts: [{ place: '', text: source }] }]).quoting(claimsOf(value)[0]!) ?? []).length > 0
    for (const debt of ['Open items: 500,00- EUR', 'Open items: -500,00 EUR', 'Open items: EUR -500,00', 'Open items: \u2212500,00 €', 'Open items: (500,00)', 'Open items: 500,00 H']) {
      expect([debt, among(debt, '500,00'), among(debt, '500,00 EUR')]).toEqual([debt, false, false])
    }
    expect([among('Open items: -500,00 EUR', '-500,00'), among('Open items: 500,00- EUR', '-500,00'), among('Open items: 500,00 EUR', '500,00'), among('Open items: 500,00 EUR', '-500,00')]).toEqual([true, true, true, false])
    // both stand there, and nothing says which one is meant: what the source says is enough
    expect(among('Invoice 500,00 EUR, credit note -500,00 EUR', '500,00')).toBe(true)
  })

  test('another name, or a part of a word, is in no source', () => {
    expect([quoting('Ada Exemple'), quoting('Example Street 11'), quoting('INV-471'), quoting('Kiel 24103')]).toEqual([[], [], [], []])
  })
  test('a sentence is no value, however short', () => {
    expect([quoting('My order never came'), quoting('INV-4711 never came'), quoting('Ada Example.'), quoting('of the'), quoting('A B C D E F G H I')]).toEqual([null, null, null, null, null])
  })
})

describe('sentences that claim nothing', () => {
  test.each([
    'Dear Ms Weber,', 'Hello', 'Hi Petra!', 'Sehr geehrte Damen und Herren,', 'Guten Tag Frau Dr. Weber,', 'Bonjour Madame Weber,', 'Kind regards', 'Mit freundlichen Grüßen', 'Cordialement', 'Thank you for your letter.', 'Thank you for your letter of 4 May.', 'Vielen Dank für Ihre Geduld.',
    'Do you have questions?', 'If you have any further questions, please do not hesitate to contact us.', 'Just call us.', 'Bei Rückfragen melden Sie sich gerne bei uns.', 'We are happy to help.', '**Kind regards**', 'Have a nice day!',
    `Kind regards${' Example'.repeat(17)} Testexample`,
  ])('%s', (sentence) => expect(claimsOf(sentence).map(({ isCourtesy }) => isCourtesy)).toEqual([true]))

  test.each([
    'Thank you for waiting, the money is there tomorrow.', 'Dear customer, your parcel was lost.', 'Hello your money comes tomorrow.', 'Thank you for your letter and we pay you everything back.', 'We are happy to pay you.', 'Call us at 5 pm.', 'Do you have questions about the refund of 500 euros?', 'We are sorry that your parcel was lost.', 'Your team lost it.', 'Danke, dass Sie bezahlt haben.', 'Regards the refund: it is paid.',
    // no greeting is longer than 160 characters
    `Kind regards${' Example'.repeat(17)} Testexamples`,
  ])('and these claim something: %s', (sentence) => expect(claimsOf(sentence).map(({ isCourtesy }) => isCourtesy)).toEqual([false]))
})

describe('how many are enough', () => {
  test('exactly the limit is enough, and an answer without a claim', () => {
    expect(isEnough({ claims: 5, held: 4 }, '0.8')).toBe(true)
    expect(isEnough({ claims: 5, held: 3 }, '0.8')).toBe(false)
    expect(isEnough({ claims: 0, held: 0 }, '1')).toBe(true)
    expect(isEnough({ claims: 3, held: 3 }, '1')).toBe(true)
    for (let claims = 1; claims <= 200; claims++) for (let held = 0; held <= claims; held++) expect(isEnough({ claims, held }, (held / claims).toFixed(12))).toBe(true)
  })

  test('the percent never says that the limit is reached when it is not', () => {
    expect(percentOf({ claims: 3, held: 2 })).toBe(67)
    expect(percentOf({ claims: 0, held: 0 })).toBe(100)
    // rounded, and cut off only where the rounded number would be the limit that is not reached
    expect([percentOf({ claims: 3, held: 2 }, '0.5'), percentOf({ claims: 3, held: 2 }, '0.67'), percentOf({ claims: 3, held: 2 }, '0.8')]).toEqual([67, 66, 67])
    for (let claims = 1; claims <= 300; claims++)
      for (let held = 0; held <= claims; held++) if (!isEnough({ claims, held }, '0.8') && percentOf({ claims, held }, '0.8') >= 80) expect({ claims, held }).toBeNull()
  })
})

test('the facts of a sentence and of its source are found in the same way', () => {
  // 1,000 sentences against 200 pages are held within a moment
  const pages = Array.from({ length: 200 }, (_, page) => ({ place: `page ${page + 1}`, text: Array.from({ length: 20 }, (__, line) => `Order ${page * 100 + line + 100_000} of ${line + 1} May 2026 costs EUR ${page}.${String(line + 10)}.`).join(' ') }))
  const before = performance.now()
  const read = new ReadIndex([{ title: 'a book', parts: pages }])
  expect(read.passages).toHaveLength(4_000)
  const claims = claimsOf(Array.from({ length: 1_000 }, (_, at) => `Order ${(at % 200) * 100 + 100_000} is from 1 May 2026.`).join(' '))
  expect(claims.flatMap((claim) => read.missing(claim))).toEqual([])
  expect(performance.now() - before).toBeLessThan(4_000)
  expect(factsIn('x')).toEqual([])
})
