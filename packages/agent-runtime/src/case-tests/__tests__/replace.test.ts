import { afterAll, describe, expect, test } from 'bun:test'
import { type MeaningFinder, processMeaningFinder } from '../../content-checks/index.ts'
import type { Json } from '../../contracts/index.ts'
import { parseContentPolicy } from '../../content-checks/index.ts'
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

  test('a family name that reads like a thing: the address says that it is somebody, and so does the end of a letter', async () => {
    const out = await replaced({
      letter: 'By when is my invoice due? Greetings, Petra Geld, petra.geld84@mailhaus.test',
      note: 'Geld, Petra hat angerufen. Petra Geld wartet.',
      end: 'Wann ist die Rechnung fällig?\n\nMit freundlichen Grüßen\nUwe Rechnung',
      desk: 'uwe.service@mailhaus.test',
      money: 'Das Geld ist da. The order is paid.',
    }, { days: 0 })
    expect(out.letter).toBe('By when is my invoice due? Greetings, Ada Muster, ada.muster84@example.test')
    expect(out.note).toBe('Muster, Ada hat angerufen. Ada Muster wartet.')
    expect(out.end).toMatch(/Grüßen\nBen Beispiel$/)
    // the word for a desk stays, and nobody makes a name of it
    expect(out.desk).toBe('ben.service@example.test')
    expect(out.money).toEndWith('The order is paid.')
    // only the address names the family
    expect((await replaced({ text: 'Petra hat angerufen.', from: 'petra.geld@mailhaus.test' })).from).toBe('ada.muster@example.test')
  })

  test('two people of one family keep one family name, and others have another', async () => {
    const out = await replaced({ text: 'Petra Haferkamp und Uwe Haferkamp haben Frau Rautenberg geschrieben.' })
    const [petra, uwe, clerk] = /^(.+) und (.+) haben Frau (.+) geschrieben\.$/.exec(out.text)!.slice(1)
    expect(petra!.split(' ')[1]).toBe(uwe!.split(' ')[1]!)
    expect(petra!.split(' ')[0]).not.toBe(uwe!.split(' ')[0]!)
    expect(clerk).not.toBe(petra!.split(' ')[1]!)
    expect(out.text).not.toMatch(/Petra|Uwe|Haferkamp|Rautenberg/)
  })

  test('a phone that neither says so nor has its country, but no date, amount or number of the package', async () => {
    const out = await replaced({
      calls: 'Sie rief an, 0170 5550417. Büro (030) 555-0417 oder 030/5550417, privat 07911555041, im Notfall 0049 170 5550417.',
      system: { phone: '01705550417' },
      others: 'Am 03-12-2025, 08 12 2025 und 04/11/2025 um 09:30 bis 10:00 kamen 0,25 kg, 0.125 m, 007 und 0800 5550000 an.',
    }, { days: 0, inPackage: new Set(['0800 5550000']) })
    for (const real of ['5550417', '555-0417', '7911555041']) expect([real, JSON.stringify(out).includes(real)]).toEqual([real, false])
    const [, mobile, office, slash, home, abroad] = /an, (.+)\. Büro (.+) oder (.+), privat (.+), im Notfall (.+)\.$/.exec(out.calls)!
    const digits = (text: string) => text.replace(/\D/g, '')
    expect(digits(slash!)).toBe(digits(office!))
    expect(digits(abroad!).slice(-10)).toBe(digits(mobile!).slice(-10))
    expect(out.system.phone).toBe(digits(mobile!))
    expect(home).toMatch(/^0\d{10}$/)
    expect(out.others).toBe('Am 03-12-2025, 08 12 2025 und 04/11/2025 um 09:30 bis 10:00 kamen 0,25 kg, 0.125 m, 007 und 0800 5550000 an.')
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

test('times and ages stay, because a test has to say the same as the case, and links and numbers of devices go where the area asks for them (GRD-7)', async () => {
  const text: string = 'On 3 May 2026 at 10:30 the visitor, 42 years old, read https://shop.example/u/zorvath?tab=1 on the phone with the IMEI 490154203237518.'
  const asked = parseContentPolicy({ places: { to_model: { link: 'hide', device_number: 'note', time: 'hide', age: 'hide', date: 'hide' } } })
  const of = (policy: Parameters<typeof strictFinder>[0]) => replaced(text, { find: strictFinder(policy, meanings) })
  expect(await of({ own: [], readable: [] })).toBe(text.replace('3 May 2026', '4 May 2025'))
  const all = await of(asked)
  expect(all).toStartWith('On 4 May 2025 at 10:30 the visitor, 42 years old, read https://example.test/')
  expect(all).not.toMatch(/zorvath|490154203237518/)
  // where only the person in a link is hidden, the rest of it stays
  expect(await of({ ...asked, hiddenAs: { date: 'whole', link: 'person' } })).toMatch(/read https:\/\/shop\.example\/u\/(?!zorvath)[^/?]+\?tab=1 on/)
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

describe('numbers', () => {
  test('stay in their order, because a workflow takes the letters after the last one', async () => {
    const out = await replaced({ lastLetterNo: 107, letters: [{ letterNo: 109 }, { letterNo: 108 }, { letterNo: 107 }, { letterNo: 110 }], note: 'letter 108 came twice' })
    const [a, b, c, d] = out.letters.map(({ letterNo }) => letterNo) as [number, number, number, number]
    expect([out.lastLetterNo === c, c < b, b < a, a < d]).toEqual([true, true, true, true])
    expect(out.note).toBe(`letter ${b} came twice`)
    expect([a, b, c, d].filter((one) => one >= 107 && one <= 110)).toEqual([])
  })

  test('short ones with letters are the same everywhere, and no two become one', async () => {
    const ids = Array.from({ length: 24 }, (_, index) => `inv-${index + 1}`)
    const out = await replaced({ items: ids.map((id) => ({ id })), letter: ids.map((id) => `Look at ${id}.`).join(' ') })
    const made = out.items.map(({ id }) => id)
    expect(new Set(made).size).toBe(24)
    expect(made.filter((one, index) => one === ids[index] || !/^inv-\d+$/.test(one))).toEqual([])
    expect(out.letter).toBe(made.map((id) => `Look at ${id}.`).join(' '))
  })

  test('the letters of a number stay when they say what it is, and go when they say whose', async () => {
    const out = await replaced({ letterId: 'letter-88231', customerId: 'haferkamp-88231', caseRef: 'klein-77', name: 'Petra Klein' })
    expect(out.letterId).toMatch(/^letter-\d{5}$/)
    expect(JSON.stringify(out)).not.toMatch(/haferkamp|klein|88231/i)
  })

  test('also in front of a number that has letters in itself: a system can ask for them', async () => {
    const out = await replaced({ invoiceId: 'INV-68fdf922', orderId: 'ORD/ab12cd34ef', customerId: 'klein-68fdf922', name: 'Petra Klein' }) as Record<string, string>
    expect(out.invoiceId).toMatch(/^INV-[0-9a-z]{8}$/)
    expect(out.orderId).toMatch(/^ORD\/[0-9a-z]{10}$/)
    expect(JSON.stringify(out)).not.toMatch(/fdf|klein/i)
  })
  test('one that only the letter names goes when it looks like those of the fields, or like one with the word in front', async () => {
    const value = { customer_id: 'cus-1003', invoices: [{ id: 'inv-1007' }, { id: 'INV/2026/0044' }, { id: 'RE-68fdf922' }], letter: 'The lamp of inv-1012 is broken, and INV/2026/0051 and re-91ab44c0 too (see Inv-1012.pdf). It goes with cus-2047, and with my order KD-4711. KD-5822 came. INV 1012, inv1012!' }
    const out = await replaced(value)
    expect(out.letter).not.toMatch(/1012|0051|91ab44c0|2047|4711|5822/i)
    expect(out.letter).toMatch(/^The lamp of inv-\d{4} is broken, and INV\/\d{4}\/\d{4} and re-[0-9a-z]{8} too \(see Inv-\d{4}\.pdf\)\. It goes with cus-\d{4}, and with my order KD-\d{4}\. KD-\d{4} came\. INV \d{4}, inv\d{4}!$/)
    // the same number twice is the same one, and none of them is one of a field
    const [first, second] = [...out.letter.matchAll(/inv-(\d{4})/gi)].map(([, number]) => number)
    expect(first).toBe(second!)
    expect(out.letter).toEndWith(`INV ${first}, inv${first}!`)
    expect(out.invoices[0]!.id).not.toContain(first!)
    // also after the state was stored: somebody types what they still know
    const one = replacer()
    await one.replace({ customer_id: 'cus-1003' })
    const later = replacer(JSON.parse(JSON.stringify(one.state)))
    expect(madeUp(await later.typed('Ask cus-1077.'), later.pieces)).toMatch(/^Ask cus-(?!1077)\d{4}\.$/)
  })
  test('and one that looks in another way stays: an amount, a day, a type, a number of the package, a part of a word', async () => {
    const letter = 'A lamp LX-1012 for EUR 1012, inv-10, inv 10, linv-1012, inv-1012a, inv 101234 and inv-9001'
    expect((await replaced({ invoice_id: 'inv-1007', letter }, { inPackage: new Set(['inv-9001']) })).letter).toBe(letter)
  })
  test('an amount that somebody writes behind the word order says nothing about other amounts', async () => {
    const out = await replaced({ text: 'My order EUR 5000 came. I paid EUR 4800 and EUR4900, not EUR-5000. It has 2000 screws, box LX 2100 and LX 2200.', order_id: 'EUR-1003' })
    expect(out.text).toContain('I paid EUR 4800 and EUR4900')
    expect(out.text).toEndWith('It has 2000 screws, box LX 2100 and LX 2200.')
  })
  test('a customer with a short number is found where the word says so, and `47 pieces` stay', async () => {
    const out = await replaced({ customerNo: '47', text: 'Customer 47 wants 47 pieces. Kunden-Nr. 47!' })
    expect(out.customerNo).not.toBe('47')
    expect(out.text).toBe(`Customer ${out.customerNo} wants 47 pieces. Kunden-Nr. ${out.customerNo}!`)
  })
})

test('a small number that nothing says more of is a count and stays, and one of a customer or of this case does not', async () => {
  const out = await replaced({ points: [{ point: 'renewal', number: 24 }, { point: 'payment', number: 30 }], customers: [{ number: 47 }], order: { orderNo: 63 }, answer: { number: 63 }, letter: { number: 88231 } })
  expect(out.points).toEqual([{ point: 'renewal', number: 24 }, { point: 'payment', number: 30 }])
  expect([out.customers[0]!.number === 47, out.order.orderNo === 63, out.answer.number === out.order.orderNo, out.letter.number === 88231]).toEqual([false, false, true, false])
})

describe('what a person types who looks at the made-up case', () => {
  const real = { name: 'Petra Haferkamp', order: { orderNo: '7712034' }, letter: 'I wrote on 3 November 2026. Petra Haferkamp', phone: '+49 221 9930417' }
  const typed = async (text: string) => {
    const one = replacer()
    const seen = madeUp(await one.replace(real), one.pieces) as typeof real
    // a program that begins anew with what was kept
    const later = replacer(JSON.parse(JSON.stringify(one.state)) as typeof one.state)
    return { seen, out: madeUp(await later.typed(text.replace('{order}', seen.order.orderNo).replace('{phone}', seen.phone)), later.pieces) as string, order: seen.order.orderNo, phone: seen.phone }
  }

  test('names, numbers and dates of the made-up case stay as they are', async () => {
    const { out, order, phone } = await typed('Ada Muster should hear on 5 November 2025 that order {order} comes later. Call {phone}, Frau Muster is there.')
    expect(out).toBe(`Ada Muster should hear on 5 November 2025 that order ${order} comes later. Call ${phone}, Frau Muster is there.`)
  })

  test('and what they still know of the real one is replaced by the same', async () => {
    const { out, order } = await typed('Frau Haferkamp should hear on 3 November 2026 that order 7712034 comes later.')
    expect(out).toBe(`Frau Muster should hear on 4 November 2025 that order ${order} comes later.`)
  })

  test('also somebody whom the case does not name', async () => {
    const { out } = await typed('Uwe Rautenberg should have decided this. Mail him: uwe.rautenberg@mailhaus.test')
    expect(out).not.toMatch(/uwe|rautenberg|mailhaus/i)
  })
})

describe('a thing is no person', () => {
  test('`Lamp` as the whole description stays, and somebody in a longer one goes', async () => {
    expect(await replaced({ items: [{ description: 'Lamp' }, { description: 'Sofa for Petra Haferkamp' }] })).toEqual({ items: [{ description: 'Lamp' }, { description: 'Sofa for Ada Muster' }] })
  })
  test('the verb in front of a name is no part of it', async () => {
    expect(await replaced({ text: 'A laptop may cost up to 1500 euros. Ask Petra Haferkamp.' })).toEqual({ text: 'A laptop may cost up to 1500 euros. Ask Ada Muster.' })
  })
})
