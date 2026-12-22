import type { Order } from './checkout.ts'

/** Cardway, the shop's payment provider: https://docs.cardway.test/charges */
const CHARGES_URL = 'https://api.cardway.test/v2/charges'

/**
 * Charges the order's total to a card. The order's id goes with the call, so that a second call for the same order never
 * charges twice. A refused card is `card_declined`; any other answer, and none within 10 seconds, is `payment_failed`.
 */
export async function chargeOrder(order: Order, cardToken: string): Promise<{ chargeId: string }> {
  const response = await fetch(CHARGES_URL, {
    method: 'POST',
    headers: { authorization: `Bearer ${process.env.CARDWAY_KEY}`, 'idempotency-key': order.id, 'content-type': 'application/json' },
    body: JSON.stringify({ amount: order.totalCents, currency: 'EUR', source: cardToken }),
    signal: AbortSignal.timeout(10_000),
  }).catch(() => null)
  if (response?.status === 402) throw new Error('card_declined')
  if (!response?.ok) throw new Error('payment_failed')
  const { id } = (await response.json()) as { id: string }
  return { chargeId: id }
}
