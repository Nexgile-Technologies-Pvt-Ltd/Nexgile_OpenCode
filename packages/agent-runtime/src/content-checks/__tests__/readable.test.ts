/** SAF-3: the names of the company, its products and its own people stay readable, and nothing else does. */
import { expect, test } from 'bun:test'
import { Readable } from '../readable.ts'

const list = new Readable(['Rose & Partner', 'Klein GmbH', 'Clara Schwarz', 'Lindenstraße 5, 10115 Berlin', '@rose-partner.test', 'support@acme.test', '+49 30 123456'])
const isHere = (text: string, find: string, kind: Parameters<Readable['isHere']>[1]['kind'] = 'name') => list.isHere(text, { kind, start: text.indexOf(find), end: text.indexOf(find) + find.length })

test('a find inside an entry stays', () => {
  expect(isHere('Wir von Rose & Partner grüßen', 'Rose')).toBe(true)
  expect(isHere('ROSE  &  PARTNER', 'ROSE')).toBe(true)
  expect(isHere('Clara Schwarz', 'Clara Schwarz')).toBe(true)
  expect(isHere('Clara\nSchwarz', 'Clara\nSchwarz')).toBe(true)
  expect(isHere('bei der Klein GmbH', 'Klein')).toBe(true)
  expect(isHere('Lindenstrasse 5\n10115 Berlin', 'Lindenstrasse 5\n10115 Berlin', 'address')).toBe(true)
  expect(isHere('mail petra@rose-partner.test', 'petra@rose-partner.test', 'email')).toBe(true)
  expect(isHere('mail support@acme.test', 'support@acme.test', 'email')).toBe(true)
})

test('a find that says more, or stands elsewhere, does not', () => {
  expect(isHere('Petra Rose', 'Petra Rose')).toBe(false)
  expect(isHere('Frau Rose', 'Rose')).toBe(false)
  expect(isHere('Frau Klein', 'Klein')).toBe(false)
  expect(isHere('Clara Schwarzer', 'Clara Schwarzer')).toBe(false)
  expect(isHere('Clara Schwarz und Petra', 'Clara Schwarz und Petra')).toBe(false)
  const text = 'Clara Schwarz und Petra Ott von Rose & Partner'
  expect(list.restOf(text, { kind: 'name', start: 0, end: text.indexOf(' &') }).map(({ start, end }) => text.slice(start, end))).toEqual(['und Petra Ott von'])
  expect(isHere('Lindenstraße 5, 10117 Berlin', 'Lindenstraße 5, 10117 Berlin', 'address')).toBe(false)
  expect(isHere('petra@other.test', 'petra@other.test', 'email')).toBe(false)
  expect(isHere('petra@rose-partner.test.example.test', 'petra@rose-partner.test.example.test', 'email')).toBe(false)
})

test('a number that opens an account does not stay, whatever the list says', () => {
  const all = new Readable(['4006734692523202', 'C01X00T47'])
  expect(all.isHere('4006734692523202', { kind: 'card', start: 0, end: 16 })).toBe(false)
  expect(all.isHere('C01X00T47', { kind: 'passport', start: 0, end: 9 })).toBe(false)
})

test('an empty list, and an entry without a word', () => {
  expect(new Readable([]).isHere('Klein', { kind: 'name', start: 0, end: 5 })).toBe(false)
  expect(new Readable(['--', '&&']).isHere('Klein', { kind: 'name', start: 0, end: 5 })).toBe(false)
})

test('2,000 entries and a long text take no time that anybody notices', () => {
  const many = new Readable(Array.from({ length: 2_000 }, (_, i) => `Klein Produkt ${i}`))
  const text = 'Klein und Klein '.repeat(20_000)
  const since = performance.now()
  for (let i = 0; i < 300; i++) many.isHere(text, { kind: 'name', start: i * 16, end: i * 16 + 5 })
  expect(performance.now() - since).toBeLessThan(1_000)
})
