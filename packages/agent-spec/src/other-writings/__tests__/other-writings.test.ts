import { expect, test } from 'bun:test'
import { inland, otherWritings, phoneOf, saidOfOthers } from '../index.ts'

/** The other ways of one value. Null: there is nothing to say about it. */
const waysOf = (value: string, field = 'number'): string[] | null => otherWritings(value, field)[0]?.ways ?? null

test('a number with letters: every way of joining it, without its zeros, and only its digits', () => {
  expect(waysOf('K 4711')).toEqual(['K4711', 'K-4711', 'K/4711', '4711'])
  expect(waysOf('k-4711')).toEqual(['K4711', 'K-4711', 'K 4711', 'K/4711', '4711'])
  expect(waysOf('K-0004711')).toEqual(['K0004711', 'K 0004711', 'K/0004711', 'K-4711', '0004711'])
  expect(waysOf('INV 2027/0042')).toContain('INV-2027-0042')
  expect(waysOf('DE 123 456 789', 'vatNumber')).toContain('DE123456789')
})

test('a number without letters is filled up with zeros, or loses them', () => {
  expect(waysOf('4711', 'customer')).toEqual(['0000004711'])
  expect(waysOf('0000004711', 'customer')).toEqual(['4711'])
  expect(waysOf('12 345 678')).toEqual(['12345678', '12-345-678', '12/345/678'])
})

test('a letter that somebody read for a digit is a digit', () => {
  expect(waysOf('INV-2O27-42')?.[0]).toBe('INV-2027-42')
  expect(waysOf('O27/42')).toContain('027-42')
  // before a blank it is a letter of the number
  expect(waysOf('O 4711')).toContain('O-4711')
})

test('a telephone number with and without its country', () => {
  expect(otherWritings('+49 (0)170 123 45 67', 'phone')).toEqual([{ of: '+49 (0)170 123 45 67', is: 'phone', ways: ['+491701234567', '01701234567', '00491701234567', '1701234567', '1234567'] }])
  // with a "+" it is one in every field
  expect(otherWritings('+1 (415) 555-1234', 'words')[0]).toMatchObject({ is: 'phone', ways: ['+14155551234', '4155551234', '0014155551234', '5551234'] })
  // where the zero belongs to the number, it stays, also from abroad
  expect(waysOf('+39 06 1234567', 'phone')?.slice(0, 2)).toEqual(['+39061234567', '061234567'])
  expect(waysOf('0039 340 1234567', 'phone')?.slice(0, 2)).toEqual(['+393401234567', '3401234567'])
  expect(waysOf('0170/1234567', 'mobile')).toEqual(['01701234567', '1701234567', '1234567'])
  expect(otherWritings('0170/1234567', 'orderNumber')[0]?.is).toBe('number')
  expect(phoneOf('+351 912 345 678')).toEqual({ country: '351', national: '912345678', hasZero: false })
  expect(inland(phoneOf('+34 612 345 678'))).toBe('612345678')
})

test('an account number with and without blanks', () => {
  expect(otherWritings('DE89 3704 0044 0532 0130 00', 'iban')).toEqual([{ of: 'DE89 3704 0044 0532 0130 00', is: 'bank_account', ways: ['DE89370400440532013000'] }])
  expect(waysOf('de89370400440532013000')).toEqual(['DE89370400440532013000', 'DE89 3704 0044 0532 0130 00'])
})

test('a name without its legal form, and with the letters that another system has', () => {
  expect(waysOf('Müller GmbH & Co. KG', 'company')).toEqual(['Müller', 'Mueller', 'Muller'])
  expect(waysOf('Mueller', 'name')).toEqual(['Müller'])
  expect(waysOf('Jürgen Groß', 'customerName')).toEqual(['Juergen Gross', 'Jurgen Gross'])
  expect(waysOf('Łukasz Żółw', 'name')).toEqual(['Lukasz Zolw'])
  expect(waysOf('Acme Inc.', 'supplier')).toEqual(['Acme'])
  // two letters that are two
  for (const name of ['Samuel Blue', 'Michael Goethe', 'Manuel Bauer', 'Joel Noel', 'Israel']) expect([name, waysOf(name, 'name')]).toEqual([name, null])
  // in a field for something else it is a word like any other
  expect(waysOf('Größe', 'status')).toBeNull()
})

test('a number inside of a longer text', () => {
  expect(otherWritings('Where is order K 4711 from 2027?', 'words')).toEqual([{ of: 'K 4711', is: 'number', ways: ['K4711', 'K-4711', 'K/4711', '4711'] }])
  expect(otherWritings('orders 00047110 and R-88 and INV-1234, please', 'question').map(({ of }) => of)).toEqual(['00047110', 'INV-1234'])
})

test('there is nothing to say about a day, an amount, a word, an address, and what a system has made for itself', () => {
  const nothing: Array<[string, string]> = [
    ['2027-01-02', 'number'], ['02.01.2027', 'number'], ['12.50', 'number'], ['1.234,50', 'number'], ['open', 'state'], ['a broken lamp', 'words'], ['', 'number'], ['12', 'number'],
    ['433f0a31-5867-40d2-a479-1a637d6cb9f1', 'case'], ['194a1f81d622d2cd', 'mail'], ['500000000000999AAA', 'case'], ['anna@example.test', 'email'], ['https://example.test/K-4711', 'link'], ['Hansestraße 12', 'street'],
    ['100', 'limit'], ['100', 'pageSize'], ['2026', 'fiscal_year'], ['5000', 'min-amount'], ['80331', 'zip'],
  ]
  for (const [value, field] of nothing) expect([value, otherWritings(value, field)]).toEqual([value, []])
})

test('it says what else to look for, and proves nothing', () => {
  expect(saidOfOthers([])).toBeNull()
  const said = saidOfOthers(otherWritings('K 4711', 'number'))!
  expect(said).toStartWith('That nothing was found does not prove that it is not there. "K 4711": this system can have the same number in another way, such as "K4711", "K-4711", "K/4711", "4711", or with zeros in front of its digits.')
  expect(said).toContain('before you make a new one')
  expect(said).toContain('can be of somebody else')
  // it has its zeros already
  expect(saidOfOthers(otherWritings('K-0004711', 'number'))).not.toContain('with zeros in front')
  // a quotation mark of a person cannot end ours
  expect(saidOfOthers([{ of: 'A" 1', is: 'number', ways: ['B'] }])).toContain('"A\\" 1"')
})

test('a text that was made to take long takes no time', () => {
  const started = performance.now()
  for (const text of ['1'.repeat(50_000), 'A 1 '.repeat(20_000), 'K-'.repeat(30_000), '(0)'.repeat(20_000), 'ü '.repeat(30_000), '1/'.repeat(30_000), ', GmbH'.repeat(9), 'ue'.repeat(29), `${' '.repeat(58)}x`]) {
    for (const field of ['number', 'name', 'phone', 'limit']) otherWritings(text, field)
  }
  expect(performance.now() - started).toBeLessThan(500)
})
