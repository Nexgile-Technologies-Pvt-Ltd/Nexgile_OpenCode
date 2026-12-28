/**
 * That a guest was here (SGN-2): the audit log gets one entry a guest, document and day (`guest.document_read`), and
 * the Admins' overview the time of the last visit. Called by the authorizer for every request of a guest that was let
 * in, before its answer leaves: a read that cannot be recorded is not given.
 */
import type { Db, OrgTx } from '@nexgile/db'
import type { AuditSink } from '../../audit/sink.ts'
import type { GuestVisit } from '../../authz/authorize.ts'
import { dayOf } from './store.ts'

/** The last visit is written this often at the most. */
const SEEN_EVERY_MS = 60_000
/** What this process remembers it wrote; forgotten as a whole when it is full (the database keeps out a second entry). */
const REMEMBERED = 20_000

/** The document an object of a guest's request belongs to. */
async function documentOf(tx: OrgTx, resource: NonNullable<GuestVisit['resource']>): Promise<string | null> {
  if (resource.type === 'spec_document_shared') return resource.id
  const from =
    resource.type === 'spec_attachment'
      ? tx.fragment`spec_attachments x where x.org_id = ${tx.orgId} and x.id = ${resource.id}`
      : resource.type === 'spec_drawing'
        ? tx.fragment`spec_drawings x where x.org_id = ${tx.orgId} and x.id = ${resource.id}`
        : resource.type === 'spec_comment_thread'
          ? tx.fragment`spec_comment_threads x where x.org_id = ${tx.orgId} and x.id = ${resource.id}`
          : resource.type === 'spec_comment'
            ? tx.fragment`spec_comment_threads x join spec_comments c on c.org_id = x.org_id and c.thread_id = x.id where x.org_id = ${tx.orgId} and c.id = ${resource.id}`
            : null
  if (!from) throw new Error(`guests: no document for a ${resource.type}`)
  const [row] = await tx.named('guests.visit_document')<{ id: string | null }>`select x.document_id::text as id from ${from}`
  return row?.id ?? null
}

export function guestVisits(env: { db: Db; now: () => number; audit: AuditSink }): (visit: GuestVisit) => Promise<void> {
  const done = new Map<string, number>()
  const remember = (key: string, until: number) => {
    if (done.size >= REMEMBERED) done.clear()
    done.set(key, until)
  }
  return async (visit) => {
    const now = env.now()
    const day = dayOf(now)
    const endOfDay = Date.parse(`${day}T00:00:00.000Z`) + 86_400_000
    const seenKey = visit.guestId
    const readKey = visit.resource ? `${visit.guestId}:${visit.resource.type}:${visit.resource.id}` : null
    const seen = (done.get(seenKey) ?? 0) > now
    const read = readKey === null || (done.get(readKey) ?? 0) > now
    if (seen && read) return
    await env.db.withOrg(
      visit.orgId,
      async (tx) => {
        if (!seen) await tx.named('guests.seen')`update org_guests set last_seen_at = ${new Date(now)} where org_id = ${tx.orgId} and id = ${visit.guestId} and (last_seen_at is null or last_seen_at < ${new Date(now)})`
        const documentId = !read && visit.resource ? await documentOf(tx, visit.resource) : null
        if (!documentId) return
        const first = await tx.named('guests.read')`
          insert into org_guest_reads (org_id, guest_id, document_id, day) values (${tx.orgId}, ${visit.guestId}, ${documentId}, ${day}::date) on conflict do nothing returning 1`
        if (first.length === 0) return
        await env.audit.record(
          { orgId: tx.orgId, actor: { type: 'user', id: visit.userId }, action: 'guest.document_read', target: { type: 'spec_document', id: documentId }, outcome: 'success', requestId: null, ip: null, userAgent: null, details: { guest_id: visit.guestId } },
          tx,
        )
      },
      { userId: visit.userId, name: 'guests.visit' },
    )
    if (!seen) remember(seenKey, now + SEEN_EVERY_MS)
    if (readKey && !read) remember(readKey, endOfDay)
  }
}
