/** The approved pages of an area, for the gateway (KDL-5). */
import { randomUUIDv7 } from 'bun'
import type { Clock } from '../contracts/index.ts'
import { peopleNamed } from '../people/index.ts'
import { addNotices, addTrouble, type AreaTx, listApprovedPages, noteSeenVersions, type PageName, setPagesMessage, type Store } from '../store/index.ts'
import type { PageApproval } from './found.ts'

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
        const news = await noteSeenVersions(tx, connection, versions, at)
        if (news.length > 0) await tellOwners(tx, connection, news, at)
      },
      'pages.seen',
    )
  }
}

/** One email to each owner for everything that is new to them: until they look at the new version, nobody decides with the page. */
async function tellOwners(tx: AreaTx, connection: string, news: readonly PageName[], at: Date): Promise<void> {
  const pages = (await listApprovedPages(tx, { connection, isNewer: true })).filter(({ page }) => news.some((one) => one.page === page))
  for (const [owner, own] of Map.groupBy(pages, (one) => one.owner)) {
    const people = await peopleNamed(tx, [owner])
    if (people.length === 0) {
      await addTrouble(tx, { code: 'pages.nobody', about: { owner }, message: `Approved documents have a new version and are not used for decisions until their owner has looked at it, and there is nobody here who is "${owner}". Give somebody the role, or withdraw these pages.`, at })
      continue
    }
    const id = randomUUIDv7()
    await setPagesMessage(tx, own, id)
    await addNotices(tx, { about: 'page', id }, 'changed', people.map((one) => one.id), at)
  }
}
