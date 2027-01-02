import { describe, expect, test } from 'bun:test'
import type { Json } from '../../contracts/json.ts'
import { formsIn, formsOf, getsIt, isLetter } from '../marks.ts'
import type { MarkKind } from '../../store/index.ts'

/** Whether what somebody has written once is found again in a value. */
function isFoundIn(kind: MarkKind, is: string, value: Json): boolean {
  const forms = formsOf({ kind, is })
  if (typeof forms === 'string') throw new Error(`${is}: ${forms}`)
  const there = formsIn(value)
  return forms.some((form) => there.has(form))
}

describe('an address', () => {
  test('is the same in every way in which it is written', () => {
    for (const written of ['otto@northwind.test', 'Otto@Northwind.TEST', 'Otto Orders <otto@northwind.test>', 'otto+news@northwind.test', 'mailto:otto@northwind.test', 'please ask otto@northwind.test.', '"otto@northwind.test"', "'otto@northwind.test'",
      'https://shop.test/?mail=otto%40northwind.test&x=1', 'a@b.test;otto@northwind.test,c@d.test', '<a href="mailto:otto@northwind.test?subject=x">', 'ｏｔｔｏ@northwind.test']) {
      expect({ written, is: isFoundIn('email', ' OTTO@northwind.test ', { deep: [{ text: written }] }) }).toEqual({ written, is: true })
    }
    expect(isFoundIn('email', 'max.muster@gmail.com', { to: 'maxmuster+a@googlemail.com' })).toBe(true)
    expect(isFoundIn('email', 'anna@müller.test', { to: 'anna@xn--mller-kva.test' })).toBe(true)
    expect(isFoundIn('email', 'a/b=c@northwind.test', { to: 'A/B=c@northwind.test' })).toBe(true)
    expect(isFoundIn('email', "o'brien@northwind.test", { to: "O'Brien@northwind.test" })).toBe(true)
  })

  test('is not the one of somebody else', () => {
    for (const other of ['lotto@northwind.test', 'otto@northwind.test.example', 'otto.n@northwind.test', 'otto@northwind', 'otto at northwind.test', 'northwind.test']) expect({ other, is: isFoundIn('email', 'otto@northwind.test', other) }).toEqual({ other, is: false })
  })

  test('that is none is refused', () => {
    for (const is of ['otto', 'otto@', '@northwind.test', 'otto@northwind', 'a@b.test c@d.test', '']) expect(formsOf({ kind: 'email', is })).toBe('not_one')
  })
})

describe('a telephone number', () => {
  test('is the same with its country, as people there write it, and as programs give it', () => {
    for (const written of ['+49 170 1234567', '+491701234567', '0049 170 123 45 67', '+49 (0)170 1234567', '+49 (0) 170/1234567', '0170 1234567', '0170-1234567', '(0170) 1234567', '0170/12 34 567', '491701234567', 'whatsapp:+491701234567', 'tel:+49-170-1234567', 'Call me: 0170 1234567, please', '1701234567']) {
      expect({ written, is: isFoundIn('phone', '+49 170 1234567', { phone: written }) }).toEqual({ written, is: true })
    }
    expect(isFoundIn('phone', '+1 415 555 0132', '(415) 555-0132')).toBe(true)
    expect(isFoundIn('phone', '+1 415 555 0132', '1-415-555-0132')).toBe(true)
    expect(isFoundIn('phone', '+39 06 1234567', '06 1234567')).toBe(true)
    expect(isFoundIn('phone', '0044 20 7946 0123', '020 7946 0123')).toBe(true)
    expect(isFoundIn('phone', '+7 912 345-67-89', '8 (912) 345-67-89')).toBe(true)
    expect(isFoundIn('phone', '+36 30 123 4567', '06 30 123 4567')).toBe(true)
    expect(isFoundIn('phone', '+49 4852 123', '04852 123')).toBe(true)
  })

  test('is not another one, and no amount and no day', () => {
    for (const other of ['+49 170 1234568', '+43 170 1234567', '170', '2027-01-02', '1.234.567,00', '01701234']) expect({ other, is: isFoundIn('phone', '+49 170 1234567', other) }).toEqual({ other, is: false })
  })

  test('without its country is refused, because it would not be found where it is written with it', () => {
    expect(formsOf({ kind: 'phone', is: '0170 1234567' })).toBe('no_country')
    expect(formsOf({ kind: 'phone', is: '+49 170' })).toBe('too_short')
    expect(formsOf({ kind: 'phone', is: '+49 170 1234567 8901234' })).toBe('not_one')
    expect(formsOf({ kind: 'phone', is: 'Otto' })).toBe('not_one')
  })
})

