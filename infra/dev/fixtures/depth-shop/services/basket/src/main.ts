/** Baskets, vouchers and the price of the delivery. */
import { realClock } from '../../../packages/common/src/clock.ts'
import { neighbour } from '../../../packages/common/src/neighbour.ts'
import { connected, serve } from '../../../packages/common/src/service.ts'
import { setting } from '../../../packages/common/src/settings.ts'
import type { Basket } from './basket.ts'
import { basketRoutes } from './routes.ts'
import type { Voucher } from './vouchers.ts'

const { table } = connected()
serve('basket', basketRoutes(table<Basket>('baskets'), table<Voucher>('vouchers'), neighbour('catalogue', setting('CATALOGUE_URL')), realClock))
