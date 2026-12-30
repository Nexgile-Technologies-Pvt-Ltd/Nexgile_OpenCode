import type { Clock } from '../../../packages/common/src/clock.ts'
import type { Neighbour } from '../../../packages/common/src/neighbour.ts'
import type { Queue } from '../../../packages/common/src/queue.ts'
import { need, notFound } from '../../../packages/common/src/refused.ts'
import { bodyOf, Router } from '../../../packages/common/src/router.ts'
import type { Table } from '../../../packages/common/src/table.ts'
import { cancelOrder } from './cancel-order.ts'
import { changeAddress } from './change-address.ts'
import { onceOnly, type Answered } from './once-only.ts'
import type { Counter } from './order-number.ts'
import { ordersOf } from './order-list.ts'
import type { Address, Order } from './order.ts'
import { placeOrder, type Wanted } from './place-order.ts'
import { announceReturn, returnArrived, type Return, type WantedReturn } from './returns.ts'
import { shipOrder } from './ship-order.ts'
import { customerOf, onlyColleagues, orderFor, ownOrder } from './who-asks.ts'

export interface OrderDeps {
  orders: Table<Order>
  returns: Table<Return>
  counters: Table<Counter>
  requests: Table<Answered>
  basket: Neighbour
  queue: Queue
  clock: Clock
}

export function orderRoutes(deps: OrderDeps): Router {
  const { orders, returns, requests, queue } = deps
  return new Router()
    .on('POST', '/orders', async ({ request }) => {
      const customerId = customerOf(request)
      if (!customerId) throw notFound('customer')
      const wanted = await bodyOf<Omit<Wanted, 'customerId'>>(request)
      const id = await onceOnly(requests, request.headers.get('x-request-id'), () => placeOrder(deps, { ...wanted, customerId }))
      return need(await orders.get(id), 'order')
    })
    .on('GET', '/orders', ({ request, url }) => {
      const customerId = customerOf(request)
      const page = Number(url.searchParams.get('page'))
      if (customerId) return ordersOf(orders, { customerId }, page)
      onlyColleagues(request)
      return ordersOf(orders, { email: url.searchParams.get('email') ?? '' }, page)
    })
    .on('GET', '/orders/:id', async ({ request, params }) => {
      const order = await orderFor(orders, request, params.id!)
      return { ...order, returns: await returns.all({ orderId: order.id }) }
    })
    .on('POST', '/orders/:id/cancel', async ({ request, params }) => {
      const { id } = await ownOrder(orders, request, params.id!)
      return cancelOrder(deps, id, 'Cancelled by the customer')
    })
    .on('PUT', '/orders/:id/address', async ({ request, params }) => {
      const { id } = await ownOrder(orders, request, params.id!)
      return changeAddress(orders, id, await bodyOf<Partial<Address>>(request))
    })
    .on('POST', '/orders/:id/shipped', ({ request, params }) => {
      onlyColleagues(request)
      return shipOrder(deps, params.id!)
    })
    .on('POST', '/orders/:id/returns', async ({ request, params }) => announceReturn(deps, await ownOrder(orders, request, params.id!), await bodyOf<WantedReturn>(request)))
    .on('POST', '/returns/:id/arrived', ({ request, params }) => {
      onlyColleagues(request)
      return returnArrived(returns, queue, params.id!)
    })
}
