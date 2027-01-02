/** The package `busy-shop`, active in the area `finance`, and the package of no other test: a program starts its workflow, and the second start from one sender within an hour waits until a person has looked (#2215). */
import { workflow } from '@nexgile/agent-runtime/triggers/testing'
import type { Program } from '../program.ts'
import { activate } from './orders.ts'

export const FROM_SHOP = 'busy-shop.returns.from-shop'

const active = new WeakMap<Program, Promise<string>>()

/** Two starts from a sender of their own. Gives the run of the second one. */
export async function heldIn(program: Program): Promise<string> {
  let made = active.get(program)
  const triggers = '- { id: from-shop, kind: api, from: "${input.email}", limit: { per_sender: 1 } }'
  if (!made) active.set(program, (made = activate(program, workflow({ triggers, more: '    email: { type: string, maxLength: 200 }\n' }), 'finance', 'busy-shop')))
  await made
  const email = `${crypto.randomUUID()}@shop.test`
  const start = async (): Promise<string> => {
    const result = await program.runtime.starts.start({ areaId: 'finance', package: 'busy-shop', workflow: 'returns', input: { order: crypto.randomUUID(), email }, by: { kind: 'api', id: 'key-of-shop' } })
    if (result.kind !== 'started') throw new Error(JSON.stringify(result))
    return result.runId
  }
  await start()
  return start()
}
