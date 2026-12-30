/** The approved pages of an area, for the gateway and for the look of each hour (KDL-5). */
import { randomUUIDv7 } from 'bun'
import type { Clock } from '../contracts/index.ts'
import { missedBy, peopleNamed } from '../people/index.ts'
import { dayOf } from '../ledger/index.ts'
import { addNotices, type AreaTx, getArea, listApprovedPages, noteSeenVersions, type PageNeed, setPagesMessage, settleTroubles, type Store } from '../store/index.ts'
import type { PageApproval } from './found.ts'
import { needOf } from './holds.ts'

export interface ApprovedPages {
  /** What was approved of the documents of a connection, also what does not hold now. It rejects when nobody can say it. */
  of(areaId: string, connection: string): Promise<PageApproval[]>
  /** Somebody has seen documents in these versions. A page of which another one was approved is not used from now on. */
  seen(areaId: string, connection: string, versions: ReadonlyArray<{ page: string; version: string }>): Promise<void>
}

export class StoredPages implements ApprovedPages {
  constructor(private readonly deps: { store: Store; clock: Pick<Clock, 'now'> }) {}

  of(areaId: string, connection: string): Promise<PageApproval[]> {
    return this.deps.store.inArea(areaId, (tx) => listApprovedPages(tx, { connection }), 'pages.list')
  }

  async seen(areaId: string, connection: string, versions: ReadonlyArray<{ page: string; version: string }>): Promise<void> {
    if (versions.length === 0) return
    await this.deps.store.inArea(
      areaId,
      async (tx) => {
        const at = this.deps.clock.now()
        if ((await noteSeenVersions(tx, connection, versions, at)).length > 0) await tellOwners(tx, at)
      },
      'pages.seen',
    )
  }

  /** Once an hour: the last day of a page comes by itself. Several programs may do it at the same moment: each thing is said once. */
  async round(areaId: string): Promise<void> {
    await this.deps.store.inArea(areaId, (tx) => tellOwners(tx, this.deps.clock.now()), 'pages.round')
  }
}

/**
 * One email to each owner for everything that is new to them: another version, a last day that is near, and one that is over. While nobody has
 * the role, the operators read it instead, and the owner hears it as soon as there is one. So does whoever follows an owner who heard it.
 */
async function tellOwners(tx: AreaTx, at: Date): Promise<void> {
  const { timeZone } = (await getArea(tx))!
  const day = dayOf(at, timeZone)
  const needing = (await listApprovedPages(tx, { holds: true })).flatMap((page) => {
    const need = needOf(page, day, timeZone)
    return need === null ? [] : [{ ...page, need }]
  })
  const alone: Array<{ about: { owner: string }; message: string }> = []
  for (const [owner, own] of Map.groupBy(needing, (one) => one.owner)) {
    const people = await peopleNamed(tx, [owner])
    if (people.length === 0) alone.push({ about: { owner }, message: `There is nobody here who is "${owner}", the owner of approved documents: ${saidOf(own)}. Give somebody this role, or withdraw these documents.` })
    const missed = await missedBy(tx, people, own.map(({ messageId }) => messageId))
    const news = own.filter(({ need, told, messageId }) => need !== told || missed.has(messageId!))
    if (people.length === 0 || news.length === 0) continue
    const id = randomUUIDv7()
    await setPagesMessage(tx, news, id)
    await addNotices(tx, { about: 'page', id }, 'changed', people.map((one) => one.id), at)
  }
  await settleTroubles(tx, 'pages.nobody', alone, at)
}

const SAID: Record<PageNeed, [one: string, many: string]> = {
  newer: ['has a new version and is not used for decisions until its owner has looked at it', 'have a new version and are not used for decisions until their owner has looked at it'],
  over: ['is not used for decisions any more, because its last day is over', 'are not used for decisions any more, because their last day is over'],
  ends: ['has its last day soon', 'have their last day soon'],
}
const saidOf = (pages: ReadonlyArray<{ need: PageNeed }>): string =>
  (['newer', 'over', 'ends'] as const).flatMap((need) => {
    const count = pages.filter((one) => one.need === need).length
    return count === 0 ? [] : [`${count} ${SAID[need][count === 1 ? 0 : 1]}`]
  }).join('; ')
