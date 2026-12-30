import { wrongInput } from '../../../packages/common/src/refused.ts'

export interface TypedCard {
  number: string
  /** MM/YY */
  expires: string
  code: string
}

/** The last digit of a card number is computed from the others. */
export function isCardNumber(number: string): boolean {
  if (!/^\d{13,19}$/.test(number)) return false
  const digits = [...number].reverse().map(Number)
  const all = digits.reduce((sum, digit, i) => sum + (i % 2 === 0 ? digit : digit * 2 > 9 ? digit * 2 - 9 : digit * 2), 0)
  return all % 10 === 0
}

/** What can be found out before Brackenpay is asked. */
export function checkedCard(typed: Partial<TypedCard>, now: Date): TypedCard {
  const number = (typed.number ?? '').replaceAll(/[\s-]/g, '')
  const expires = (typed.expires ?? '').trim()
  const code = (typed.code ?? '').trim()
  if (!isCardNumber(number)) throw wrongInput('This is not the number of a card. Please check it.')
  const [, month, year] = /^(0[1-9]|1[0-2])\/(\d{2})$/.exec(expires) ?? []
  if (!month || !year) throw wrongInput('Please enter the month and the year on the card, such as 08/29.')
  if (new Date(Date.UTC(2000 + Number(year), Number(month), 1)) <= now) throw wrongInput('This card has ended.')
  if (!/^\d{3,4}$/.test(code)) throw wrongInput('The code on the card has three or four digits.')
  return { number, expires, code }
}
