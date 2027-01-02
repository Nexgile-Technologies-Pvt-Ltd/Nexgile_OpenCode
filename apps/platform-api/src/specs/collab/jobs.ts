/**
 * The co-editing jobs of the worker role.
 *
 * - `specs.collab.tickets_cleanup` (SPC-02 step 5), hourly, deletes every organisation's collaboration tickets made
 *   more than a day ago (used or not; a ticket lives 60 s).
 * - `specs.collab.copies` (WLK-4), every minute, writes the Markdown copy of the documents whose room ended before it
 *   did: the server was killed in the 2 to 10 seconds between the two. A room that opens such a document writes the copy
 *   (SOU-3); without this job, export, search, the checks and the agents would read the old words until somebody opens it.
 *   It passes over what is deleted, and looks at each change once. So what is brought back has a job of its own (`startRestoredCopies`).
 */
import type { Db, OrgTx } from '@nexgile/db'
import type { JobRegistry } from '../../jobs/registry.ts'
import type { Logger } from '../../observability/logger.ts'
import { onSpecsActivity, type SpecsActivityEntry } from '../activity.ts'
import { activeCollabService, type CollabService } from './service.ts'

export const TICKETS_CLEANUP_JOB = 'specs.collab.tickets_cleanup'
export const TICKETS_CLEANUP_EVERY_SECONDS = 3600
const DAY_MS = 86_400_000

/** Deletes tickets older than a day across organisations; returns how many. */
export async function cleanupTickets(db: Db, nowMs: number): Promise<number> {
  const cutoff = new Date(nowMs - DAY_MS)
  const rows = await db.system('retention.sweep', (tx) => tx.named('specs.collab.tickets.cleanup')`delete from spec_collab_tickets where created_at < ${cutoff} returning 1`, {
    name: 'specs.collab.tickets.cleanup',
  })
  return rows.length
}

export const COPIES_JOB = 'specs.collab.copies'
export const COPIES_EVERY_SECONDS = 60
/** How old a stored change is before its missing copy is this job's: the room that stored it writes the copy within 10 s. */
const COPY_IS_LATE_MS = 60_000
/** Documents read at a time. */
const COPIES_BATCH = 200
/** How many runs try a document whose copy cannot be written; it then waits for whoever opens it. */
const COPY_TRIES = 5

type Copier = Pick<CollabService, 'writeCopy'>

/**
 * Finds the documents with stored changes that their Markdown copy does not have, and has each copy written. It looks
 * through each stored change once: the first run of a process reads all that are kept, a later one those since. A change
 * that leaves the Markdown as it is (a suggestion's mark) is newer than the copy for ever, and is compared this once.
 */
export class LateCopies {
  private seen = 0n
  private readonly again = new Map<string, { orgId: string; tries: number }>()

  async run(db: Db, service: Copier, nowMs: number, log: Pick<Logger, 'warn'>): Promise<{ looked: number; written: number; failed: number }> {
    const out = { looked: 0, written: 0, failed: 0 }
    const late = new Date(nowMs - COPY_IS_LATE_MS)
    for (const [documentId, { orgId }] of [...this.again]) await this.copy(service, orgId, documentId, out, log)
    for (;;) {
      const { found, seen } = await this.next(db, late)
      for (const d of found) await this.copy(service, d.orgId, d.documentId, out, log)
      this.seen = seen
      if (found.length < COPIES_BATCH) return out
    }
  }

  private async next(db: Db, late: Date): Promise<{ found: Array<{ orgId: string; documentId: string }>; seen: bigint }> {
    return db.system(
      'specs.collab.copies',
      async (tx) => {
        const from = this.seen.toString()
        const [last] = await tx.named('specs.collab.copies.last')<{ id: string }>`select coalesce(max(id), 0)::text as id from spec_document_updates`
        const to = last?.id ?? '0'
        // The ids are given in the order of the writes, the times are those of the transactions' starts: whatever is not late yet is looked at next time.
        const [upTo] = await tx.named('specs.collab.copies.up_to')<{ id: string }>`
          select coalesce(min(id) filter (where created_at >= ${late}) - 1, ${to}::bigint)::text as id
          from spec_document_updates where id > ${from}::bigint and id <= ${to}::bigint`
        const seen = BigInt(upTo?.id ?? to)
        const found = await tx.named('specs.collab.copies.find')<{ orgId: string; documentId: string; last: string }>`
          select u.org_id as "orgId", u.document_id as "documentId", max(u.id)::text as last
          from spec_document_updates u join spec_documents d on d.org_id = u.org_id and d.id = u.document_id
          where u.id > ${from}::bigint and u.id <= ${seen.toString()}::bigint and d.deleted_at is null
            and u.created_at > coalesce(d.text_changed_at, d.created_at)
          group by 1, 2 order by max(u.id) limit ${COPIES_BATCH}`
        return { found, seen: found.length < COPIES_BATCH ? (seen > this.seen ? seen : this.seen) : BigInt(found[found.length - 1]?.last ?? from) }
      },
      { name: 'specs.collab.copies' },
    )
  }

