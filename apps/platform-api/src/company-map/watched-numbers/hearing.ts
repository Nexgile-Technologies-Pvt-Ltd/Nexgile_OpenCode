/** USE-6 (#2470): who may hear the value of a number at this moment: whoever may ask for it themselves. */
import type { OrgTx } from '@nexgile/db'
import { openSources } from '../access.ts'
import { openMap } from '../across/map.ts'
import { type NumberAsker, numberAsker } from '../numbers/chosen.ts'
import { type NumberOffer, offersOf } from '../numbers/offers.ts'

interface Clock {
  now(): number
}
export interface Hearing {
  who: NumberAsker
  offer: NumberOffer
}

/**
 * Which of these numbers somebody may ask for, for as many people as are looked at in one transaction. Two people who may ask the same sources and read the same documents have the same map, and
 * to read one with thousands of entries takes longer than everything else here. So each of these maps is opened once, however many people and numbers there are.
 */
export function hearingsOf(env: Clock, tx: OrgTx, numberIds: readonly string[]): (userId: string) => Promise<(numberId: string) => Hearing | null> {
  const wanted = new Set(numberIds)
  const maps = new Map<string, Promise<ReadonlyMap<string, NumberOffer>>>()
  const people = new Map<string, Promise<(numberId: string) => Hearing | null>>()
  const look = async (userId: string): Promise<(numberId: string) => Hearing | null> => {
    const who = await numberAsker(tx, userId)
    if (!who) return () => null
    const { all, keys, closed } = await openSources(tx, who)
    const sees = JSON.stringify([all, [...keys].sort(), [...closed].sort()])
    if (!maps.has(sees)) maps.set(sees, openMap(tx, who, env.now()).then((map) => offersOf(map, wanted)))
    const offers = await maps.get(sees)!
    return (numberId) => { const offer = offers.get(numberId); return offer ? { who, offer } : null }
  }
  return (userId) => {
    if (!people.has(userId)) people.set(userId, look(userId))
    return people.get(userId)!
  }
}

/** Null: this person may not ask for it, so they hear neither its name nor its value. */
export const hearingOf = async (env: Clock, tx: OrgTx, userId: string, numberId: string): Promise<Hearing | null> => (await hearingsOf(env, tx, [numberId])(userId))(numberId)

/** All that they may ask for, by its id. */
export async function numbersOf(env: Clock, tx: OrgTx, userId: string): Promise<ReadonlyMap<string, NumberOffer> | null> {
  const who = await numberAsker(tx, userId)
  return who && offersOf(await openMap(tx, who, env.now()))
}
