import { handClock } from '../packages/common/src/clock.ts'
import { neighbour, type Neighbour } from '../packages/common/src/neighbour.ts'
import { memoryQueue } from '../packages/common/src/queue.ts'
import type { Router } from '../packages/common/src/router.ts'
import { memoryTable } from '../packages/common/src/table.ts'
import type { Account, EmailOwner } from '../services/accounts/src/account.ts'
import { writeToCustomers } from '../services/accounts/src/messages/on-events.ts'
import { outboxIn, type Message } from '../services/accounts/src/messages/outbox.ts'
import type { ResetLink } from '../services/accounts/src/reset-password.ts'
import { accountRoutes } from '../services/accounts/src/routes.ts'
import type { Session } from '../services/accounts/src/sessions.ts'
import type { Basket } from '../services/basket/src/basket.ts'
import { basketRoutes } from '../services/basket/src/routes.ts'
import type { Voucher } from '../services/basket/src/vouchers.ts'
import type { Product } from '../services/catalogue/src/product.ts'
import { catalogueRoutes } from '../services/catalogue/src/routes.ts'
import { answerStockQuestions } from '../services/catalogue/src/stock-question.ts'
import type { Stock } from '../services/catalogue/src/stock.ts'
import type { Answered } from '../services/orders/src/once-only.ts'
import type { Counter } from '../services/orders/src/order-number.ts'
import type { Order } from '../services/orders/src/order.ts'
import { listenToPayments } from '../services/orders/src/payment-answer.ts'
import { listenToRefunds, type Return } from '../services/orders/src/returns.ts'
import { orderRoutes } from '../services/orders/src/routes.ts'
import { listenToStock } from '../services/orders/src/stock-answer.ts'
import { oneRound } from '../services/orders/src/worker.ts'
import { brackenpay } from '../services/payments/src/brackenpay.ts'
import { listenToOrders, type PaymentDeps } from '../services/payments/src/charge-order.ts'
import type { Card, Payment } from '../services/payments/src/payment.ts'
import { listenToRefundReasons } from '../services/payments/src/refunds.ts'
import { paymentRoutes } from '../services/payments/src/routes.ts'
import { madeUpBrackenpay } from '../tools/made-up-brackenpay.ts'

process.env.SHOP_ADDRESS = 'http://shop.test'

export const GOOD_CARD = { number: '4242 4242 4242 4242', expires: '08/29', code: '123' }
export const REFUSED_CARD = { ...GOOD_CARD, number: '4000 0000 0000 0002' }
export const SILENT_CARD = { ...GOOD_CARD, number: '4000 0000 0000 0119' }
export const HOME = { name: 'Nela Brook', street: 'Mill Lane 4', postcode: '20417', town: 'Aldern' }

const product = (id: string, category: Product['category'], price: number, bulky = false): Product =>
  ({ id, name: id, latinName: null, category, light: null, plantingMonths: [], price, offer: null, bulky, text: '' })

/** All five services with their real routes and rules, but with records, queue and card service in memory. */
export function shopInMemory(start = '2026-06-01T10:00:00Z') {
  const clock = handClock(start)
  const queue = memoryQueue()
  const bank = madeUpBrackenpay()
  const products = memoryTable<Product>([product('fern', 'plants', 720), product('rake', 'tools', 2840), product('carrot', 'seeds', 240), product('bed', 'raised-beds', 11_900, true)])
  const stock = memoryTable<Stock>(['fern', 'rake', 'carrot', 'bed'].map(id => ({ id, pieces: 10, takenBy: {} })))
  const orders = memoryTable<Order>()
  const messages = memoryTable<Message>()
  const vouchers = memoryTable<Voucher>([{ id: 'GREEN10', worth: { percent: 10 }, from: 3_000, until: '2026-12-31', usedBy: [] }])
  const deps = { orders, queue, clock }
  const payments: PaymentDeps = { payments: memoryTable<Payment>(), cards: memoryTable<Card>(), brackenpay: brackenpay('http://card', 'key', ((address, init) => bank.fetch(new Request(address as string, init))) as typeof fetch), queue, clock }
  const to = (name: string, router: () => Router): Neighbour => neighbour(name, `http://${name}`, ((address, init) => router().handle(new Request(address as string, init))) as typeof fetch)
  const catalogue = to('catalogue', () => catalogueRouter)
  const basket = to('basket', () => basketRouter)
  const orderDesk = to('orders', () => orderRouter)
  const cards = to('payments', () => paymentRouter)
  const accounts = to('accounts', () => accountRouter)
  const returns = memoryTable<Return>()
  const outbox = outboxIn(messages, clock)
  const catalogueRouter = catalogueRoutes(products, stock, clock)
  const basketRouter = basketRoutes(memoryTable<Basket>(), vouchers, catalogue, clock)
  const orderRouter = orderRoutes({ ...deps, returns, counters: memoryTable<Counter>(), requests: memoryTable<Answered>(), basket })
  const paymentRouter = paymentRoutes(payments)
  const accountRouter = accountRoutes({ accounts: memoryTable<Account>(), emails: memoryTable<EmailOwner>(), sessions: memoryTable<Session>(), links: memoryTable<ResetLink>(), outbox, orders: orderDesk, clock })
  answerStockQuestions(queue, stock, products)
  listenToStock(deps)
  listenToPayments(deps)
  listenToRefunds(returns, queue)
  listenToOrders(payments)
  listenToRefundReasons(payments)
  writeToCustomers(queue, outbox)

  const nela = { 'x-customer-id': 'nela' }
  return {
    clock, queue, bank, stock, vouchers, payments, services: { catalogue, basket, orders: orderDesk, payments: cards, accounts }, outbox,
    async fill(lines: Record<string, number>): Promise<void> {
      for (const [productId, quantity] of Object.entries(lines)) await basket.ask('POST', '/baskets/nela/lines', { productId, quantity })
    },
    /** What the checkout page does. */
    async order(card = GOOD_CARD, more: { address?: typeof HOME; request?: string } = {}): Promise<Order> {
      const { total } = await basket.ask<{ total: number }>('GET', '/baskets/nela')
      const { id: cardId } = await cards.ask<{ id: string }>('POST', '/cards', card, nela)
      return orderDesk.ask('POST', '/orders', { email: 'nela@quillfern.test', address: more.address ?? HOME, cardId, total }, { ...nela, 'x-request-id': more.request ?? crypto.randomUUID() })
    },
    round: (): Promise<void> => oneRound(deps),
    /** The time to change one's mind is over, and everything that follows is done. */
    async goOn(ms = 60_000): Promise<void> {
      clock.forward(ms)
      await oneRound(deps)
      await queue.settled()
    },
    see: (id: string): Promise<Order & { returns: Return[] }> => orderDesk.ask('GET', `/orders/${id}`, undefined, nela),
    asNela: <T>(path: string, body: unknown = {}, method = 'POST'): Promise<T> => orderDesk.ask<T>(method, path, body, nela),
    asColleague: <T>(path: string): Promise<T> => orderDesk.ask<T>('POST', path, {}, { 'x-colleague': 'Kim' }),
    subjects: async (): Promise<string[]> => (await outbox.to('nela@quillfern.test')).map(m => m.subject),
  }
}

/** What a request was refused with. */
export async function refusal(asked: Promise<unknown>): Promise<string> {
  try {
    await asked
  } catch (error) {
    return (error as { code?: string }).code ?? String(error)
  }
  return 'nothing'
}
