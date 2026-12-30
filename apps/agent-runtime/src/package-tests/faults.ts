/** What a test orders to go wrong with a system that lies in the test itself, in the order in which it names them. */
import { CallFailure, outcomeOf } from '@nexgile/agent-runtime/connectors/file-places'
import type { JsonObject, ToolCall, ToolOutcome } from '@nexgile/agent-runtime/contracts'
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

/** One call of a connector with what the test has ordered for it. The work itself is only done where the real system would do it. */
export async function withFault(faults: FaultLine, way: 'read' | 'write', call: ToolCall, work: () => Promise<ToolOutcome>, signal?: AbortSignal): Promise<ToolOutcome> {
  const system = `the system "${call.connection}"`
  try {
    const order = faults.next(call.operation, (fault) => fault !== 'lost_answer' || way === 'write')
    if (order?.fault === 'slow') await Bun.sleep(Math.min(order.delayMs ?? 1_000, call.timeoutMs))
    if (signal?.aborted) return { kind: 'not_sent', code: 'canceled', message: `The ${way} was canceled.` }
    if (order?.fault === 'slow' && (order.delayMs ?? 0) >= call.timeoutMs) throw new CallFailure('not_sent', 'timeout', `${system} did not answer in time.`, true)
    if (order?.fault === 'limit_429') throw new CallFailure('not_sent', 'too_many_calls', `${system} takes no more calls for now.`, true, order.delayMs ?? 1_000)
    if (order?.fault === 'error_500') throw new CallFailure('not_known', 'server_error', `${system} answered with a failure of its own.`, true)
    if (order?.fault === 'wrong_shape') throw new CallFailure('unusable', 'bad_answer', `${system} gave an answer that is none.`)
    const outcome = await work()
    if (order?.fault === 'lost_answer') throw new CallFailure('not_known', 'connection_lost', `The connection to ${system} broke before the answer was there.`, true)
    return outcome
  } catch (error) {
    if (error instanceof CallFailure) return outcomeOf(error, way)
    throw error
  }
}