describe('the number of a customer', () => {
  test('is the same with and without what stands between its parts, and with zeros in front', () => {
    for (const value of ['K-4711', 'k4711', 'K 4711', 'Customer K-4711 wants', { customer: { id: 'K_4711' } }, 'K/4711', '#K-4711']) expect({ value, is: isFoundIn('number', 'K-4711', value) }).toEqual({ value, is: true })
    for (const value of [47110, '47110', '0000047110', 'No. 47110.']) expect({ value, is: isFoundIn('number', '0047110', value) }).toEqual({ value, is: true })
  })

  test('is not found in a part of another one, and in no amount', () => {
    for (const value of ['K-47112', 'XK-4711', '147110', 471.1, '47110.50 and'.slice(0, 5) + '9', -1]) expect({ value, is: isFoundIn('number', value === 'K-47112' || value === 'XK-4711' ? 'K-4711' : '47110', value) }).toEqual({ value, is: false })
  })

  test('that would be found everywhere is refused', () => {
    for (const is of ['4711', '2027', 'K-1', '00012']) expect(formsOf({ kind: 'number', is })).toBe('too_short')
    expect(formsOf({ kind: 'number', is: 'Otto' })).toBe('not_one')
  })
})

test('where something stands is said without the places in a list', () => {
  const found = formsIn({ mail: { to: [{ address: 'otto@northwind.test' }], text: 'for otto@northwind.test' }, rows: [[{ email: 'otto@northwind.test' }]] })
  expect(found.get('email:otto@northwind.test')).toEqual([{ path: ['mail', 'to', 'address'], inList: true }, { path: ['mail', 'text'], inList: false }, { path: ['rows', 'email'], inList: true }])
})

test('the fields of whoever gets a letter, and what is a letter, are known by their names', () => {
  for (const path of [['to'], ['sendTo'], ['cc', 'address'], ['recipient_email'], ['emailRecipients'], ['Empfänger'], ['attendees']]) expect({ path, is: getsIt({ path, inList: false }) }).toEqual({ path, is: true })
  for (const path of [[], ['email'], ['customer'], ['total'], ['storno'], ['account']]) expect({ path, is: getsIt({ path, inList: false }) }).toEqual({ path, is: false })
  expect([isLetter({ id: 'K-4711', subject: 'x' }), isLetter({ mail: [{ bodyHtml: 'x' }] }), isLetter({ amount: '12.00', note: 'x' }), isLetter('subject'), isLetter(null)]).toEqual([true, true, false, false, false])
})

test('a large value is looked through in a moment', () => {
  const rows = Array.from({ length: 20_000 }, (_, at) => ({ id: `K-${at}`, email: `p${at}@northwind.test`, phone: `+49 170 ${1_000_000 + at}`, text: 'a '.repeat(20) }))
  const began = performance.now()
  expect(formsIn({ rows }).size).toBeGreaterThan(60_000)
  for (const text of ['0'.repeat(100_000), '0 '.repeat(50_000), 'a@'.repeat(50_000), 'a.'.repeat(50_000), `${'a'.repeat(50_000)}@`, '+'.repeat(100_000), 'a-'.repeat(50_000), '(0'.repeat(50_000)]) formsIn(text)
  expect(performance.now() - began).toBeLessThan(10_000)
})
