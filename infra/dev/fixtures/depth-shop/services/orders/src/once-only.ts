import { Refused } from '../../../packages/common/src/refused.ts'
import type { Table } from '../../../packages/common/src/table.ts'

export interface Answered {
  id: string
  /** Null while the first request is still at work. */
  orderId: string | null
}

const LOOK_EVERY_MS = 100
const LOOKS = 100

/** The same request a second time, after a double click or a lost answer, gets the order of the first one. */
export async function onceOnly(requests: Table<Answered>, requestId: string | null, make: () => Promise<{ id: string }>): Promise<string> {
  if (!requestId) return (await make()).id
  for (let looked = 0; !await requests.add({ id: requestId, orderId: null }); looked++) {
    const known = await requests.get(requestId)
    if (known?.orderId) return known.orderId
    if (looked === LOOKS) throw new Refused('still_working', 'We are still working on your order. Please look at "My orders" in a minute.', 503)
    await Bun.sleep(LOOK_EVERY_MS)
  }
  try {
    const { id } = await make()
    await requests.put({ id: requestId, orderId: id })
    return id
  } catch (error) {
    await requests.remove(requestId)
    throw error
  }
}
