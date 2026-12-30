import { isPast } from '../../../packages/common/src/clock.ts'
import { charge, type PaymentDeps } from './charge-order.ts'

/** The payments for which Brackenpay owes us an answer. */
export async function askAgain(deps: PaymentDeps): Promise<void> {
  const waiting = await deps.payments.all({ status: 'waiting' })
  for (const payment of waiting.filter(p => p.askAgainAt !== null && isPast(p.askAgainAt, deps.clock))) await charge(deps, payment)
}
