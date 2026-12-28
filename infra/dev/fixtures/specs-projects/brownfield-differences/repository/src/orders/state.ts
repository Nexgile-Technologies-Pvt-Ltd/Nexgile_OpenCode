export const ORDER_STATES = ['new', 'paid', 'sent'] as const
export type OrderState = (typeof ORDER_STATES)[number]

export function next(state: OrderState): OrderState {
  return ORDER_STATES[Math.min(ORDER_STATES.indexOf(state) + 1, ORDER_STATES.length - 1)]!
}
