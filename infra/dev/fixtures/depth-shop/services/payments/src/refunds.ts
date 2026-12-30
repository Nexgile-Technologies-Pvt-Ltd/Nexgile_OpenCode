import type { PaymentDeps } from './charge-order.ts'

/** Money goes back to the card that paid: for a parcel that came back, and for an order that was cancelled while its card was charged. */
export function listenToRefundReasons({ payments, cards, brackenpay, queue }: PaymentDeps): void {
  queue.listen('return.arrived', 'payments', async ({ returnId, orderId, amount, email }) => {
    const payment = await payments.get(orderId)
    const card = payment && await cards.get(payment.cardId)
    if (!payment || !card) throw new Error(`there is no payment for ${orderId}`)
    await brackenpay.refund({ reference: returnId, token: card.token, amount })
    await payments.change(orderId, p => ({ ...p, refunded: p.refunded + amount }))
    await queue.send('return.refunded', { returnId, orderId, amount, email })
  })
  queue.listen('payment.to-return', 'payments', async ({ orderId }) => {
    const payment = await payments.get(orderId)
    const card = payment && await cards.get(payment.cardId)
    if (!payment || !card || payment.refunded > 0) return
    await brackenpay.refund({ reference: `${orderId}/cancelled`, token: card.token, amount: payment.total })
    await payments.change(orderId, p => ({ ...p, refunded: p.total }))
  })
  queue.listen('order.cancelled', 'payments', async ({ orderId }) => {
    await payments.change(orderId, p => (p.status === 'refused' ? { ...p, status: 'closed' } : p))
  })
}
