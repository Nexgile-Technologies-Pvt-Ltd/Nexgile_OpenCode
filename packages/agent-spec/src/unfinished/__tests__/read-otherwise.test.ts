/** Days and amounts that whoever gets a letter takes for others than those that its writer has read (docs/agents/unfinished-letters.md#another-day-another-amount). */
import { describe, expect, test } from 'bun:test'
import { asksPerson, Given, otherwiseOfTexts, otherwiseWaitsFrom, type Reader } from '../index.ts'

const found = (record: unknown): string => `Result of find-order:\n${JSON.stringify(record)}`
const VISIT = found({ customer: 'Anna Miller', visit: '2027-04-03' })
const REPAIR = found({ customer: 'Anna Miller', repair: { amount: '1250.00', currency: 'CHF' } })
const PARCEL = found({ weight_kg: 1250 })

interface Case {
  /** What the writer has read in this case. */
  read: readonly string[]
  rules?: string
  reader?: Reader
  input?: unknown
}
function look(text: string, { read, rules = 'You answer letters of customers.', reader = { today: '2027-01-02' }, input }: Case) {
  return otherwiseOfTexts([{ path: '/text', text }], new Given([rules, ...read], read), reader, input).map(({ path: _, ...one }) => one)
}

describe('a day', () => {
  const LETTER = 'Dear Anna Miller, your technician comes on 04/03/2027 and brings the lamp.'
  const READS = { kind: 'other_day', written: '04/03/2027', read: '2027-04-03' }

  test('in English it can be two, and nobody says that it is wrong', () => {
    expect(look(LETTER, { read: [VISIT] })).toEqual([{ ...READS, is: null }] as never)
  })
  test.each([
    ['they write 28/03/2027', [VISIT, 'Please not before 28/03/2027, as I am away until then.'], {}],
    ['the area says it', [VISIT], { reader: { here: { days: 'day_first' } } }],
    ['the instructions say it', [VISIT], { rules: 'Write days as DD/MM/YYYY.' }],
    ['another day of the letter shows it', [VISIT], { letter: `${LETTER} We have sent it on 28/03/2027.` }],
  ] as const)('%s: whoever gets it reads 4 March, and the calendar says 3 April', (_, read, { letter = LETTER, ...more }: Partial<Case> & { letter?: string }) => {
    expect(look(letter, { read, ...more })).toEqual([{ ...READS, is: '2027-03-04' }] as never)
  })
  test('whoever writes 03/28/2027 reads it as it was meant', () => {
    expect(look(LETTER, { read: [VISIT, 'Please not before 03/28/2027, as I am away until then.'] })).toEqual([])
    expect(look(LETTER, { read: [VISIT], rules: 'Write days as MM/DD/YYYY.' })).toEqual([])
  })
  test.each([
    ['de', 'Sehr geehrte Frau Miller, Ihr Techniker kommt am 04/03/2027 zu Ihnen und bringt die Lampe mit.'],
    ['fr', 'Bonjour Madame Miller, votre technicien vient le 04/03/2027 et il apporte la lampe avec lui.'],
    ['es', 'Hola Anna, su técnico llega el 04/03/2027 y trae la lámpara para usted.'],
    ['it', 'Buongiorno Anna, il tecnico arriva il 04/03/2027 e porta la lampada con sé per lei.'],
    ['nl', 'Beste Anna, uw monteur komt op 04/03/2027 en hij neemt de lamp voor u mee.'],
    ['pt', 'Olá Anna, o seu técnico chega em 04/03/2027 e traz a lâmpada para você.'],
    ['pl', 'Dzień dobry, technik przyjedzie dnia 04/03/2027 i przywiezie lampę dla pani, która nie działa.'],
    ['too short for its language', 'Techniker kommt am 04/03/2027, bringt Lampe'],
  ])('%s: there the day comes first', (_, letter) => {
    expect(look(letter, { read: [VISIT] })).toEqual([{ ...READS, is: '2027-03-04' }] as never)
    expect(look(letter.replace('04/03', '03/04'), { read: [VISIT] })).toEqual([])
  })
  test.each([
    'Dear Anna, your technician comes on 3 April 2027 and brings the lamp.',
    'Dear Anna, your technician comes on 2027-04-03 and brings the lamp.',
    'Dear Anna, your technician comes on 03.04.2027 and brings the lamp.',
    'Dear Anna, your technician comes on 04/03/2027 (3 April 2027) and brings the lamp.',
    'Dear Anna, your technician comes on Saturday, 04/03/2027 and brings the lamp.',
    'Dear Anna, your technician comes on 05/05/2027 and brings the lamp.',
    'Dear Anna, your technician comes on 04/28/2027 and brings the lamp.',
    'Dear Anna, you have written “on 04/03/2027”, and we have a question about it.',
    'Dear Anna, your order 04/03/2027-77 is on its way and comes this week.',
    'Dear Anna, it is 4/3 of the price that you have paid for it.',
    'Dear Anna, we are there for you 24/7 and look forward to your answer.',
  ])('%s', (letter) => {
    expect(look(letter, { read: [VISIT] })).toEqual([])
  })
  test('of which nothing says anything: its writer hears that it can be two, and no person is asked', () => {
    const open = look('Dear Anna, your technician comes on 05/06/2027 and brings the lamp.', { read: [VISIT] })
    expect(open).toEqual([{ kind: 'other_day', written: '05/06/2027', is: null }] as never)
    expect(open.some(asksPerson)).toBeFalse()
    // in German there is nothing to choose
    expect(look('Sehr geehrte Frau Miller, Ihr Techniker kommt am 05/06/2027 und bringt die Lampe mit.', { read: [VISIT] })).toEqual([])
  })
  test('it stands like that in their own letter: nobody can say what they meant', () => {
    expect(look('Dear Anna, you are away until 05/06/2027, so we come after that.', { read: [VISIT, 'I am away until 05/06/2027, sorry.'] })).toEqual([])
  })
  test('both days stand in what it has read', () => {
    const read = [found({ from: '2027-03-04', to: '2027-04-03' })]
    expect(look('Sehr geehrte Frau Miller, der Vertrag gilt bis zum 04/03/2027, und dann endet er.', { read })).toEqual([])
  })
  test('the day on which it is written counts, and the one in the field beside the letter', () => {
    expect(look('Sehr geehrte Frau Miller, wir haben Ihren Brief heute, am 01/02/2027, bekommen.', { read: ['Hallo'] })).toEqual([{ kind: 'other_day', written: '01/02/2027', read: '2027-01-02', is: '2027-02-01' }] as never)
    const text = 'Sehr geehrte Frau Miller, Ihr Techniker kommt am 04/03/2027 und bringt die Lampe mit.'
    expect(look(text, { read: ['Hallo'], input: { to: 'anna@miller.test', text, visit: { day: '2027-04-03' } } })).toEqual([{ ...READS, is: '2027-03-04' }] as never)
  })
  describe('with points it is one day only, and the other one stands in what it has read', () => {
    const TURNED = 'Sehr geehrte Frau Miller, Ihr Techniker kommt am 04.03.2027 zu Ihnen und bringt die Lampe mit.'
    const IS = [{ kind: 'other_day', written: '04.03.2027', read: '2027-04-03', is: '2027-03-04' }] as never
    test('the writer has turned it around', () => {
      expect(look(TURNED, { read: [VISIT] })).toEqual(IS)
      expect(look(TURNED.replace('am 04', 'am Samstag, dem 04'), { read: [VISIT] })).toEqual(IS)
      const waits = (written: string) => otherwiseWaitsFrom(written, new Given([VISIT], [VISIT]), {})
      expect([waits(TURNED.slice(0, 51))?.at, waits(TURNED.slice(0, 60))?.at, waits(TURNED)]).toEqual([49, 49, { at: 49, isForGood: true }])
    })
    test.each([
      ['it is right', TURNED.replace('04.03.', '03.04.'), [VISIT]],
      ['its day of the week says that it is meant', TURNED.replace('am 04', 'am Donnerstag, dem 04'), [VISIT]],
      ['both stand there', TURNED, [VISIT, found({ made: '2027-03-04' })]],
      ['it stands there without a year', TURNED, [VISIT, 'Kommen Sie doch am 4. März.']],
      ['it stands nowhere, and nor does the other one', TURNED, [found({ visit: '2027-05-03' })]],
      ['the same the other way around', TURNED.replace('04.03.', '04.04.'), [VISIT]],
      ['there is no thirteenth month', TURNED.replace('04.03.', '13.03.'), [VISIT]],
    ])('%s: nothing is said', (_, letter, read) => expect(look(letter, { read })).toEqual([]))
    test('today', () => expect(look(TURNED, { read: [VISIT], reader: { today: '2027-03-04' } })).toEqual([]))
  })

  test('with other digits', () => {
    const arabic = 'عزيزتي آنا، سيأتي الفني في ٠٤/٠٣/٢٠٢٧ ومعه المصباح إن شاء الله.'
    expect(look(arabic, { read: [VISIT] })).toMatchObject([{ kind: 'other_day', read: '2027-04-03', is: '2027-03-04' }])
  })
})

