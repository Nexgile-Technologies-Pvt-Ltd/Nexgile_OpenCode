import type { OrderedLine } from '../../../../packages/common/src/events.ts'
import type { Queue } from '../../../../packages/common/src/queue.ts'
import type { Table } from '../../../../packages/common/src/table.ts'
import type { Outbox } from './outbox.ts'
import { growerMessage } from './texts.ts'

/** A nursery that grows some of our plants, and wants to know how many are sold. */
export interface Grower {
  id: string
  name: string
  address: string
  productIds: string[]
}

const TRIES = 3
const DESK = 'desk@quillfern.test'

export interface GrowerDeps {
  queue: Queue
  growers: Table<Grower>
  outbox: Outbox
  call: typeof fetch
  /** Before the second and the third try. */
  waitMs: number
}

async function tell({ outbox, call, waitMs }: GrowerDeps, grower: Grower, what: 'paid' | 'cancelled', orderId: string, lines: readonly OrderedLine[]): Promise<void> {
  const body = JSON.stringify({ what, order: orderId, lines: lines.map(({ productId, quantity }) => ({ productId, quantity })) })
  for (let tried = 0; tried < TRIES; tried++) {
    if (tried > 0) await Bun.sleep(waitMs)
    const answer = await call(grower.address, { method: 'POST', headers: { 'content-type': 'application/json' }, body, signal: AbortSignal.timeout(10_000) }).catch(() => null)
    if (answer?.ok) return
  }
  await outbox.send(DESK, growerMessage(grower.name, orderId))
}

/** Growers hear only about their own plants, and nothing about the customer. */
export function tellGrowers(deps: GrowerDeps): void {
  const about = (what: 'paid' | 'cancelled') => async ({ orderId, lines }: { orderId: string; lines: OrderedLine[] }): Promise<void> => {
    for (const grower of await deps.growers.all()) {
      const theirs = lines.filter(l => grower.productIds.includes(l.productId))
      if (theirs.length > 0) await tell(deps, grower, what, orderId, theirs)
    }
  }
  deps.queue.listen('order.paid', 'growers', about('paid'))
  deps.queue.listen('order.cancelled', 'growers', about('cancelled'))
}
