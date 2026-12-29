/** The package `shop` with a start by events, active in the area `finance`, for the tests of the addresses for events (FLW-2, #2063). */
import { workflow } from '@nexgile/agent-runtime/triggers/testing'
import type { Program } from '../program.ts'
import { activate } from './orders.ts'

export const ADDRESSES = '/api/v1/areas/finance/event-addresses'
/** Its setting is `eventAddresses.shop_returns_shop`, and its address `/api/v1/events/finance.shop.returns.shop`. */
export const BY_SHOP = 'shop.returns.shop'

export const shopFiles = (): Record<string, string> => workflow({ triggers: '- { id: by-hand, kind: manual }\n  - { id: shop, kind: event, title: Returned orders, proof: signature }' })

function once<T>(make: (program: Program) => Promise<T>): (program: Program) => Promise<T> {
  const made = new WeakMap<Program, Promise<T>>()
  return (program) => {
    const found = made.get(program) ?? make(program)
    made.set(program, found)
    return found
  }
}
/** Installs and activates it once for each program. */
export const shopIn = once((program) => activate(program, shopFiles(), 'finance', 'shop'))
/** The line of an example that was sent to it. */
export const arrivalIn = once(async (program): Promise<string> => {
  await shopIn(program)
  const by = { kind: 'person', id: 'nobody' } as const
  await program.runtime.eventAddresses.putSecret('finance', BY_SHOP, by)
  const answer = await program.runtime.eventAddresses.example('finance', BY_SHOP, by, { event: 'order.returned', body: '{"order":"A-7"}', contentType: 'application/json', id: 'example-1' })
  if (typeof answer === 'string' || answer.kind !== 'taken') throw new Error(`No example was taken: ${JSON.stringify(answer)}`)
  return answer.events[0]!.arrivalId!
})
