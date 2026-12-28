import { afterAll, describe, expect, test } from 'bun:test'
import { type MeaningFinder, processMeaningFinder } from '../../content-checks/index.ts'
import type { Json } from '../../contracts/index.ts'
import { NotLookedAt, strictFinder } from '../finder.ts'
import { madeUp, partsOf } from '../marks.ts'
import { CaseReplacer, type Known, type ReplacerOptions } from '../replace.ts'
import { caseNumber, KINDS_IN_CASES, stillThere } from './cases.ts'

const meanings = processMeaningFinder()
afterAll(() => meanings.close())
const NONE: ReadonlySet<string> = new Set()

const replacer = (options: Partial<ReplacerOptions> = {}, inPackage = NONE): CaseReplacer =>
  new CaseReplacer({ find: strictFinder({ own: [], readable: [] }, meanings), isInPackage: (value) => inPackage.has(value), days: -364, order: 'day_first', near: { y: 2026, m: 11, d: 3 }, ...options })

async function replaced<T extends Json>(value: T, { known, inPackage, ...options }: Partial<ReplacerOptions> & { known?: Known[]; inPackage?: ReadonlySet<string> } = {}): Promise<T> {
  const one = replacer(options, inPackage)
  return madeUp(await one.replace(value, known), one.pieces) as T
}

describe('two hundred made-up cases with twelve kinds of personal data', () => {
  test('nothing real is left in any of them, in no spelling', async () => {
    const left: string[] = []
    const kinds = new Set<string>()
    for (let seed = 0; seed < 200; seed++) {
      const { value, real } = caseNumber(seed)
      for (const { kind } of real) kinds.add(kind)
      // the looker finds each of them before, or it says nothing afterwards
      expect(new Set(stillThere(value, real).map((found) => found.split(' ')[0]))).toEqual(new Set(KINDS_IN_CASES))
      left.push(...stillThere(await replaced(value), real).map((found) => `case ${seed}: ${found}`))
    }
    expect(left).toEqual([])
    expect(kinds.size).toBe(12)
  }, 120_000)
})

