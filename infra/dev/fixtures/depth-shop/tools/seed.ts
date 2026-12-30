/** Fills an empty database, so that there is something to buy. A database that has products already stays as it is. */
import { after, DAY, handClock, realClock } from '../packages/common/src/clock.ts'
import { sum } from '../packages/common/src/money.ts'
import { connected } from '../packages/common/src/service.ts'
import type { Table } from '../packages/common/src/table.ts'
import type { Account, EmailOwner } from '../services/accounts/src/account.ts'
import type { Grower } from '../services/accounts/src/messages/growers.ts'
import { register } from '../services/accounts/src/register.ts'
import type { Voucher } from '../services/basket/src/vouchers.ts'
import type { Product } from '../services/catalogue/src/product.ts'
import type { Stock } from '../services/catalogue/src/stock.ts'
import { nextOrderNumber } from '../services/orders/src/order-number.ts'
import { moved, type Order } from '../services/orders/src/order.ts'
import type { Card, Payment } from '../services/payments/src/payment.ts'
import { CUSTOMERS, GROWERS, VOUCHERS } from './seed/people.ts'
import { PLANTS } from './seed/plants.ts'
import { BULBS, SEEDS } from './seed/seeds-and-bulbs.ts'
import { RAISED_BEDS, TOOLS } from './seed/tools-and-beds.ts'

const PRODUCTS: readonly Product[] = [...PLANTS, ...SEEDS, ...BULBS, ...TOOLS, ...RAISED_BEDS]
/** Pieces in the hall: many of most, few of some, none of three. */
const pieces = (i: number): number => (i % 13 === 5 ? 0 : i % 7 === 3 ? 3 : 40 + i)

/** An order that arrived a few days ago, to try a return with. */
async function shippedOrder(table: ReturnType<typeof connected>['table'], customer: Account, products: readonly Product[]): Promise<void> {
  const then = handClock(after(realClock, -6 * DAY))
  const lines = products.map(p => ({ productId: p.id, name: p.name, category: p.category, quantity: 2, price: p.price }))
  const goods = sum(lines.map(l => l.price * l.quantity))
  const card: Card = { id: 'seed-card', customerId: customer.id, token: 'card_4242424242424242', lastFour: '4242' }
  const submitted: Order = {
    id: await nextOrderNumber(table('counters'), then), customerId: customer.id, email: customer.email, placedAt: then.now().toISOString(), graceUntil: then.now().toISOString(), status: 'submitted',
    lines, goods, voucher: null, delivery: 0, total: goods, address: customer.address!, cardId: card.id, waitsUntil: null, shippedAt: null, history: [{ at: then.now().toISOString(), status: 'submitted', why: null }],
  }
  then.forward(DAY)
  const paid = moved(submitted, 'paid', then.now())
  then.forward(DAY)
  await table<Order>('orders').put({ ...moved(paid, 'shipped', then.now()), shippedAt: then.now().toISOString() })
  await table<Card>('cards').put(card)
  await table<Payment>('payments').put({ id: submitted.id, customerId: customer.id, total: goods, cardId: card.id, status: 'paid', tries: 1, reason: null, askAgainAt: null, askedAgain: 0, refunded: 0 })
}

async function putAll<T extends { id: string }>(table: Table<T>, records: readonly T[]): Promise<void> {
  for (const record of records) await table.put(record)
}

const { table } = connected()
const products = table<Product>('products')
if ((await products.all()).length > 0) {
  console.log('The database is filled already.')
} else {
  await putAll(table<Stock>('stock'), PRODUCTS.map((p, i) => ({ id: p.id, pieces: pieces(i), takenBy: {} })))
  await putAll(table<Voucher>('vouchers'), VOUCHERS)
  await putAll(table<Grower>('growers'), GROWERS)
  const accounts = table<Account>('accounts')
  for (const [i, { address, ...given }] of CUSTOMERS.entries()) {
    const account = await register({ accounts, emails: table<EmailOwner>('emails') }, realClock, given)
    const withAddress = { ...account, address: { ...address } }
    await accounts.put(withAddress)
    if (i === 0) await shippedOrder(table, withAddress, PRODUCTS.filter(p => ['secateurs', 'twine', 'carrot'].includes(p.id)))
  }
  await putAll(products, PRODUCTS)
  console.log(`${PRODUCTS.length} products, ${CUSTOMERS.length} customers, ${VOUCHERS.length} vouchers.`)
}
process.exit(0)