describe('the sign between the thousands', () => {
  test('a point in English, a comma in German', () => {
    expect(look('Dear Anna, the repair costs 1.250 CHF, and we send you the offer today.', { read: [REPAIR] })).toEqual([{ kind: 'other_number', written: '1.250 CHF', read: '1250.00', is: '1.25' }] as never)
    expect(look('Sehr geehrte Frau Miller, das Paket wiegt 1,250 kg und kommt morgen bei Ihnen an.', { read: [PARCEL] })).toEqual([{ kind: 'other_number', written: '1,250 kg', read: '1250', is: '1.25' }] as never)
    expect(look('Dear Anna, the parcel weighs 1,250 kg and comes to you tomorrow.', { read: [PARCEL] })).toEqual([])
    expect(look('Sehr geehrte Frau Miller, das Paket wiegt 1.250 kg und kommt morgen bei Ihnen an.', { read: [PARCEL] })).toEqual([])
  })
  test('copied out of a record: there a point always stands before the parts', () => {
    const read = [found({ weight: '1.250', unit: 'kg' })]
    expect(look('Sehr geehrte Frau Miller, das Paket wiegt 1.250 kg und kommt morgen bei Ihnen an.', { read })).toEqual([{ kind: 'other_number', written: '1.250 kg', read: '1.250', is: '1250' }] as never)
    expect(look('Dear Anna, the parcel weighs 1.250 kg and comes to you tomorrow.', { read })).toEqual([])
  })
  test('of money it is clear what is meant, so nobody is asked when nothing says it', () => {
    const open = look('Dear Anna, the repair costs EUR 1.250, and we send you the offer today.', { read: ['How much is it?'] })
    expect(open).toEqual([{ kind: 'other_number', written: 'EUR 1.250', is: null }] as never)
    expect(open.some(asksPerson)).toBeFalse()
    // three digits behind the sign are usual there
    expect(look('Dear Anna, the repair costs KWD 1.250, and we send you the offer today.', { read: ['How much is it?'] })).toEqual([])
  })
  test.each([
    ['another number shows how the letter writes them', 'Sehr geehrte Frau Miller, die Reparatur kostet 1,250 CHF und die Lampe 12.50 CHF, und der Versand ist frei.', [REPAIR]],
    ['a sum that is more than a thousand, and something else costs 1.25', 'Dear Anna, all of the lamps together cost 1,250 EUR, and we send them today.', [found({ price: '1.25', currency: 'EUR' })]],
    ['both stand there', 'Sehr geehrte Frau Miller, das Paket wiegt 1,250 kg und kommt morgen bei Ihnen an.', [PARCEL, 'Es sind 1.25 kg']],
    ['a German letter about francs', 'Sehr geehrte Frau Miller, die Reparatur kostet 1.250 CHF, und wir schicken Ihnen das Angebot.', [REPAIR]],
    ['Spanish is written in both ways', 'Hola Anna, la reparación cuesta 1,250 MXN y le enviamos la oferta para usted.', [found({ amount: 1250, currency: 'MXN' })]],
    ['in full', 'Sehr geehrte Frau Miller, die Reparatur kostet 1.250,00 CHF, und wir schicken Ihnen das Angebot.', [REPAIR]],
  ])('%s: nothing', (_, letter, read) => {
    expect(look(letter, { read })).toEqual([])
  })
})

