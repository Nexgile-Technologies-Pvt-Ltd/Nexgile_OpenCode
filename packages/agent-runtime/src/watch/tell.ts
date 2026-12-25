/**
 * Who hears of what a watch over the business map has found: the owners of the entries by email, all entries of a round in one, and the
 * operators, who see it in their list of troubles.
 */
import { randomUUIDv7 } from 'bun'
import type { Clock } from '../contracts/index.ts'
import { OPERATOR_ROLE, peopleNamed } from '../people/index.ts'
import { addNotices, addTrouble, type AreaTx, type FindingRow, holdEntryStates, listFindings, setLookMessage, type SourceLookRow, tellFindings } from '../store/index.ts'
import { TELL_UNSEEN_AFTER_MS } from './decide.ts'
import type { EntryInUse } from './entries.ts'
import { reasonOfFinding } from './words.ts'

/** A trouble is one paragraph. */
const MOST_NAMED = 10
export const listed = (all: readonly string[]): string => `${all.slice(0, MOST_NAMED).join(' ')}${all.length > MOST_NAMED ? ` And ${all.length - MOST_NAMED} more.` : ''}`

/** One email to each owner for everything that is new to them. Answers with how many entries they were told about. */
export async function tellOwners(tx: AreaTx, clock: Pick<Clock, 'now'>): Promise<number> {
  await holdEntryStates(tx)
  const news = await listFindings(tx, { states: ['asked', 'stopped'], notTold: true })
  const at = clock.now()
  for (const [owner, findings] of Map.groupBy(news, (one) => one.owner)) {
    const people = await peopleNamed(tx, [owner])
    const messageId = people.length > 0 ? randomUUIDv7() : null
    await tellFindings(tx, findings, messageId, at)
    if (messageId !== null) await addNotices(tx, { about: 'map', id: messageId }, 'changed', people.map(({ id }) => id), at)
    else await addTrouble(tx, { code: 'map.nobody', about: { owner }, message: `Entries of the business map need their owner, and there is nobody here who is "${owner}". Give somebody the role, or have another owner written into the package. ${listed(findings.map(nameOf))}`, at })
  }
  for (const stopped of Map.groupBy(news.filter(({ state }) => state === 'stopped'), ({ kind, source }) => `${kind} ${source}`).values()) {
    const { kind, source } = stopped[0]!
    await addTrouble(tx, { code: 'map.stopped', about: kind === 'dates' ? { kind } : { kind, source }, message: `Entries of the business map are not used until their owners have confirmed them. ${listed(stopped.map((one) => `${nameOf(one)} ${reasonOfFinding(one)}`))}`, at })
  }
  return news.length
}

const nameOf = ({ package: name, entry, owner }: FindingRow): string => `"${entry}" of the package "${name}" (owner: ${owner}).`

/** After three days without a look, the owners of the entries that rest on the source and the operators hear of it once. */
export async function tellUnseen(tx: AreaTx, look: SourceLookRow, entries: readonly EntryInUse[], at: Date): Promise<boolean> {
  if (look.messageId !== null || at.getTime() - look.unseenSince.getTime() < TELL_UNSEEN_AFTER_MS) return false
  const id = randomUUIDv7()
  await setLookMessage(tx, look, id)
  const people = await peopleNamed(tx, [...new Set([OPERATOR_ROLE, ...entries.map(({ owner }) => owner)])])
  await addNotices(tx, { about: 'map', id }, 'no_look', people.map((one) => one.id), at)
  const { kind, source, failures, why } = look
  await addTrouble(tx, { code: 'map.no_look', about: { kind, source }, message: `Nobody could look at the ${kind} "${source}" for three days (${failures} times), so nobody notices when one of the ${entries.length} entries that rest on it is not right any more. The last reason: ${why}`, at })
  return true
}
