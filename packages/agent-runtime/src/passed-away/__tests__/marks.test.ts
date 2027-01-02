/** By what the company may know whoever has died, as it stands in the letter about it. */
import { expect, test } from 'bun:test'
import { marksInLetter } from '../marks.ts'

const numbers = (text: string): string[] => marksInLetter(text, null).filter(({ kind }) => kind === 'number').map(({ is }) => is)

test.each([
  ['His customer number was 88 1234-7.', '88 1234-7'], ['Customer no. K-4711 should be closed.', 'K-4711'], ['my late husband (client ID: 104822)', '104822'], ['the contract 2024/88123 ends', '2024/88123'], ['His policy, number PX 99812, is paid.', 'PX 99812'],
  ['Kundennummer: 10482', '10482'], ['Kundennr. 10482', '10482'], ['Kd.-Nr. K 4711', 'K 4711'], ['Vertrag Nr. V-2024-118', 'V-2024-118'], ['seine Mitgliedsnummer lautet 0047110', '0047110'],
  ['numéro de client : 10482', '10482'], ['contrat n° AB12345', 'AB12345'], ['número de cliente 10482', '10482'], ['póliza núm. 77-1234', '77-1234'], ['codice cliente 10482', '10482'], ['polizza n. 99812', '99812'],
  ['klantnummer 10482', '10482'], ['lidnummer: 88123', '88123'], ['número de cliente: 10482', '10482'], ['apólice 99812', '99812'], ['numer klienta 10482', '10482'], ['umowa nr 2024/88123', '2024/88123'],
])('%j: %s', (text, is) => {
  expect(numbers(text)).toEqual([is])
})

test.each([
  ['My order number is 104822.'], ['Ihre Rechnung 104822 kam gestern.'], ['He was a customer since 12.03.2019.'], ['He was a customer since 2019-03-12.'], ['a customer for 40 years'], ['Your customer service 0800 123456789 did not answer.'],
  ['He was your customer. 104822 days ago'], ['a customer, Mr Weber. 104822 parcels'], ['The contract ended in 2019.'], ['customer\n104822'], [''],
])('no number of a person: %j', (text) => {
  expect(numbers(text)).toEqual([])
})

test('addresses and telephones stand there too, and from where the letter came last of all', () => {
  const text = 'Please do not write to karl@weber.test or Karl@Weber.test again, nor to 0170 1234567. You reach me under +49 (0)170 7654321 or anna@weber.test.'
  expect(marksInLetter(text, 'Anna@weber.test')).toEqual([
    { kind: 'email', is: 'karl@weber.test', isWriter: false }, { kind: 'phone', is: '+49 (0)170 7654321', isWriter: false }, { kind: 'email', is: 'Anna@weber.test', isWriter: true },
  ])
  // what the area hides is a sign, and no address
  expect(marksInLetter('Write to ⟦email 1⟧, customer ⟦number 2⟧.', '⟦email 3⟧')).toEqual([])
})

test('never more than fit in the form, and a long letter holds nobody up', () => {
  const many = Array.from({ length: 40 }, (_, at) => `customer ${100_000 + at}`).join(', ')
  expect(marksInLetter(many, 'anna@weber.test')).toHaveLength(10)
  const began = performance.now()
  marksInLetter('customer contract account '.repeat(40_000), null)
  marksInLetter('1 2 3 4 5 6 7 8 9 '.repeat(40_000), null)
  marksInLetter('a@b.'.repeat(40_000), null)
  expect(performance.now() - began).toBeLessThan(1_000)
})
