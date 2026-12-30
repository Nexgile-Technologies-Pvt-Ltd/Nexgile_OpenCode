import { DAY, type Clock } from '../../../packages/common/src/clock.ts'
import { newId } from '../../../packages/common/src/ids.ts'
import type { Cents } from '../../../packages/common/src/money.ts'
import type { Queue } from '../../../packages/common/src/queue.ts'
import { need, Refused, wrongInput } from '../../../packages/common/src/refused.ts'
import type { Table } from '../../../packages/common/src/table.ts'
import type { Order, OrderLine } from './order.ts'
import { refundFor } from './refund-amount.ts'

export const RETURN_DAYS = 30
export const DAMAGE_DAYS = 7

export interface Return {
  id: string
  orderId: string
  customerId: string
  email: string
  madeAt: string
  status: 'announced' | 'arrived' | 'refunded'
  isDamaged: boolean
  /** The picture of the damage, as an address that holds it. */
  picture: string | null
  lines: OrderLine[]
  amount: Cents
}
export interface WantedReturn {
  lines: Array<{ productId: string; quantity: number }>
  isDamaged: boolean
  picture?: string
}

const daysSince = (iso: string, clock: Clock): number => (clock.now().getTime() - new Date(iso).getTime()) / DAY

function checkMayComeBack(order: Order, wanted: WantedReturn, clock: Clock): void {
  if (!order.shippedAt) throw new Refused('not_shipped', 'This order has not left our hall yet.')
  if (wanted.isDamaged) {
    if (daysSince(order.shippedAt, clock) > DAMAGE_DAYS) throw new Refused('too_late', `Please tell us about damage within ${DAMAGE_DAYS} days.`)
    if (!wanted.picture?.startsWith('data:image/')) throw wrongInput('Please add a picture of the damage.')
  } else if (daysSince(order.shippedAt, clock) > RETURN_DAYS) throw new Refused('too_late', `An order can be sent back within ${RETURN_DAYS} days.`)
}

export async function announceReturn({ returns, clock }: { returns: Table<Return>; clock: Clock }, order: Order, wanted: WantedReturn): Promise<Return> {
  checkMayComeBack(order, wanted, clock)
  const earlier = (await returns.all({ orderId: order.id })).flatMap(r => r.lines)
  const lines = wanted.lines.filter(l => l.quantity > 0).map(({ productId, quantity }) => {
    const ordered = need(order.lines.find(l => l.productId === productId), 'product')
    if (ordered.category === 'plants' && !wanted.isDamaged) throw new Refused('plants_stay', 'We take plants back only when they arrived damaged.')
    const left = ordered.quantity - earlier.filter(l => l.productId === productId).reduce((all, l) => all + l.quantity, 0)
    if (!Number.isInteger(quantity) || quantity > left) throw wrongInput(`Of ${ordered.name} you can send back ${left}.`)
    return { ...ordered, quantity }
  })
  if (lines.length === 0) throw wrongInput('Please choose what you send back.')
  const made: Return = { id: `R-${newId().slice(0, 8)}`, orderId: order.id, customerId: order.customerId, email: order.email, madeAt: clock.now().toISOString(), status: 'announced', isDamaged: wanted.isDamaged, picture: wanted.picture || null, lines, amount: refundFor(order, lines) }
  await returns.put(made)
  return made
}

/** The parcel is back in the hall. The money goes back now. */
export async function returnArrived(returns: Table<Return>, queue: Queue, returnId: string): Promise<Return> {
  let isNew = false
  const arrived = need(await returns.change(returnId, r => {
    isNew = r.status === 'announced'
    return isNew ? { ...r, status: 'arrived' } : r
  }), 'return')
  if (isNew) await queue.send('return.arrived', { returnId, orderId: arrived.orderId, amount: arrived.amount, lines: arrived.lines, isDamaged: arrived.isDamaged, email: arrived.email })
  return arrived
}

export function listenToRefunds(returns: Table<Return>, queue: Queue): void {
  queue.listen('return.refunded', 'orders', async ({ returnId }) => { await returns.change(returnId, r => ({ ...r, status: 'refunded' })) })
}
