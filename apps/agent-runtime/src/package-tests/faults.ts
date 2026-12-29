/** What a test orders to go wrong with a system that lies in the test itself, in the order in which it names them. */
import type { JsonObject } from '@nexgile/agent-runtime/contracts'
import type { FaultOrder } from '@nexgile/agent-runtime/evals'

const withoutKey = ({ key_sent_as: _, ...call }: JsonObject): JsonObject => call

export class FaultLine {
  private orders: FaultOrder[] = []

  add(order: FaultOrder): void {
    this.orders.push({ ...order })
  }

  /** The one for this call, which is used up with it. `can`: what may go wrong with such a call at all. */
  next(call: JsonObject | null, can: (fault: FaultOrder['fault']) => boolean): FaultOrder | null {
    const order = this.orders.find((one) => can(one.fault) && (one.call === null || (call !== null && Bun.deepEquals(withoutKey(one.call), withoutKey(call)))))
    if (!order) return null
    if (--order.times <= 0) this.orders = this.orders.filter((one) => one !== order)
    return order
  }
}
