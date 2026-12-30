import { after, MINUTE, type Clock } from '../../../packages/common/src/clock.ts'
import type { Queue } from '../../../packages/common/src/queue.ts'
import type { Table } from '../../../packages/common/src/table.ts'
import { NoAnswer, type Brackenpay } from './brackenpay.ts'
import type { Card, Payment } from './payment.ts'

/** With the first one. */
export const MOST_TRIES = 3
/** When Brackenpay does not answer, we ask again after so many minutes. */
export const ASK_AGAIN_AFTER = [1, 5, 15]

export interface PaymentDeps {
  payments: Table<Payment>
  cards: Table<Card>
  brackenpay: Brackenpay
  queue: Queue
  clock: Clock
}

/** Charges the card of a payment and tells the orders what came out. The reference makes sure that one try is charged once. */
export async function charge(deps: PaymentDeps, payment: Payment): Promise<Payment> {
  const { payments, cards, brackenpay, queue, clock } = deps
  const card = await cards.get(payment.cardId)
  const save = async (changes: Partial<Payment>): Promise<Payment> => {
    const saved = { ...payment, ...changes }
    await payments.put(saved)
    return saved
  }
  const answered = async (paid: boolean, reason: string | null): Promise<Payment> => {
    const saved = await save({ status: paid ? 'paid' : 'refused', reason, askAgainAt: null, askedAgain: 0 })
    await queue.send('payment.answered', { orderId: payment.id, paid, reason, triesLeft: MOST_TRIES - payment.tries })
    return saved
  }
  if (!card) return answered(false, 'We do not know this card any more')
  try {
    const { paid, reason } = await brackenpay.charge({ reference: `${payment.id}/${payment.tries}`, token: card.token, amount: payment.total })
    return await answered(paid, reason)
  } catch (error) {
    if (!(error instanceof NoAnswer)) throw error
    const minutes = ASK_AGAIN_AFTER[payment.askedAgain]
    if (minutes === undefined) return answered(false, 'The card service did not answer')
    return save({ status: 'waiting', askAgainAt: after(clock, minutes * MINUTE), askedAgain: payment.askedAgain + 1 })
  }
}

export function listenToOrders(deps: PaymentDeps): void {
  deps.queue.listen('order.confirmed', 'payments', async ({ orderId, total, cardId }) => {
    const known = await deps.payments.get(orderId)
    if (known && known.status !== 'waiting') return
    const card = await deps.cards.get(cardId)
    await charge(deps, known ?? { id: orderId, customerId: card?.customerId ?? '', total, cardId, status: 'waiting', tries: 1, reason: null, askAgainAt: null, askedAgain: 0, refunded: 0 })
  })
}
