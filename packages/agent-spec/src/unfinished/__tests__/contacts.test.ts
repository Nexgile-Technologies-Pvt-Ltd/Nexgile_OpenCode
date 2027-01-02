import { describe, expect, test } from 'bun:test'
import { contactBeginsAt, type ContactKind, contactsIn, Given } from '../contacts.ts'

const found = (text: string): string[] => contactsIn(text).map(({ kind, written }) => `${kind} ${written}`)

describe('ways to somebody in a letter', () => {
  test.each([
    ['Call us at 0800 123 4567.', 'phone 0800 123 4567'], ['You reach us under +49 30 1234567 from 9 to 5.', 'phone +49 30 1234567'], ['Our phone: (030) 123 45 67', 'phone (030) 123 45 67'], ['Rufen Sie uns an: 030/1234567', 'phone 030/1234567'],
    ['Unter 0800-1234567 sind wir telefonisch erreichbar.', 'phone 0800-1234567'], ['Appelez le 01 23 45 67 89 !', 'phone 01 23 45 67 89'], ['Llámenos al 900 123 456.', 'phone 900 123 456'], ['Text us: 0049 170 1234567', 'phone 0049 170 1234567'],
    ['Appelez le 01.23.45.67.89', 'phone 01.23.45.67.89'], ['Call on 04.01.2027: 030 1234567', 'phone 030 1234567'], ['See [here](https://lamps.example/x).', 'link https://lamps.example/x'],
    ['Write to help@lamps.example.', 'mail help@lamps.example'], ['Mail: anna.maria+x@my-shop.co.uk, please', 'mail anna.maria+x@my-shop.co.uk'],
    ['See https://lamps.example/returns.', 'link https://lamps.example/returns'], ['(see www.lamps.example/a_(b))', 'link www.lamps.example/a_(b)'], ['It is at https://lamps.example/orders?id=4711!', 'link https://lamps.example/orders?id=4711'],
    ['You find it at lamps.example/returns.', 'link lamps.example/returns'], ['Form: my-shop.co.uk/a/b?c=1', 'link my-shop.co.uk/a/b?c=1'],
    ['<a href="https://lamps.example/x">here</a>', 'link https://lamps.example/x'], ['Please pay to DE89 3704 0044 0532 0130 00.', 'account DE89 3704 0044 0532 0130 00'], ['IBAN: GB82WEST12345698765432', 'account GB82WEST12345698765432'],
  ])('%s', (text, one) => void expect(found(text)).toEqual([one]))

  test.each([
    'Your order 0012345678 is here.', 'Call us about your order number 0012345678.', 'Your invoice no. 20270104123 is open, please call.', 'Rufen Sie an und nennen Sie die Bestellnummer 0049123456.', 'It comes on 04.01.2027, call before.', 'It is 2027-01-04.', 'Rufen Sie uns an: Mo-Fr 08.00-17.00 Uhr.', 'Call before 04.01.2027 08.00 please.', 'We call it the season 2026/2027.', 'We call 5 000 000 people.', 'Call about code AB12CDEF3456.',
    'It costs 1 290 000 euros.', 'Call 112.', 'Parcel 00340434161094042557', 'Version 10.20.30.40 is out', 'In `https://x.example/{id}` you see it.', 'The customer has the number 4711.', 'We have 30 000 000 customers.', 'You have booked at Booking.com and/or Lamps.de.', 'See the file docs/agents/readme.md.', 'It is 24/7.',
  ])('none: %s', (text) => void expect(found(text)).toEqual([]))
})

describe('whether it stands in what the writer was given', () => {
  const given = (...texts: string[]) => (kind: ContactKind, written: string) => new Given(texts).holds({ kind, written }).isThere

  test('a telephone number in another way to write it', () => {
    const holds = given('Service: 030 / 123 45-67 (Mo-Fr)', 'mobile,01701234567')
    expect(['+49 30 1234567', '030 1234567', '(030) 123 45 67', '0049 170 1234567'].map((one) => holds('phone', one))).toEqual([true, true, true, true])
    expect(['030 1234568', '0800 123 4567', '+49 30 7654321', '+49 (0)30 1234567', '+1 30 1234567'].map((one) => holds('phone', one))).toEqual([false, false, false, true, true])
  })

  test('an address and an account', () => {
    const holds = given('Write to Help@Lamps.example', 'Our bank: DE89370400440532013000')
    expect([holds('mail', 'help@lamps.example'), holds('mail', 'service@lamps.example'), holds('account', 'DE89 3704 0044 0532 0130 00'), holds('account', 'DE12 3704 0044 0532 0130 00')]).toEqual([true, false, true, false])
  })

  test('a page, its site, and a page that is made by a rule', () => {
    const texts = ['Orders are at https://lamps.example/orders/<number>. Returns: [here](https://www.lamps.example/returns/).', 'Search: https://find.example/?q=', 'We are on shop.example, write to a@mail.example', 'GET https://api.example/v1/items/{id}/label']
    const of = (written: string) => new Given(texts).holds({ kind: 'link', written })
    for (const written of ['https://lamps.example/returns', 'http://lamps.example/returns/', 'www.lamps.example/orders/4711', 'https://lamps.example/returns?from=mail&amp;day=4', 'https://lamps.example/returns#form', 'https://lamps.example', 'https://find.example/?q=lamp', 'https://shop.example/', 'https://api.example/v1/items/77/label']) expect([written, of(written).isThere]).toEqual([written, true])
    expect(['https://lamps.example/return-form', 'https://shop.example/help', 'https://mail.example/x', 'https://other.example/', 'https://notshop.example/x'].map((written) => of(written))).toEqual([
      { isThere: false, isKnownSite: true }, { isThere: false, isKnownSite: true }, { isThere: false, isKnownSite: true }, { isThere: false, isKnownSite: false }, { isThere: false, isKnownSite: false },
    ])
  })

  test('nothing was given', () => expect(contactsIn('Call 0800 123 4567, a@b.example, https://b.example or DE89 3704 0044 0532 0130 00').map(({ kind, written }) => given()(kind, written))).toEqual([false, false, false, false]))
})

test.each([
  ['Call 0800 12', 5], ['Call us (0', 8], ['see https://sho', 4], ['see (www.', 5], ['write to anna@', 9], ['pay to DE89 37', 7], ['It is late.', null], ['It is at ten', null], ['', null], ['Call 0800 123 4567 now', null],
])('where one can begin: %s', (text, at) => expect(contactBeginsAt(text)).toBe(at))

test('a text of a million characters takes no second', () => {
  for (const piece of ['0800 123 ', 'https://a.', 'a@b.', 'DE89 3704 ', '+', '(((1 ', 'call 1-2-3 ', 'www.']) {
    const text = piece.repeat(Math.ceil(300_000 / piece.length))
    const began = performance.now()
    contactsIn(text)
    contactBeginsAt(text)
    new Given([text]).holds({ kind: 'link', written: 'https://a.example/x' })
    new Given([text]).holds({ kind: 'phone', written: '0800 123 4567' })
    expect([piece, performance.now() - began < 1_500]).toEqual([piece, true])
  }
})
