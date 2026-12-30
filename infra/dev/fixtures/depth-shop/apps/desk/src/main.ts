/** The desk of customer service: orders, returns, stock, and what was written to customers. */
import { neighbour } from '../../../packages/common/src/neighbour.ts'
import { serve } from '../../../packages/common/src/service.ts'
import { setting } from '../../../packages/common/src/settings.ts'
import { deskRoutes } from './routes.ts'

serve('desk', deskRoutes({ orders: neighbour('order desk', setting('ORDERS_URL')), catalogue: neighbour('catalogue', setting('CATALOGUE_URL')), accounts: neighbour('account desk', setting('ACCOUNTS_URL')) }))
