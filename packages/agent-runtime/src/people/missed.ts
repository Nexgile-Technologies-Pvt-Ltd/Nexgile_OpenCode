/** What waits for an owner and was told to people who have left since, or who do not have the role any more. */
import { type AreaTx, listNoticeReaders, type PersonInArea, type Told } from '../store/index.ts'
import { peopleNamed } from './change.ts'

/**
 * Those of these messages that none of `people` has got: whoever follows their readers has not heard of it, so it is told once more. `people` are
 * those whom it is about today. A message of which nothing is kept any more counts as heard, and with nobody there is nobody to tell.
 */
export async function missedBy(tx: AreaTx, people: readonly Pick<PersonInArea, 'id'>[], messageIds: ReadonlyArray<string | null>): Promise<Set<string>> {
  const asked = [...new Set(messageIds)].filter((id) => id !== null)
  if (people.length === 0 || asked.length === 0) return new Set()
  const now = new Set(people.map(({ id }) => id))
  const readers = await listNoticeReaders(tx, asked)
  return new Set(asked.filter((id) => readers.get(id)?.every((reader) => !now.has(reader)) ?? false))
}

export interface Missed {
  owner: string
  /** Who that is today. */
  people: PersonInArea[]
  missed: Told[]
}

/** Of what the owners were told: what nobody has heard who is the owner today. While nobody is the owner, that is all that somebody had heard. */
export async function missedOf(tx: AreaTx, told: readonly Told[]): Promise<Missed[]> {
  const found: Missed[] = []
  for (const [owner, all] of Map.groupBy(told, (one) => one.owner)) {
    const people = await peopleNamed(tx, [owner])
    const unheard = await missedBy(tx, people, all.map(({ messageId }) => messageId))
    const missed = all.filter(({ messageId }) => (people.length === 0 ? messageId !== null : messageId === null || unheard.has(messageId)))
    if (missed.length > 0) found.push({ owner, people, missed })
  }
  return found
}
