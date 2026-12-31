/** Cards, payments and refunds. */
import { MINUTE, realClock } from '../../../packages/common/src/clock.ts'
import { connected, serve } from '../../../packages/common/src/service.ts'
import { setting } from '../../../packages/common/src/settings.ts'
import { askAgain } from './ask-again.ts'
import { brackenpay } from './brackenpay.ts'
import { listenToOrders, type PaymentDeps } from './charge-order.ts'
import { listenToRefundReasons } from './refunds.ts'
import { paymentRoutes } from './routes.ts'

const { queue, table } = connected()
const deps: PaymentDeps = { payments: table('payments'), cards: table('cards'), brackenpay: brackenpay(setting('BRACKENPAY_URL'), setting('BRACKENPAY_KEY')), queue, clock: realClock }

listenToOrders(deps)
listenToRefundReasons(deps)
serve('payments', paymentRoutes(deps))

for (;;) {
  await askAgain(deps).catch((error: unknown) => console.error('asking Brackenpay again failed', error))
  await Bun.sleep(MINUTE / 4)
}