describe('of francs the language does not say it', () => {
  const [COMMA, POINT] = ['Die Reparatur Ihrer Lampe kostet 1,250 CHF, und sie dauert eine Woche.', 'Die Reparatur Ihrer Lampe kostet 1.250 CHF, und sie dauert eine Woche.']
  const IS = (written: string, read: string) => [{ kind: 'other_number', written, read, is: '1.25' }] as never
  test('their own letter does', () => {
    expect(look(COMMA, { read: ['Was heißt das? Auf der Rechnung stehen 1.250,00 CHF.'] })).toEqual(IS('1,250 CHF', '1.250,00'))
    expect(look(POINT, { read: ["Was heißt das? Auf der Rechnung stehen 1'250.00 CHF."] })).toEqual(IS('1.250 CHF', "1'250.00"))
    expect(look(COMMA, { read: ["Was heißt das? Auf der Rechnung stehen 1'250.00 CHF."] })).toEqual([])
  })
  test('nothing does, or both', () => {
    for (const letter of [COMMA, POINT]) {
      expect(look(letter, { read: [REPAIR] })).toEqual([])
      expect(look(letter, { read: ["Auf der Rechnung stehen 1'250.00 CHF, und im Angebot 1.250,00 CHF."] })).toEqual([])
    }
  })
  test('of euros the language counts more than an offer that they have copied into their letter', () => {
    expect(look('Die Reparatur Ihrer Lampe kostet 1.250 EUR, und sie dauert eine Woche.', { read: ['Was heißt das? Im Angebot steht: total 1,250.00 EUR.'] })).toEqual([])
  })
})

