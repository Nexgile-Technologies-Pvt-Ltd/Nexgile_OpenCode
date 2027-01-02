/** What is the same in a text and its translation, and what is not. */
import { describe, expect, test } from 'bun:test'
import { whatDiffers } from '../compare.ts'

const SAME = { missing: [], added: [], isShort: false }

describe('the same, in another language', () => {
  test.each([
    ['Proszę o zwrot 1.500,00 zł do 3 maja 2027.', 'Please refund PLN 1,500.00 by 3 May 2027.'],
    ['Proszę o zwrot 1 500 zł.', 'Please refund PLN 1,500.'],
    ['Es fehlen 1’250.50 Franken.', 'CHF 1,250.5 are missing.'],
    ['Termin: 03.04.2027, 14:30 Uhr', 'Appointment: 3/4/2027, 14:30'],
    ['Od 2027-04-03 do 07.04.27', 'From 2027-04-03 to 07.04.27'],
    ['Der Preis ist 0,125 € je Stück.', 'The price is € 0.125 each.'],
    ['٣ طلبات بقيمة ١٬٥٠٠ درهم', '3 orders worth 1,500 dirhams'],
    ['3万円と1.5億円', '30,000 yen and 150,000,000 yen'],
    ['Schreiben Sie an Ola@Example.test, siehe https://shop.example.test/a?b=1.', 'Write to ola@example.test, see https://shop.example.test/a?b=1'],
    ['Rechnung RE-2027/118, IBAN DE89 3704 0044 0532 0130 00', 'Invoice RE-2027/118, IBAN DE89 3704 0044 0532 0130 00'],
    ['[person 1 kfzqt] pyta o zwrot', '[person 1 kfzqt] asks for a refund'],
    ['Wersja 2.10.3', 'Version 2.10.3'],
    ['', ''],
  ])('%s', (text, said) => expect(whatDiffers(text, said)).toEqual(SAME))
})

describe('not the same', () => {
  test('an amount that became another one, and one that is not there any more', () => {
    expect(whatDiffers('Zwrot 4 500 zł na konto 61 1090.', 'Refund of PLN 450 to account 61 1090.')).toEqual({ missing: ['4 500'], added: ['450'], isShort: false })
    expect(whatDiffers('Zwrot 4500 zł.', 'Everything is in order.')).toEqual({ missing: ['4500'], added: [], isShort: false })
  })
  test('the same number twice in one and once in the other', () => {
    expect(whatDiffers('10 i 10', '10')).toEqual({ missing: ['10'], added: [], isShort: false })
    expect(whatDiffers('10', '10 and 10')).toEqual({ missing: [], added: ['10'], isShort: false })
  })
  test('another address, another code, and a sign that got lost', () => {
    expect(whatDiffers('Napisz: a@example.test', 'Write: a@example.org')).toMatchObject({ missing: ['a@example.test'], added: ['a@example.org'] })
    expect(whatDiffers('Faktura AB-17X', 'Invoice AB-71X')).toMatchObject({ missing: ['AB-17X'], added: ['AB-71X'] })
    expect(whatDiffers('[person 1 kfzqt] pyta', 'Somebody asks')).toMatchObject({ missing: ['[person 1 kfzqt]'] })
  })
  test('a day whose parts have changed places is another day for whoever reads it, and one day is named as one thing', () => {
    expect(whatDiffers('do 03/04/2027', 'by 04/03/2027')).toEqual({ missing: ['03/04/2027'], added: ['04/03/2027'], isShort: false })
    expect(whatDiffers('2027-04-03 i 2027-05-01', '03.04.2027 and 2027-05-01')).toEqual({ missing: ['2027-04-03'], added: ['03.04.2027'], isShort: false })
    expect(whatDiffers('do 03/04/2027', 'by then')).toEqual({ missing: ['03/04/2027'], added: [], isShort: false })
    expect(whatDiffers('do 03/04/2027', 'by 3 April 2027')).toMatchObject({ missing: ['03/04/2027'] })
  })
  test('a debt that became money, and the other way round', () => {
    expect(whatDiffers('Saldo: -4.000,00 EUR', 'Balance: EUR 4,000.00')).toEqual({ missing: ['-4.000,00'], added: ['4,000.00'], isShort: false })
    expect(whatDiffers('Saldo: 4.000,00- EUR', 'Balance: EUR 4,000.00')).toEqual({ missing: ['-4.000,00'], added: ['4,000.00'], isShort: false })
    expect(whatDiffers('Saldo: 4.000,00 EUR', 'Balance: -€4,000.00')).toEqual({ missing: ['4.000,00'], added: ['-4,000.00'], isShort: false })
    expect(whatDiffers('残高: -3万円', 'Balance: 30,000 yen')).toMatchObject({ missing: ['-3万'] })
    expect(whatDiffers('Faktura 500 zł, korekta -500 zł', 'Invoice PLN 500, credit note PLN 500')).toEqual({ missing: ['-500'], added: ['500'], isShort: false })
  })
  test('a minus that is written in another way is the same minus', () => {
    for (const said of ['Balance: -€4,000.00', 'Balance: EUR -4,000.00', 'Balance: \u22124,000.00 EUR', 'Balance: (4,000.00) EUR', 'Balance: minus 4,000 EUR', 'Balance: 4,000.00- EUR', '残高: マイナス4,000ユーロ', 'Баланс: минус 4000 евро']) {
      expect([said, whatDiffers('Saldo: -4.000,00 EUR', said)]).toEqual([said, SAME])
    }
    expect(whatDiffers('Korekta (500) i wpłata 500, zwrot -500', 'Refund -500, payment 500 and credit note minus 500')).toEqual(SAME)
    expect(whatDiffers('-20 % auf alles, INV-500, 10-500 Stück', '20% off everything, INV-500, 10 to 500 pieces')).toEqual(SAME)
  })
  test('a long text of which one sentence is left', () => {
    const long = 'Dzień dobry, piszę w sprawie zamówienia, które nie przyszło. '.repeat(6)
    expect(whatDiffers(long, 'All is well.')).toEqual({ missing: [], added: [], isShort: true })
    expect(whatDiffers(long, 'Hello, I am writing about the order that has not arrived. '.repeat(6)).isShort).toBe(false)
    expect(whatDiffers('Dziękuję bardzo za pomoc', 'Thanks').isShort).toBe(false)
  })
  test('more than anybody reads is cut, and a very long text takes no time', () => {
    const many = Array.from({ length: 5000 }, (_, at) => `${at + 1000} x`).join(' ')
    const began = performance.now()
    expect(whatDiffers(many, '').missing).toHaveLength(8)
    expect(whatDiffers('1'.repeat(20_000), '2.'.repeat(10_000)).missing).toHaveLength(1)
    // some of these took most of a second when a pattern looked at the rest of the text from every place again
    for (const one of ['1', '1.', '1/', 'A/', '1 ', '123 ', '1-', '-', '1,', '(1', 'a@', '[', '1万', '01.02.']) whatDiffers(one.repeat(20_000 / one.length), '')
    expect(performance.now() - began).toBeLessThan(1000)
  })
})
