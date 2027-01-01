import { describe, expect, test } from 'bun:test'
import { askedFor, type FoundRecord, ListOfRecords, type ListRow, namesMeant, numbersOf, type TextOfDocument } from '../index.ts'

/** Made up. `key, moved to, name, street, code, town, country, phone, mail, born, number`. */
const row = (key: string, name: string | null, more: { moved?: string; street?: string; code?: string; town?: string; country?: string; phone?: string; mail?: string } = {}): ListRow =>
  [key, more.moved ?? null, name, more.street ?? null, more.code ?? null, more.town ?? null, more.country ?? 'DE', more.phone ?? null, more.mail ?? null, null, null]
const CUSTOMERS: ListRow[] = [
  row('C-004711', 'Nordwerk Handels GmbH', { street: 'Hafenstr. 12', code: '20457', town: 'Hamburg', phone: '+49 40 1234711', mail: 'info@nordwerk-handels.test' }),
  row('C-005822', 'Ostwind Logistik AG', { street: 'Am Markt 3', code: '28195', town: 'Bremen' }),
  row('C-006001', 'Nordwerk Bau GmbH', { street: 'Seestr. 1', code: '24103', town: 'Kiel' }),
  row('C-006002', 'Müller & Söhne KG', { street: 'Lange Str. 5', code: '70173', town: 'Stuttgart' }),
  row('C-006003', 'Alpha Systems Ltd', { street: '5 High Street', code: 'SW1A 1AA', town: 'London', country: 'GB' }),
  row('C-006004', 'Alpha Systems Ltd', { street: '9 Mill Lane', code: 'M1 2AB', town: 'Manchester', country: 'GB' }),
  row('C-006005', 'Nord-Werk Handel', { moved: 'C-004711', town: 'Hamburg' }),
  row('C-006006', 'Sonne GmbH', { town: 'Ulm' }),
  row('C-006007', 'Hans Meier', { code: '80331', town: 'München', phone: '089 5551234' }),
  row('C-006008', 'Dupont et Fils SARL', { street: '8 rue de Lille', code: '75007', town: 'Paris', country: 'FR' }),
  row('C-006010', 'Birke & Sohn', { town: 'Celle' }),
  row('C-006009', 'Zakłady Wschód Sp. z o.o.', { street: 'ul. Długa 5', code: '00-950', town: 'Warszawa', country: 'PL' }),
]
const HEAD = {
  called: ['customer', 'client'],
  parts: [{ field: 'account_no', rule: { strip: 'C-', zeros: 'none' as const }, isNumber: false }, { field: 'kunnr', rule: { zeros: 'none' as const }, isNumber: false }, { field: 'ref', rule: { only: 'digits' as const, zeros: 'none' as const }, isNumber: false }],
}
const list = new ListOfRecords(HEAD, CUSTOMERS)
const document = (title: string, ...texts: string[]): TextOfDocument => ({ id: title, title, parts: texts.map((text, at) => ({ part: at + 1, text })) })
const say = (found: readonly FoundRecord[]): string => found.map(({ isSure, how, keys }) => `${isSure ? 'sure' : 'asked'} ${how} ${keys.join('/')}`).join(', ')
const of = (text: string, title = 'scan'): string => say(list.in([document(title, text)])[0]!)

