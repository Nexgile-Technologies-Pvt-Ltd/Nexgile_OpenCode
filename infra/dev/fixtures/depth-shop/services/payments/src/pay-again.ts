import { notFound, need, Refused } from '../../../packages/common/src/refused.ts'
import { charge, type PaymentDeps } from './charge-order.ts'
import type { Payment } from './payment.ts'

export const MOST_TRIES = 3

/** The customer tries again after a refused card, with the same card or another one. Two pages at once start one payment. */
export async function payAgain(deps: PaymentDeps, orderId: string, customerId: string, cardId: string): Promise<Payment> {
  const card = need(await deps.cards.get(cardId), 'card')
  if (card.customerId !== customerId) throw notFound('card')
  let isNew = false
  const payment = need(await deps.payments.change(orderId, p => {
    if (p.customerId !== customerId) throw notFound('order')
    if (p.status === 'closed') throw new Refused('order_cancelled', 'This order was cancelled. Please place it again.')
    if (p.status !== 'refused') return p
    if (p.tries >= MOST_TRIES) throw new Refused('too_many_tries', `We tried ${MOST_TRIES} times. This order cannot be paid any more; please place it again.`)
    isNew = true
    return { ...p, cardId, status: 'waiting', tries: p.tries + 1, reason: null }
  }), 'order')
  return isNew ? charge(deps, payment) : payment
}
