import { partyOf } from '@nexgile/agent-spec/mail-addresses'
import { passersIn } from '@nexgile/agent-spec/passed-on'
import type { Json } from '../contracts/index.ts'
import { type Store, whoIsOurs } from '../store/index.ts'

const NOBODY = (): boolean => false

/**
 * Who of those who have passed a mail on in these values belongs to the company: they have a role in the area, or an address at the company of somebody who has one
 * (docs/agents/passed-on.md). Nobody is looked up where nobody has passed anything on.
 */
export async function colleaguesIn(store: Pick<Store, 'inArea'>, areaId: string, values: readonly (Json | undefined)[]): Promise<(address: string) => boolean> {
  const passers = passersIn(values)
  if (passers.length === 0) return NOBODY
  const own = new Set((await store.inArea(areaId, (tx) => whoIsOurs(tx, passers), 'people.ours')).map(partyOf))
  return (address) => own.has(partyOf(address))
}
