import type { Clock } from '../../../packages/common/src/clock.ts'
import { percentOf, shown, type Cents } from '../../../packages/common/src/money.ts'
import { Refused } from '../../../packages/common/src/refused.ts'
import type { Table } from '../../../packages/common/src/table.ts'

export interface Voucher {
  /** The code, in capital letters. */
  id: string
  /** A share of the goods, or an amount. */
  worth: { percent: number } | { amount: Cents }
  /** The goods have to cost at least this. */
  from: Cents
  /** The last day on which it counts. */
  until: string
  usedBy: string[]
}

export const codeOf = (typed: string): string => typed.trim().toUpperCase()

/** Why this voucher does not count, in words for the customer; null when it counts. */
export function whyNot(voucher: Voucher | null, goods: Cents, customerId: string, clock: Clock): string | null {
  if (!voucher) return 'We do not know this voucher.'
  if (voucher.until < clock.now().toISOString().slice(0, 10)) return `This voucher ended on ${voucher.until}.`
  if (voucher.usedBy.includes(customerId)) return 'You have used this voucher already.'
  if (goods < voucher.from) return `This voucher counts for goods of ${shown(voucher.from)} or more.`
  return null
}

/** Never more than the goods cost. */
export function worthOf(voucher: Voucher, goods: Cents): Cents {
  return Math.min(goods, 'percent' in voucher.worth ? percentOf(goods, voucher.worth.percent) : voucher.worth.amount)
}

/** Called when the order is placed. Two orders in the same moment: the second one is refused. */
export async function markUsed(vouchers: Table<Voucher>, code: string, customerId: string): Promise<void> {
  await vouchers.change(code, voucher => {
    if (voucher.usedBy.includes(customerId)) throw new Refused('voucher_used', 'You have used this voucher already.')
    return { ...voucher, usedBy: [...voucher.usedBy, customerId] }
  })
}