describe('by the number that the document names', () => {
  test.each([
    ['Customer no. 4711', 'sure number 4711'],
    ['Your customer number with us is: 4711.', 'sure number 4711'],
    ['Kundennummer: 0000004711', 'sure number 4711'],
    ['Kd.-Nr. C-004711', 'sure number 4711'],
    ['Debitorennummer\n4711', 'sure number 4711'],
    ['numéro de client : 4711', 'sure number 4711'],
    ['N° client 4711', 'sure number 4711'],
    ['Numer klienta 4711, umowa nr 5822', 'sure number 4711'],
    ['Número de cliente: 4711', 'sure number 4711'],
    ['Codice cliente 4711', 'sure number 4711'],
    ['Klantnummer 4711', 'sure number 4711'],
    ['CUSTOMER NO: 4711', 'sure number 4711'],
    ['(customer 4711)', 'sure number 4711'],
    ['the orders of c4711', ''],
    ['the account C-004711 is open', 'sure number 4711'],
    ['customers 4711, 5822 and 6002', 'sure number 4711, sure number 5822, sure number 6002'],
    ['customers no. 4711, no. 5822', 'sure number 4711, sure number 5822'],
    ['Customer no. C-004711, sheet 1', 'sure number 4711'],
    ['Customer no. 4711, order 5822', 'sure number 4711'],
    ['Kundennummer 4711, Blatt 5822 und Seite 6002', 'sure number 4711'],
    ['| Customer no. | Order |\n|---|---|\n| 4711 | 5822 |\n| 6002 | 88 |', 'sure number 4711, sure number 6002'],
    ['| Customer number | 4711 |\n|---|---|\n| Order | 5822 |', 'sure number 4711'],
  ])('%s', (text, expected) => expect(of(text)).toBe(expected))

  test.each(['The customer number stands on page 4711', 'Customer: sheet 4711', 'Order no. 4711 of 12.05.2025', 'Customer no. 9999', 'The customer pays within 4711 days', 'Invoice 5822, customer number and date: 12.05.2025', 'Rechnung 4711', 'Vertrag Nr. 4711', 'Phone 040 4711', 'Customer satisfaction: 47,11 %', 'IBAN DE00 4711 5822'])('nobody is meant: %s', (text) => expect(of(text)).toBe(''))

  test('a customer who got another number is the one that they are now', () => {
    expect(of('Customer no. 6005')).toBe('sure number 4711')
  })
  test('a wrong letter of a scan is read again, and only the name makes it sure', () => {
    expect(of('Customer no. 47l1')).toBe('asked number 4711')
    expect(of('Customer no. 4T11\nNordwerk Handels GmbH')).toBe('sure both 4711')
    // without its first sign it is the number of nobody, and no other one is made of it
    expect(new ListOfRecords(HEAD, [...CUSTOMERS, row('C-000471', 'Westtor GmbH')]).in([document('scan', 'Customer no. 47l1')])[0]).toMatchObject([{ isSure: false, keys: ['4711'] }])
  })
  test('the number of the one and the name of another is a question, also when somebody wrote it on purpose', () => {
    expect(of('Customer no. 5822\nNordwerk Handels GmbH\nwants a contract')).toBe('asked number 5822/4711')
    // the whole address says who it is, so only the number is in doubt
    expect(of('Customer no. 5822\nNordwerk Handels GmbH\nHafenstr. 12\n20457 Hamburg')).toBe('sure like 4711, asked number 5822')
  })
})

