/** Many made-up orders with a total, in the ways in which people and models write them: a right one is never flagged, and a wrong one nearly always. */
import { expect, test } from 'bun:test'
import { workedOutWrongly } from '../index.ts'

let seed = 7
const random = (): number => (seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648) / 2_147_483_648
const between = (from: number, to: number): number => from + Math.floor(random() * (to - from + 1))
const oneOf = <T>(all: readonly T[]): T => all[between(0, all.length - 1)]!

const NAMES = ['Lamp', 'Shade', 'Chair 2', 'Cable (3 m)', 'Bulb E27', 'Desk 120 x 60', 'Hotel, 2 nights', 'Regal', 'USB-C 65 W', 'Room 12', 'Order 4711', 'Jan', 'Item #4']
const TOTALS = ['Total', 'Summe', 'Gesamt', '**Total**', 'Total amount', 'Gesamtbetrag', 'Montant total']
const LANGUAGES = ['en-US', 'de-DE', 'de-CH', 'fr-FR']

/** `off`: so many cents the total is wrong. */
function order(off: number): string {
  const [language, currency] = [oneOf(LANGUAGES), oneOf([' EUR', ' €', '', ' USD', ' zł', ' CHF'])]
  const money = (cents: number): string => `${(cents / 100).toLocaleString(language, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}${currency}`
  const rows = Array.from({ length: between(2, 7) }, () => ({ name: oneOf(NAMES), count: between(1, 9), price: between(50, 250_000) }))
  const sum = rows.reduce((all, { count, price }) => all + count * price, 0)
  const ways: Array<(row: (typeof rows)[number], at: number) => string> = [
    ({ name, count, price }) => `- ${name}: ${money(count * price)}`, ({ name, count, price }) => `| ${name} | ${count} | ${money(price)} | ${money(count * price)} |`,
    ({ name, count, price }) => `${count} × ${name} ${money(price)}`, ({ name, count, price }) => `${name}, ${count} x ${money(price)} = ${money(count * price)}`,
    ({ name, count, price }, at) => `${at + 1}. ${name} – ${count} × ${money(price)}`, ({ name, count, price }) => `<tr><td>${name}</td><td>${count}</td><td>${money(price)}</td><td>${money(count * price)}</td></tr>`,
    ({ name, count, price }) => `${name}\t${count}\t${money(price)}\t${money(count * price)}`,
  ]
  const [shipping, tax, less] = [between(1, 2_000), Math.round(sum * 0.19), Math.round(sum * 0.1)]
  const [beside, total] = oneOf<[lines: string[], total: number]>([
    [[], sum], [[''], sum], [[`Shipping: ${money(shipping)}`], sum + shipping], [[`VAT 19 % included: ${money(Math.round((sum * 19) / 119))}`], sum],
    [[`Subtotal: ${money(sum)}`, `VAT 19 %: ${money(tax)}`], sum + tax], [[`Discount 10 %: -${money(less)}`], sum - less],
  ])
  return ['Dear Ada,', '', 'thank you for your order.', '', ...rows.map(oneOf(ways)), ...beside, `${oneOf(TOTALS)}: ${money(total + off)}`, '', 'Kind regards'].join('\n')
}

test('no right order of 1,500 is flagged', () => {
  const flagged = Array.from({ length: 1_500 }, () => order(0)).flatMap((text) => (workedOutWrongly(text).length > 0 ? [text] : []))
  expect(flagged).toEqual([])
})

test('of 1,500 wrong ones, more than 95 of 100 are', () => {
  const wrong = Array.from({ length: 1_500 }, () => order(oneOf([1_000, -1_000, 900, -900, 90, -90, 10_000, 2_700])))
  expect(wrong.filter((text) => workedOutWrongly(text).length > 0).length).toBeGreaterThan(1_425)
})
