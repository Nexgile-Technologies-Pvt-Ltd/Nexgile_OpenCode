import type { Order } from './checkout.ts'

/** Cardway。店の決済サービス: https://docs.cardway.test/charges */
const CHARGES_URL = 'https://api.cardway.test/v2/charges'

/**
 * 注文の合計金額をカードに請求する。注文番号を一緒に送るので、同じ注文を二度送っても二重請求にはならない。
 * カードが拒否されたら `card_declined`、それ以外の応答や10秒以内に応答がないときは `payment_failed`。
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
