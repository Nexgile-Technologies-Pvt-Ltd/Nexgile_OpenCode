/**
 * The last day of the access keys of an area. After it each call with the key is refused, so the program, the worker or the agent behind it
 * stands still from one moment to the next. The operators read it 14 days before, and once more when a key that was in use has ended.
 */
import type { Clock } from '../contracts/index.ts'
import { dayOf, END_NOTICE_DAYS, momentOf } from '../ledger/index.ts'
import { type AccessKeyRow, getArea, listEndingKeys, settleTroubles, type Store } from '../store/index.ts'

const DAY = 86_400_000
/** A key that nothing came with for so long has no program any more. A report for each quarter still has one. */
export const UNUSED_DAYS = 100
/** So shortly before its end it was used: then its program needed it until the end, and nobody gave it another one. */
const USED_TO_THE_END_DAYS = 7

/** Looks at the keys of an area, once an hour. Several programs may do it at the same moment: each thing is said once. */
export async function tellKeyEnds({ store, clock }: { store: Pick<Store, 'inArea'>; clock: Pick<Clock, 'now'> }, areaId: string): Promise<void> {
  const at = clock.now()
  const days = (count: number) => new Date(at.getTime() + count * DAY)
  await store.inArea(areaId, async (tx) => {
    const { timeZone } = (await getArea(tx))!
    const found = await listEndingKeys(tx, { from: days(-END_NOTICE_DAYS), until: days(END_NOTICE_DAYS), usedSince: days(-UNUSED_DAYS) })
    const news = found.filter((key) => {
      const [end, used] = [key.endsAt.getTime(), key.lastUsedAt!.getTime()]
      // whoever made a key for a few days knows when it ends
      return end > at.getTime() ? end - key.createdAt.getTime() > END_NOTICE_DAYS * DAY : end - used <= USED_TO_THE_END_DAYS * DAY
    })
    await settleTroubles(tx, 'key.ends_soon', news.map((key) => ({ about: { key: key.id, state: key.endsAt > at ? 'ends' : 'ended' }, message: wordsFor(key, at, timeZone) })), at, { firstWordsStay: true })
  }, 'access_keys.ends')
}

function wordsFor(key: AccessKeyRow, at: Date, timeZone: string): string {
  const { name, start, worker, agent, role, createdBy, createdByName, endsAt, lastUsedAt } = key
  const holder = worker ? `of an action worker for "${worker.connection}"` : agent ? `of the agent "${agent.agent}" of the package "${agent.package}", which was built with another kit` : `of a program with the role ${role}`
  const isOver = endsAt <= at
  const refused = `${isOver ? 'Since then' : 'From then on'} each call with it is refused`
  const effect = worker ? `${refused}, and the calls of its functions wait for another worker` : agent ? `${refused}, and the cases of the agent stay where they are` : refused
  const next = `An administrator makes a new one on the page "People and keys" and gives it to whoever ${isOver ? 'used this one.' : 'uses this one. Then take this one back there.'}`
  return `The access key "${name}" (${start}…) ${holder}, made by ${createdByName ?? createdBy}, ${isOver ? 'ended' : 'ends'} on ${momentOf(endsAt, timeZone)}. It was in use on ${dayOf(lastUsedAt!, timeZone)}. ${effect}. ${next}`
}
