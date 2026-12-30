/** Orders from the moment they are placed until they are shipped, cancelled or sent back. */
import { realClock } from '../../../packages/common/src/clock.ts'
import { neighbour } from '../../../packages/common/src/neighbour.ts'
import { connected, serve } from '../../../packages/common/src/service.ts'
import { setting } from '../../../packages/common/src/settings.ts'
import { listenToPayments } from './payment-answer.ts'
import { listenToRefunds } from './returns.ts'
import { orderRoutes, type OrderDeps } from './routes.ts'
import { EVERY_MS } from './settings.ts'
import { listenToStock } from './stock-answer.ts'
import { oneRound } from './worker.ts'

const { queue, table } = connected()
const deps: OrderDeps = { orders: table('orders'), returns: table('returns'), counters: table('counters'), requests: table('requests'), basket: neighbour('basket', setting('BASKET_URL')), queue, clock: realClock }

listenToStock(deps)
listenToPayments(deps)
listenToRefunds(deps.returns, queue)
serve('orders', orderRoutes(deps))

for (;;) {
  await oneRound(deps).catch((error: unknown) => console.error('the round of the worker failed', error))
  await Bun.sleep(EVERY_MS)
}
