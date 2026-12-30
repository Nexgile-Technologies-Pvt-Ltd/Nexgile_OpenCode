/** Who the customers are, how they sign in, and what is written to them. */
import { realClock, SECOND } from '../../../packages/common/src/clock.ts'
import { neighbour } from '../../../packages/common/src/neighbour.ts'
import { connected, serve } from '../../../packages/common/src/service.ts'
import { setting } from '../../../packages/common/src/settings.ts'
import { tellGrowers } from './messages/growers.ts'
import { writeToCustomers } from './messages/on-events.ts'
import { outboxIn } from './messages/outbox.ts'
import { accountRoutes } from './routes.ts'

const { queue, table } = connected()
const outbox = outboxIn(table('messages'), realClock)

writeToCustomers(queue, outbox)
tellGrowers({ queue, growers: table('growers'), outbox, call: fetch, waitMs: 5 * SECOND })
serve('accounts', accountRoutes({ accounts: table('accounts'), emails: table('emails'), sessions: table('sessions'), links: table('reset_links'), outbox, orders: neighbour('orders', setting('ORDERS_URL')), clock: realClock }))
