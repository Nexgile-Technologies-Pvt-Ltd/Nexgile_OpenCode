/** The approved pages of an area, for the gateway (KDL-5). */
import type { Clock } from '../contracts/index.ts'
import { listApprovedPages, noteSeenVersions, type Store } from '../store/index.ts'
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
    await this.deps.store.inArea(areaId, (tx) => noteSeenVersions(tx, connection, versions, this.deps.clock.now()), 'pages.seen')
  }
}
