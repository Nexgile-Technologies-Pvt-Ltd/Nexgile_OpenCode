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
      const all = [`EUR ${whole}.${part}`, `${grouped('.')},${part} €`, `€${grouped(',')}.${part}`, `${grouped(' ')},${part} EUR`]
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
  ]
  const around = ['We pay you {} for it.', 'It is {}.', 'Wir nennen Ihnen {}, wie besprochen.', '- {}', 'Le montant : {}', '| What | Value |\n| --- | --- |\n| it | {} |']

  test('amounts, lengths of time, numbers of orders, shares and phone numbers: 4,000 of each kind', () => {
    for (const [kind, write] of writings.entries())
      for (let seed = 0; seed < 4_000; seed++) {
        const random = randomFrom(seed * 7 + kind)
        const { source, answer } = write(random)
        const read = new ReadIndex([{ title: 'a', isData: source.startsWith('{'), parts: [{ place: '', text: source.startsWith('{') ? source : `The case says ${source} and nothing else.` }] }])
        const put = (value: string): string[] => claimsOf(random.pick(kind === 0 ? [...around, 'It is about {}.', 'Das sind rund {}.'] : around).replace('{}', () => value)).flatMap((claim) => read.missing(claim))
        expect({ seed, source, answer, missing: put(answer) }).toEqual({ seed, source, answer, missing: [] })
        const wrong = wrongDigit(answer, random)
        const found = put(wrong)
        if (found.length === 0) expect({ kind, seed, source, wrong }).toBeNull()
      }
  })

  test('days: each other day of the year, and each other year', () => {
    const read = new ReadIndex([{ title: 'a', parts: [{ place: '', text: 'It was sent on 14 May 2026.' }] }])
    for (let day = 1; day <= 31; day++) expect(missingIn(`Sent on ${day}.05.2026.`, read)).toHaveLength(day === 14 ? 0 : 1)
    for (let month = 1; month <= 12; month++) expect(missingIn(`Sent on 2026-${String(month).padStart(2, '0')}-14.`, read)).toHaveLength(month === 5 ? 0 : 1)
    for (let year = 2020; year <= 2030; year++) expect(missingIn(`Sent on May 14, ${year}.`, read)).toHaveLength(year === 2026 ? 0 : 1)
  })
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
