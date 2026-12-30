import type { OrderedLine } from '../../../packages/common/src/events.ts'
import type { Cents } from '../../../packages/common/src/money.ts'

/**
 * submitted: the customer can still change their mind. checking: the hall looks whether everything is there.
 * confirmed: the card is being charged. refused: the card was refused and the customer can pay again.
 */
export type Status = 'submitted' | 'checking' | 'confirmed' | 'refused' | 'paid' | 'shipped' | 'cancelled'

export interface Address {
  name: string
  street: string
  postcode: string
  town: string
}

export interface OrderLine extends OrderedLine {
  category: string
}

export interface Order {
  /** The order number, such as QF-2026-000123. */
  id: string
  customerId: string
  email: string
  placedAt: string
  /** Until then the customer can change their mind. */
  graceUntil: string
  status: Status
  lines: OrderLine[]
  goods: Cents
  voucher: { code: string; worth: Cents } | null
  delivery: Cents
  total: Cents
  address: Address
  cardId: string
  /** A refused order waits so long for another card. */
  waitsUntil: string | null
  shippedAt: string | null
  history: Array<{ at: string; status: Status; why: string | null }>
}

export function moved(order: Order, status: Status, at: Date, why: string | null = null): Order {
  return { ...order, status, history: [...order.history, { at: at.toISOString(), status, why }] }
}