  private async copy(service: Copier, orgId: string, documentId: string, out: { looked: number; written: number; failed: number }, log: Pick<Logger, 'warn'>): Promise<void> {
    out.looked++
    const result = await service.writeCopy(orgId, documentId).catch((err: unknown) => {
      log.warn('Markdown copy of a document not written', { event: 'specs.collab.copy_failed', document_id: documentId, err })
      return 'failed' as const
    })
    if (result === 'failed') {
      out.failed++
      const tries = (this.again.get(documentId)?.tries ?? 0) + 1
      if (tries < COPY_TRIES) this.again.set(documentId, { orgId, tries })
      else this.again.delete(documentId)
      return
    }
    this.again.delete(documentId)
    if (result === 'written') out.written++
  }
}

export const RESTORED_COPIES_SUBSCRIBER = 'collab.restored'
const RESTORED_VERBS = ['specs.project.restored', 'specs.spec.restored', 'specs.project_document.restored', 'specs.design_document.restored', 'specs.contract.restored'] as const

/** The documents that this activity brought back and that have stored changes which their Markdown copy does not have. */
async function restoredWithoutCopy(tx: OrgTx, entry: SpecsActivityEntry): Promise<string[]> {
  const isIt = entry.verb === 'specs.project.restored' ? tx.fragment`d.project_id = ${entry.projectId}` : entry.verb === 'specs.spec.restored' ? tx.fragment`d.spec_id = ${entry.objectId}` : tx.fragment`d.id = ${entry.objectId}`
  const rows = await tx.named('specs.collab.copies.restored')<{ id: string }>`
    select d.id from spec_documents d left join specs s on s.org_id = d.org_id and s.id = d.spec_id
    where d.org_id = ${tx.orgId} and ${isIt} and d.deleted_at is null and s.deleted_at is null
      and exists (select 1 from spec_document_updates u where u.org_id = d.org_id and u.document_id = d.id and u.created_at > coalesce(d.text_changed_at, d.created_at))
    order by d.id`
  return rows.map((row) => row.id)
}

/**
 * What somebody typed in the last seconds before a document was deleted is stored, but its room ended before it wrote the Markdown copy:
 * there was no document any more. When the document, its spec or its project is brought back, the copy is written, so that export, search,
 * the checks and the agents read those words too. Returns a function that removes the subscriber (tests).
 */
export function startRestoredCopies(db: Db): () => void {
  return onSpecsActivity(RESTORED_COPIES_SUBSCRIBER, RESTORED_VERBS, async (entry) => {
    const service = activeCollabService(db)
    if (!service) return
    const ids = await db.withOrg(entry.orgId, (tx) => restoredWithoutCopy(tx, entry), { name: 'specs.collab.copies.restored' })
    let failed = 0
    for (const id of ids) if ((await service.writeCopy(entry.orgId, id)) === 'failed') failed++
    if (failed > 0) throw new Error(`The Markdown copies of ${failed} of ${ids.length} documents that were brought back could not be written`)
  })
}

export function registerCollabJobs(registry: JobRegistry): void {
  if (registry.has(TICKETS_CLEANUP_JOB)) return
  registry.register(TICKETS_CLEANUP_JOB, {
    samplePayload: {},
    schedule: { everySeconds: TICKETS_CLEANUP_EVERY_SECONDS },
    maxAttempts: 3,
    async handler(_payload, ctx) {
      const deleted = await cleanupTickets(ctx.db, ctx.now().getTime())
      ctx.log.info('Collaboration tickets cleaned up', { event: 'specs.collab.tickets_cleanup', deleted })
    },
  })

  const copies = new LateCopies()
  registry.register(COPIES_JOB, {
    samplePayload: {},
    schedule: { everySeconds: COPIES_EVERY_SECONDS },
    maxAttempts: 1,
    async handler(_payload, ctx) {
      const service = activeCollabService(ctx.db)
      if (!service) return
      const { looked, written, failed } = await copies.run(ctx.db, service, ctx.now().getTime(), ctx.log)
      if (written > 0 || failed > 0) ctx.log.warn('Markdown copies written late: a server ended before it wrote them', { event: 'specs.collab.copies', looked, written, failed })
    },
  })
}
