/** An amount below zero, in the ways in which programs and people write it. */
import { expect, test } from 'bun:test'
import { fitsSign, signAt } from '../index.ts'

/** The sign of the last number with these digits. */
const signOf = (text: string, digits = /\d[\d.,' \u00a0]*\d(?![\d])/u.exec(text)![0]): string => {
  const start = text.lastIndexOf(digits)
  return signAt(text, start, start + digits.length)
}

test.each([
  '-500.00', '−500.00', '‑500.00', '－500', ' -4.000,00 €', '-€500.00', '−€500.00', '€-500.00', '€ -500.00', 'EUR -500.00', '-EUR 500.00', '-EUR\u00a0500.00', '-US$500.00', '-$1,250',
  '500,00-', '500.00-', '500,00 EUR-', '1.250,00- EUR', 'Saldo: -500,00', 'saldo=-500,00', '|-500.00|', '"amount": "-500.00"', '(-500.00)', 'ca. -500,00', 'from 3 to -500.00', '\u200e-500.00', '-\u2060€500.00', '\u200f\u200e-4,000.00 €',
])('%p is below zero', (text) => expect(signOf(text, /[\d.,]*\d$/.exec(text.replace(/[^\d]+$/, ''))![0])).toBe('minus'))

test.each([
  '500.00', 'EUR 500.00', '500.00 EUR', '10-500', 'INV-2026-500', '2027-01-500', '+500', '500,-', '500,- €', '500,--', '50 %-500', 'Tel.-500', '8-12', 'A_500', '500-fold', '5.00-7.00', 'Hotel 500', '500.00 Heller', '500 Stück', '(about 500.00 each)',
])('%p is not', (text) => expect(signOf(text, /\d+(?:[.,]\d+)?(?=\D*$)/.exec(text)![0])).toBe('plus'))

test.each(['- 500 g', '– 500.00', '–500,00 €', 'minus 500', 'Minus EUR 500', 'moins 500', 'abzüglich 500,00', '(500.00)', '(€500.00)', '(500,00 €)', '500,00 H', '500,00 S', '500.00 CR', '500.00 EUR DR', '500- ', 'EUR-500', 'минус 500', 'マイナス500', '残高は負500', 'سالب 500'])(
  '%p can be both', (text) => expect(signOf(text, /\d+(?:[.,]\d+)?/.exec(text)![0])).toBe('unclear'))

test('what is unclear fits to both', () => {
  expect(fitsSign('minus', 'minus')).toBe(true)
  expect(fitsSign('minus', 'plus')).toBe(false)
  expect(fitsSign('unclear', 'plus')).toBe(true)
  expect(fitsSign('minus', 'unclear')).toBe(true)
})