describe('the same value has the same made-up one', () => {
  test('a name in every spelling, in fields, texts, files and mailboxes', async () => {
    const out = await replaced({
      from: 'Petra Müllerschön <petra.muellerschoen@mailhaus.test>',
      letter: 'Mein Name ist Petra Müllerschön. MÜLLERSCHÖN, PETRA. Herzliche Grüße, P. Müllerschön',
      system: { first_name: 'Petra', last_name: 'Muellerschoen', user: 'pmuellerschoen' },
      note: 'Frau Müllerschön hat angerufen; Petras Rechnung liegt bei. M&uuml;llersch&ouml;n',
      file: 'RechnungMüllerschön.pdf',
    })
    expect(out).toEqual({
      from: 'Ada Muster <ada.muster@example.test>',
      letter: 'Mein Name ist Ada Muster. MUSTER, ADA. Herzliche Grüße, A. Muster',
      system: { first_name: 'Ada', last_name: 'Muster', user: 'amuster' },
      note: 'Frau Muster hat angerufen; Adas Rechnung liegt bei. Muster',
      file: 'RechnungMuster.pdf',
    })
  })

  test('two people of one family keep one family name, and others have another', async () => {
    const out = await replaced({ text: 'Petra Haferkamp und Uwe Haferkamp haben Frau Rautenberg geschrieben.' })
    const [petra, uwe, clerk] = /^(.+) und (.+) haben Frau (.+) geschrieben\.$/.exec(out.text)!.slice(1)
    expect(petra!.split(' ')[1]).toBe(uwe!.split(' ')[1]!)
    expect(petra!.split(' ')[0]).not.toBe(uwe!.split(' ')[0]!)
    expect(clerk).not.toBe(petra!.split(' ')[1]!)
    expect(out.text).not.toMatch(/Petra|Uwe|Haferkamp|Rautenberg/)
  })

  test('a phone with and without its country, and an account with and without blanks', async () => {
    const out = await replaced({ a: 'Tel. +49 171 5550417', b: 'Telefon: 0171/555-0417', c: 'Phone 0049 171 5550417', d: { iban: 'DE89370400440532013000' }, e: 'IBAN DE89 3704 0044 0532 0130 00' })
    const last = (text: string) => text.replace(/\D/g, '').slice(-9)
    expect(last(out.b)).toBe(last(out.a))
    expect(last(out.c)).toBe(last(out.a))
    expect(out.b).toMatch(/^Telefon: 0\d{3}\/\d{3}-\d{4}$/)
    expect(out.e.replaceAll(' ', '')).toBe(`IBAN${out.d.iban}`)
    expect(JSON.stringify(out)).not.toMatch(/5550417|37040044/)
  })

  test('the number of a customer in fields, in a text and as a number', async () => {
    const out = await replaced({ customer_id: 'KD-448211', text: 'KD-448211 hat Bestellung 7264726 storniert', order: { orderId: 7_264_726, lines: 2 }, url: 'https://shop.example.test/orders/7264726?customer=kd-448211' })
    expect(out.customer_id).toMatch(/^KD-\d{6}$/)
    expect(out.text).toBe(`${out.customer_id} hat Bestellung ${out.order.orderId} storniert`)
    expect(typeof out.order.orderId).toBe('number')
    expect(out.order.lines).toBe(2)
    expect(out.url).toBe(`https://shop.example.test/orders/${out.order.orderId}?customer=${out.customer_id.toLowerCase()}`)
  })

  test('what a person types later, after the state was stored', async () => {
    const first = replacer()
    await first.replace({ letter: 'Ich bin Petra Haferkamp, meine IBAN ist DE89 3704 0044 0532 0130 00.' })
    const again = replacer(JSON.parse(JSON.stringify(first.state)))
    expect(again.pieces).toEqual(first.pieces)
    const out = madeUp(await again.replace('Haferkamp should get the money back to DE89370400440532013000, and Olga Rautenberg not.'), again.pieces) as string
    expect(out).toStartWith('Muster should get the money back to DE')
    expect(out).not.toMatch(/Haferkamp|3704|Rautenberg|Olga/)
    // a new person is another one
    expect(out).toEndWith('Ben Beispiel not.')
  })
})

describe('what stays', () => {
  test('texts without anybody, amounts, codes, names of fields and what the package says itself', async () => {
    const value = { status: 'open', total: 1299.9, currency: 'EUR', article: { id: 'A-4711', name: 'Lamp, black' }, reason: 'The lamp arrived broken.', lines: [{ sku: 'LX-2201', quantity: 3 }], ok: true, none: null, step: 'read-order' }
    expect(await replaced(value)).toEqual(value)
  })

  test('things with a name, and the words that the package uses for them', async () => {
    const value = { product: { name: 'Lamp, black' }, text: 'The lamp arrived broken, check lamp and cable', buyer: { last_name: 'Lamp', first_name: 'Olga' } }
    const one = replacer({ isWordOfPackage: (word) => word === 'lamp' })
    expect(madeUp(await one.replace(value), one.pieces)).toEqual({ ...value, buyer: { last_name: 'Muster', first_name: 'Ada' } })
  })

  test('a value that stands in the package, such as the address of the company', async () => {
    const inPackage = new Set(['service@acme.test', 'K-0815'])
    const out = await replaced({ to: 'service@acme.test', customerNo: 'K-0815', from: 'olga.rautenberg@mailhaus.test' }, { inPackage })
    expect(out).toMatchObject({ to: 'service@acme.test', customerNo: 'K-0815' })
    expect(out.from).not.toContain('rautenberg')
  })

  test('a secret is left out also when the package has it', async () => {
    const out = await replaced({ text: 'postgres://app:hunter2x@db.internal/crm', note: 'my password is tulip-9, please', login: { pin: 4711, api_key: 'abc' }, help: 'the password is wrong' }, { inPackage: new Set(['hunter2x']) })
    expect(out).toEqual({ text: 'postgres://app:(key left out 1)@db.internal/crm', note: 'my password is (key left out 2), please', login: { pin: '(key left out 3)', api_key: '(key left out 4)' }, help: 'the password is wrong' } as never)
  })

  test('a mark that somebody wrote into a letter is a character like any other', async () => {
    expect<string>(await replaced('\uE0000\uE001 and \uE0007\uE001')).toBe('\uFFFD0\uFFFD and \uFFFD7\uFFFD')
  })
})

