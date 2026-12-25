/**
 * What the company gives back for goods that came back: its own rule, in its own code. A worker runs it (./worker.ts), and the workflow
 * asks for it in the step "value".
 *
 * The types come from the business map: `nexgile-agents map types` writes ./business-map.ts from the approved entries.
 */
import { date, decimal, oneOf } from '@nexgile/adk'
import { defineFunction, FunctionFailure } from '@nexgile/adk/worker'
import type { Product, Return } from './business-map.ts'

/** Whoever sends something back that is in order gets this part of its price, and only within so many days. */
const PART_WHEN_NOT_NEEDED = 80n
const DAYS_TO_SEND_BACK = 30

export interface Goods {
  listPrice: Product['list_price']
  quantity: Return['quantity']
  reason: Return['reason']
  receivedOn: string
  deliveredOn: string
}

const cents = (amount: string): bigint => {
  const [, whole, part = ''] = /^(\d+)(?:\.(\d{1,2}))?$/.exec(amount) ?? []
  if (whole === undefined) throw new FunctionFailure(`${JSON.stringify(amount)} is no price.`, { code: 'no_price', again: false })
  return BigInt(whole) * 100n + BigInt(part.padEnd(2, '0'))
}
const amountOf = (all: bigint): string => `${all / 100n}.${String(all % 100n).padStart(2, '0')}`

/** Counted in whole cents, never with a number of JavaScript, which would lose some. */
export function valueOf({ listPrice, quantity, reason, receivedOn, deliveredOn }: Goods): { amount: string; because: string } {
  const price = cents(listPrice) * BigInt(quantity)
  if (reason === 'damaged') return { amount: amountOf(price), because: 'The goods arrived damaged, so the customer gets the whole price.' }
  if (reason === 'wrong item') return { amount: amountOf(price), because: 'It was not what the customer had ordered, so they get the whole price.' }
  const days = (Date.parse(receivedOn) - Date.parse(deliveredOn)) / 86_400_000
  if (days > DAYS_TO_SEND_BACK) return { amount: '0.00', because: `The goods came back after ${days} days, and ${DAYS_TO_SEND_BACK} are allowed.` }
  // to whole cents
  return { amount: amountOf((price * PART_WHEN_NOT_NEEDED + 50n) / 100n), because: `The customer does not need the goods, so they get ${PART_WHEN_NOT_NEEDED} of 100 parts of the price.` }
}

export const valueOfReturn = defineFunction({
  name: 'valueOfReturn',
  version: '1.0',
  kind: 'read',
  input: { listPrice: decimal({ currency: 'EUR' }), quantity: 'integer', reason: oneOf('damaged', 'wrong item', 'not needed'), receivedOn: date(), deliveredOn: date() },
  output: { amount: decimal({ currency: 'EUR' }), because: 'text' },
  run: async (goods, { log }) => {
    const value = valueOf(goods)
    log.info('Valued goods that came back', { amount: value.amount })
    return value
  },
})
