/** SRC-10 (#913): what wakes who waits for a relay in this process (signed-link/signals.ts). */
import { LinkSignals } from '../signed-link/signals.ts'

/** Payload: a relay's id. It has an order to take. */
export const RELAY_ORDERS_CHANNEL = 'relay_orders'
/** Payload: an order's id. It was answered. */
export const RELAY_ANSWERS_CHANNEL = 'relay_answers'

export class RelaySignals extends LinkSignals {
  constructor(deps: ConstructorParameters<typeof LinkSignals>[0]) {
    super(deps, [RELAY_ORDERS_CHANNEL, RELAY_ANSWERS_CHANNEL])
  }
}