describe('kinds', () => {
  test.each([
    ['card', 'Card 4111 1111 1111 1111', /^Card 4\d{3} \d{4} \d{4} \d{4}$/],
    ['ssn', 'My SSN is 536-22-8145', /^My SSN is \d{3}-\d{2}-\d{4}$/],
    ['ip', 'Login from 84.17.52.9', /^Login from 192\.0\.2\.1$/],
    ['mac', 'Device 3C:22:FB:1A:9D:4E', /^Device 00:00:5e:00:53:01$/i],
  ])('%s', async (_, text, like) => {
    const out = await replaced(text)
    expect(out).toMatch(like)
    expect(out).not.toBe(text)
  })

  test('the id of a system in its own form', async () => {
    const out = await replaced({ customerId: '3f8a2c1e-9b7d-4e21-8c55-0a1b2c3d4e5f' })
    expect(out.customerId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/)
    expect(out.customerId).not.toContain('3f8a')
  })

  test('a birthday moves also when the other dates have no room', async () => {
    const out = await replaced({ text: 'geboren am 14.03.1971, Rechnung vom 03.11.2026' }, { days: null })
    expect(out.text).toBe('geboren am 15.03.1970, Rechnung vom 03.11.2026')
  })

  test('names that are words too go only with a capital', async () => {
    const out = await replaced({ customer: { last_name: 'Klein', first_name: 'Rose' }, text: 'Herr Klein sagt, das Paket war zu klein. A rose for Rose.' })
    expect(out.text).toContain('das Paket war zu klein')
    expect(out.text).not.toMatch(/Klein|Rose\b/)
    expect(out.text).toContain('A rose for')
  })
})

describe('by hand', () => {
  test('what was marked goes in every place, and other spellings of it too', async () => {
    const one = replacer()
    const marked = await one.replace({ a: 'Project Bluebird begins on Monday.', b: ['bluebird and project bluebird'] })
    const { value, isThere } = one.byHand(marked, 'Bluebird')
    expect(isThere).toBe(true)
    expect(JSON.stringify(madeUp(value, one.pieces))).not.toMatch(/bluebird/i)
    expect(one.byHand(value, 'Bluebird').isThere).toBe(false)
    expect(one.byHand(value, '  ').isThere).toBe(false)
  })
  test('a number keeps its form', async () => {
    const one = replacer()
    const { value } = one.byHand(await one.replace({ a: 'Zeichen AB-77/3', b: 'AB-77/3' }), 'AB-77/3')
    const out = madeUp(value, one.pieces) as { a: string; b: string }
    expect(out.b).toMatch(/^[A-Z]{2}-\d\d\/\d$/)
    expect(out.a).toBe(`Zeichen ${out.b}`)
    expect(out.b).not.toBe('AB-77/3')
  })
})

test('the marks say where something was replaced and what it was', async () => {
  const one = replacer()
  const text = (await one.replace('Ich bin Petra Haferkamp. Danke.')) as string
  expect(partsOf(text)).toEqual(['Ich bin ', 0, '. Danke.'])
  expect(one.pieces[0]).toEqual({ kind: 'name', real: 'Petra Haferkamp', made: 'Ada Muster' })
})

test('a text that nobody could look through is not given out', async () => {
  const away: MeaningFinder = { find: () => Promise.reject(new Error('away')), close: () => {} } as unknown as MeaningFinder
  await expect(replacer({ find: strictFinder({ own: [], readable: [] }, away) }).replace('Petra Haferkamp')).rejects.toThrow()
  let deep: Json = 'Petra Haferkamp'
  for (let n = 0; n < 205; n++) deep = [deep]
  await expect(replacer().replace(deep)).rejects.toBeInstanceOf(NotLookedAt)
})