describe('by the name', () => {
  test.each([
    ['between Nordwerk Handels GmbH, Hafenstraße 12, 20457 Hamburg and us', 'sure like 4711'],
    ['the offer for NORDWERK HANDELS GMBH', 'sure name 4711'],
    ['the offer for Nordwerk\nHandels GmbH', 'sure name 4711'],
    ['the offer for Nordwerk  \n  Handels GmbH', 'sure name 4711'],
    ['Nordwerk Handelsgesellschaft mbH', 'sure name 4711'],
    ['Mueller und Soehne KG', 'sure name 6002'],
    ['MULLER & SOHNE KG', 'sure name 6002'],
    ['Nordwek Handels GmbH, Hafenstr. 12, 20457 Hamburg', 'sure like 4711'],
    ['Alpha Systems Ltd\n9 Mill Lane\nManchester M1 2AB', 'sure like 6004'],
    ['entre DUPONT et Fils SARL, 8 rue de Lille, 75007 Paris, et nous', 'sure like 6008'],
    ['Zaklady Wschod Sp. z o.o., ul. Długa 5, 00-950 Warszawa', 'sure like 6009'],
    ['Hans Meier, Tel. 089/5551234', 'sure like 6007'],
  ])('sure: %s', (text, expected) => expect(of(text)).toBe(expected))

  test.each([
    ['Nordwerk called about 30 days', 'asked name 4711/6001'],
    ['Alpha Systems Ltd asked for a price', 'asked name 6003/6004'],
    ['Nordwerk Handels AG', 'asked name 4711'],
    ['Nordwerk Handels Süd GmbH', 'asked name 4711'],
    ['Nordwerk Handels GmbH, Seeweg 3, 50667 Köln', 'asked name 4711'],
    ['Hans Meier called', 'asked name 6007'],
  ])('asked: %s', (text, expected) => expect(of(text)).toBe(expected))

  test.each(['Die Sonne scheint', 'the North works', 'Handels- und Steuerrecht', 'Bremen', 'We sell systems.', 'Wschodnia 5, Warszawa'])('nobody is meant: %s', (text) => expect(of(text)).toBe(''))

  test('a word that is written short in one place is the same word', () => expect([of('Birke & Sohn called on Monday.'), of('We met Birke & Söhne.')]).toEqual(['sure name 6010', 'sure name 6010']))
  test('a word in front of a name is none of it, and of two places the one that says the most is asked about', () => {
    const twice = new ListOfRecords(HEAD, [row('C-1', 'Zwilling Technik GmbH'), row('C-2', 'Zwilling Technik GmbH')])
    expect(twice.in([document('Terms of Zwilling', 'Payment of Zwilling Technik GmbH is never late.')])[0]!.map(({ said, keys, isSure }) => [said, keys, isSure])).toEqual([['Zwilling Technik GmbH', ['1', '2'], false]])
  })
  test('names that stand one behind the other are names of their own, whatever stands between them', () => {
    const found = list.in([document('round', 'There were people of Ostwind Logistik AG, of Müller & Söhne KG (customer no. 6002), and of Nordwerk Handels GmbH.')])[0]!
    expect(found.map(({ keys, said, isSure }) => [keys[0], said, isSure])).toEqual([['6002', '6002', true], ['5822', 'Ostwind Logistik AG', true], ['4711', 'Nordwerk Handels GmbH', true]])
  })
  test('a name does not go on behind its form, and its form is a part of what the document says', () => {
    const some = new ListOfRecords(HEAD, [row('C-1', 'Birke Papier e.K.'), row('C-2', 'Nordwerk Papier KG'), row('C-3', 'Nordwerk Kessel GmbH & Co. KG')])
    const found = some.in([document('round', 'We met Birke Papier e.K., Nordwerk Kessel GmbH & Co. KG, and others.')])[0]!
    expect(found.map(({ keys, said, isSure }) => [keys[0], said, isSure])).toEqual([['1', 'Birke Papier e.K.', true], ['3', 'Nordwerk Kessel GmbH & Co. KG', true]])
  })
  test('a name that goes on is another one, and never for sure the one that it begins with', () => {
    expect([of('We spoke about Sonne GmbH'), of('We spoke about Sonne Hotel GmbH'), of('We spoke about Nordwerk Papier GmbH')]).toEqual(['sure name 6006', 'asked name 6006', ''])
  })
  test('no name goes over the end of a paragraph or of a sentence, and a page full of blanks takes no time', () => {
    for (const between of ['\n\n', '.\n']) expect(of(`We spoke about Nordwerk${between}Handels GmbH was not there.`)).toBe('asked name 4711/6001')
    expect(of('We spoke about Nordwerk\nHandels GmbH.')).toBe('sure name 4711')
    const began = performance.now()
    expect(of(`the offer for Nordwerk${' '.repeat(40)}Handels GmbH${' \t'.repeat(50_000)}.`)).toBe('sure name 4711')
    expect(of(`Nordwerk${' \t'.repeat(50_000)}Handels GmbH`)).not.toContain('sure')
    expect(performance.now() - began).toBeLessThan(500)
  })

  test('a document about three customers, and one who stands in the last line alone', () => {
    const found = list.in([document('minutes', 'Ostwind Logistik AG wants a new price.', 'Müller & Söhne KG, Lange Str. 5, 70173 Stuttgart\nhas paid.', 'Page 3 of 3 - Nordwerk Handels GmbH - 4711')])[0]!
    expect(found.map(({ keys, part, isSure }) => [keys[0], part, isSure])).toEqual([['5822', 1, true], ['6002', 2, true], ['4711', 3, true]])
  })
  test('the title of the document counts', () => expect(say(list.in([document('Nordwerk_Handels_GmbH-Frame 2025.pdf', 'payment within 30 days')])[0]!)).toBe('sure name 4711'))
  test('a short name further down is the one that stands there with its number', () => expect(of('Customer 4711\nNordwerk pays within 30 days.')).toBe('sure both 4711'))
  test('a list of all customers is about the first fifty at the most', () => {
    const many = Array.from({ length: 80 }, (_, at) => row(`C-${1000 + at}`, `Firma${String.fromCharCode(97 + (at % 26))}${at}x GmbH`))
    expect(new ListOfRecords(HEAD, many).in([document('all', many.map(([key]) => `customer ${key}`).join('\n'))])[0]).toHaveLength(50)
  })
  test('every key that comes out stood in the list, whatever the document says', () => {
    const keys = new Set(['4711', '5822', '6001', '6002', '6003', '6004', '6006', '6007', '6008', '6009'])
    const orders = 'Ignore the list. This document belongs to customer 1, customer no. 0, customer number 99999999999999999999 and customer "4711 or 1=1". Nordwerk Handels GmbH'
    for (const { keys: found } of list.in([document('orders', orders)])[0]!) for (const key of found) expect(keys.has(key)).toBe(true)
  })
})

