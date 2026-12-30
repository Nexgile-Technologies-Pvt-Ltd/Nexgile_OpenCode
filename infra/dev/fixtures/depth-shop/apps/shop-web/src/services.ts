import { neighbour, type Neighbour } from '../../../packages/common/src/neighbour.ts'
import { setting } from '../../../packages/common/src/settings.ts'

/** The services behind the pages. */
export interface Services {
  catalogue: Neighbour
  basket: Neighbour
  orders: Neighbour
  payments: Neighbour
  accounts: Neighbour
}

export const realServices = (): Services => ({
  catalogue: neighbour('catalogue', setting('CATALOGUE_URL')),
  basket: neighbour('basket', setting('BASKET_URL')),
  orders: neighbour('orders', setting('ORDERS_URL')),
  payments: neighbour('cards', setting('PAYMENTS_URL')),
  accounts: neighbour('accounts', setting('ACCOUNTS_URL')),
})
