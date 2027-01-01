/** USE-6 (#2470): who may hear the value of a number at this moment: whoever may ask for it themselves. */
import type { OrgTx } from '@nexgile/db'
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
/** Null: this person may not ask for it, so they hear neither its name nor its value. */
export async function hearingOf(env: Clock, tx: OrgTx, userId: string, numberId: string): Promise<Hearing | null> {
  const who = await numberAsker(tx, userId)
  const offer = who && offersOf(await openMap(tx, who, env.now())).get(numberId)
  return offer ? { who, offer } : null
}

/** All that they may ask for, by its id. */
export async function numbersOf(env: Clock, tx: OrgTx, userId: string): Promise<ReadonlyMap<string, NumberOffer> | null> {
  const who = await numberAsker(tx, userId)
  return who && offersOf(await openMap(tx, who, env.now()))
}