/** Each language writes them in its own way. Whoever does it right never hears a word, whatever the system has. */
test('right letters in eighteen languages', () => {
  const SENTENCE: Record<string, (day: string, amount: string, weight: string) => string> = {
    de: (d, a, w) => `Sehr geehrte Frau Miller, am ${d} kommt Ihr Techniker. Die Reparatur kostet ${a}, und das Paket wiegt ${w}.`,
    'de-CH': (d, a, w) => `Guten Tag Frau Miller, am ${d} kommt Ihr Techniker. Die Reparatur kostet ${a}, und das Paket wiegt ${w}.`,
    'en-GB': (d, a, w) => `Dear Anna, your technician comes on ${d}. The repair costs ${a}, and the parcel weighs ${w}.`,
    'en-US': (d, a, w) => `Dear Anna, your technician comes on ${d}. The repair costs ${a}, and the parcel weighs ${w}.`,
    fr: (d, a, w) => `Bonjour Anna, votre technicien vient le ${d}. La réparation coûte ${a} et le colis pèse ${w} pour vous.`,
    'fr-CA': (d, a, w) => `Bonjour Anna, votre technicien vient le ${d}. La réparation coûte ${a} et le colis pèse ${w} pour vous.`,
    es: (d, a, w) => `Hola Anna, su técnico llega el ${d}. La reparación cuesta ${a} y el paquete pesa ${w} para usted.`,
    'es-MX': (d, a, w) => `Hola Anna, su técnico llega el ${d}. La reparación cuesta ${a} y el paquete pesa ${w} para usted.`,
    it: (d, a, w) => `Buongiorno Anna, il tecnico arriva il ${d}. La riparazione costa ${a} e il pacco pesa ${w} per lei.`,
    nl: (d, a, w) => `Beste Anna, uw monteur komt op ${d}. De reparatie kost ${a} en het pakket weegt ${w} voor u.`,
    'pt-BR': (d, a, w) => `Olá Anna, o seu técnico chega em ${d}. O reparo custa ${a} e o pacote pesa ${w} para você.`,
    pl: (d, a, w) => `Dzień dobry, technik przyjedzie dnia ${d}. Naprawa kosztuje ${a}, a paczka waży ${w} i jest dla pani.`,
    sv: (d, a, w) => `Hej Anna, din tekniker kommer den ${d}. Reparationen kostar ${a} och paketet väger ${w} för dig.`,
    da: (d, a, w) => `Hej Anna, din tekniker kommer den ${d}. Reparationen koster ${a}, og pakken vejer ${w} til dig.`,
    fi: (d, a, w) => `Hei Anna, teknikko tulee ${d}. Korjaus maksaa ${a} ja paketti painaa ${w}, kiitos.`,
    cs: (d, a, w) => `Dobrý den, technik přijede dne ${d}. Oprava stojí ${a} a balík váží ${w}, děkujeme vám.`,
    tr: (d, a, w) => `Merhaba Anna, teknisyeniniz ${d} tarihinde geliyor. Onarım ${a} tutuyor ve paket ${w} ağırlığında, teşekkürler.`,
    ja: (d, a, w) => `アンナ様、技術者は${d}に伺います。修理は${a}で、荷物は${w}です。よろしくお願いします。`,
  }
  let count = 0
  for (const [locale, letter] of Object.entries(SENTENCE)) {
    for (const day of ['2027-04-03', '2027-11-12', '2027-04-28']) {
      for (const [amount, currency, weight] of [['1250.00', 'CHF', '1.250'], ['1250.50', 'EUR', '1250'], ['12.50', 'EUR', '2.125'], ['1234567.89', 'USD', '0.750'], ['999.00', 'CAD', '12.5']] as const) {
        const read = [found({ visit: day, price: amount, currency, weight })]
        const at = new Date(`${day}T12:00:00Z`)
        const numeric = new Intl.DateTimeFormat(locale, { dateStyle: 'short', timeZone: 'UTC' }).format(at)
        const long = new Intl.DateTimeFormat(locale, { dateStyle: 'long', timeZone: 'UTC' }).format(at)
        const money = new Intl.NumberFormat(locale, { style: 'currency', currency }).format(Number(amount))
        const kilos = `${new Intl.NumberFormat(locale, { minimumFractionDigits: weight.split('.')[1]?.length ?? 0, maximumFractionDigits: 3 }).format(Number(weight))} kg`
        expect([locale, look(letter(long, money, kilos), { read })]).toEqual([locale, []])
        // in numbers it can be two days in English alone, and it is never called wrong
        expect([locale, numeric, look(letter(numeric, money, kilos), { read }).filter((one) => asksPerson(one) || !locale.startsWith('en'))]).toEqual([locale, numeric, []])
        count += 2
      }
    }
  }
  expect(count).toBe(540)
})

