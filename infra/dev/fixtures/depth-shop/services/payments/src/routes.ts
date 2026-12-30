import { newId } from '../../../packages/common/src/ids.ts'
import { need, notFound } from '../../../packages/common/src/refused.ts'
import { bodyOf, Router } from '../../../packages/common/src/router.ts'
import { checkedCard, type TypedCard } from './card-check.ts'
import type { PaymentDeps } from './charge-order.ts'
import { MOST_TRIES, payAgain } from './pay-again.ts'
import type { Card } from './payment.ts'

function customerOf(request: Request): string {
  const id = request.headers.get('x-customer-id')
  if (!id) throw notFound('page')
  return id
}

export function paymentRoutes(deps: PaymentDeps): Router {
  return new Router()
    .on('POST', '/cards', async ({ request }) => {
      const customerId = customerOf(request)
      const typed = checkedCard(await bodyOf<Partial<TypedCard>>(request), deps.clock.now())
      const card: Card = { id: newId(), customerId, ...await deps.brackenpay.keepCard(typed) }
      await deps.cards.put(card)
      return { id: card.id, lastFour: card.lastFour }
    })
    .on('GET', '/payments/:orderId', async ({ request, params }) => {
      const payment = need(await deps.payments.get(params.orderId!), 'payment')
      if (payment.customerId !== customerOf(request)) throw notFound('payment')
      return { status: payment.status, reason: payment.reason, triesLeft: MOST_TRIES - payment.tries, refunded: payment.refunded }
    })
    .on('POST', '/payments/:orderId/again', async ({ request, params }) => {
      const { cardId } = await bodyOf<{ cardId: string }>(request)
      const { status, reason, tries } = await payAgain(deps, params.orderId!, customerOf(request), cardId)
      return { status, reason, triesLeft: MOST_TRIES - tries }
    })
}