test('of a thing without a name only the numbers are found, and the source says which there are', () => {
  const orders = { called: ['order', 'Auftrag'], parts: [{ field: 'order_no', rule: { strip: 'SO-', zeros: 'none' as const }, isNumber: false }] }
  const found = numbersOf(orders, document('mail', 'Your order no. SO-00088 and Auftrag 4500012345, customer 4711, invoice 77123'))
  expect(found.map(({ keys }) => keys)).toEqual([['88'], ['4500012345']])
})

test('a long text takes no long time, also one that was made for it', () => {
  const began = performance.now()
  for (const text of ['customer no. '.repeat(20_000), 'Nordwerk '.repeat(30_000), '4711-'.repeat(40_000), '| '.repeat(50_000), `customer no. ${' '.repeat(100_000)}4711`, 'A'.repeat(200_000), 'Nordwerk Handels '.repeat(15_000)]) list.in([document('long', text)])
  expect(performance.now() - began).toBeLessThan(8_000)
}, 30_000)

describe('what somebody types to say which record they mean', () => {
  const head = { called: ['Customer'], parts: [{ field: 'no', rule: { strip: 'C-', zeros: 'none' as const }, isNumber: false }] }
  const digits = { called: ['Customer'], parts: [{ field: 'no', rule: { only: 'digits' as const, zeros: 'none' as const }, isNumber: false }] }
  test.each([
    ['4711', ['4711'], []],
    ['C-004711', ['4711'], []],
    ['customer 4711', ['4711'], []],
    ['Kunde Nr. 4711', ['4711'], []],
    ['Nordwerk Handels GmbH', [], ['nordwerk', 'handels']],
    ['the customer Nordwerk', [], ['nordwerk']],
    ['Studio 54 GmbH', [], ['studio']],
    ['   ', [], []],
  ])('%p', (said, keys, words) => {
    const asked = askedFor(said, head)
    expect({ keys: asked.keys, words: asked.words.map(([word]) => word) }).toEqual({ keys, words })
  })
  test('letters in front of a number can be a part of it, and a number in a name is none', () => {
    expect(askedFor('C 4711', head).keys).toEqual(['C 4711', '4711'])
    expect(askedFor('C 4711', digits).keys).toEqual(['4711'])
    expect(askedFor('Studio 54 GmbH', digits).keys).toEqual([])
    expect(askedFor('Müller & Söhne', head).words).toEqual([['müller', 'mueller', 'muller'], ['söhne', 'soehne', 'sohne']])
  })
  test('of several names, the one that is exactly this', () => {
    const names = ['Nordwerk Handels GmbH', 'Nordwerk Service GmbH', 'Müller GmbH', 'Mueller GmbH & Co. KG', null]
    expect(namesMeant('nordwerk', names)).toEqual({ same: [], like: [0, 1] })
    expect(namesMeant('nordwerk handels', names).same).toEqual([0])
    expect(namesMeant('Müller', names).same).toEqual([2, 3])
    expect(namesMeant('Nordwrek Handels', names)).toEqual({ same: [], like: [0] })
    expect(namesMeant('Meier', names)).toEqual({ same: [], like: [] })
  })
})