describe('while it is still being written', () => {
  const given = new Given(['You answer letters.', REPAIR, VISIT, 'Please not before 28/03/2027, as I am away.'], [REPAIR, VISIT, 'Please not before 28/03/2027, as I am away.'])
  const shown = (text: string) => otherwiseWaitsFrom(text, given)
  test('nobody reads a number that is not whole yet, and from the wrong one on nothing', () => {
    expect(shown('Dear Anna, your technician comes on ')).toBeNull()
    expect(shown('Dear Anna, your technician comes on 04/0')).toEqual({ at: 36, isForGood: false })
    expect(shown('Dear Anna, your technician comes on 04/03/2027')).toEqual({ at: 36, isForGood: false })
    expect(shown('Dear Anna, your technician comes on 04/03/2027 and b')).toEqual({ at: 36, isForGood: true })
    expect(shown('Dear Anna, your technician comes on 3 April 2027 and b')).toBeNull()
    expect(shown('Dear Anna, the repair costs 1.250')).toEqual({ at: 28, isForGood: false })
    expect(shown('Dear Anna, the repair costs 1.250 EU')).toEqual({ at: 28, isForGood: false })
    expect(shown('Dear Anna, the repair costs 1.250 EUR today and')).toEqual({ at: 28, isForGood: true })
    expect(shown('Dear Anna, the repair costs 1,250 CHF today and')).toBeNull()
  })
  test('whatever was shown before is never taken back', () => {
    const whole = 'Dear Anna, your technician comes on 04/03/2027 at 10:00. The repair costs EUR 1.250, and the parcel weighs 3 kg.'
    let least = Infinity
    for (let end = 1; end <= whole.length; end++) {
      const waits = shown(whole.slice(0, end))
      if (waits?.isForGood) least = Math.min(least, waits.at)
      else expect(waits === null || waits.at <= end).toBeTrue()
    }
    expect(least).toBe(36)
  })
})

test('a form, a template and what is quoted below the letter', () => {
  const read = [VISIT, REPAIR, 'Please not before 28/03/2027.']
  const given = new Given(['', ...read], read)
  expect(otherwiseOfTexts([{ path: '/day', text: '04/03/2027' }, { path: '/amount', text: '1,250.00 EUR' }], given)).toEqual([])
  expect(otherwiseOfTexts([{ path: '/text', text: 'Dear {{name}}, we come on 04/03/2027 to you.', isTemplate: true }], given)).toEqual([])
  expect(otherwiseOfTexts([{ path: '/text', text: 'Dear Anna, thank you for your answer.\n\nOn 2 January 2027 Anna wrote:\n> We come on 04/03/2027 to you.' }], given)).toEqual([])
})

test('a long record costs next to nothing, and is read once', () => {
  const read = [found(Array.from({ length: 3000 }, (_, at) => ({ id: `L-${at}`, day: '2027-04-03', amount: `${at}.00`, currency: 'CHF', note: 'The lamp is broken since 3 April 2027' })))]
  const given = new Given(['You answer letters.', ...read], read)
  const text = 'Dear Anna, your technician comes on 04/03/2027, and the repair costs 1.250 EUR.'
  expect(otherwiseOfTexts([{ path: '/text', text }], given)).toHaveLength(2)
  const from = performance.now()
  for (let at = 0; at < 200; at++) otherwiseWaitsFrom(text, given)
  expect(performance.now() - from).toBeLessThan(1000)
})
