/**
 * Fan-out across instances (SPC-02 step 6). Every API instance that holds a room for a document must see what the
 * other instances store for it, and the presence of their people.
 *
 * - Updates: the group commit sends `NOTIFY spec_collab, '<document_id>:<last_update_id>:<instance>'` in its own
 *   transaction (`select pg_notify(...)`, delivered when it commits; ids only). An instance that holds a room for
 *   the document reads the updates after the last id it applied and applies them with origin `remote` (not stored
 *   again, not sent back). The instance id lets the sender skip its own notifications.
 * - Order: group commits of one document lock its row (`for no key update`, persistence.ts), so ids of a document
 *   are taken in commit order and a reader that sees one update sees every earlier one: "everything after my last
 *   id" never skips an update. A compaction past that id is read as its snapshot.
 * - Notifications are hints (PLT-02): every room also reads every 5 s, and every room reads again after
 *   `Db.listen` subscribes again (`specs.collab.fanout_reconnected`). A lost notification delays an edit by at most
 *   the poll, never loses it.
 * - Awareness: `Db.notify('spec_collab_awareness', '<document_id>:<instance>:<base64 update>')` outside any
 *   transaction, when the payload is under 6 KB (PostgreSQL's limit is 8000 bytes); a bigger one stays local (a
 *   cursor, not text).
 */
import type { OrgTx } from '@nexgile/db'

export const COLLAB_UPDATES_CHANNEL = 'spec_collab'
export const COLLAB_AWARENESS_CHANNEL = 'spec_collab_awareness'

/** Largest awareness notification payload (bytes of the whole payload). */
export const MAX_AWARENESS_PAYLOAD = 6 * 1024

/** How often each room reads what other instances stored, in case a notification was lost. */
export const FANOUT_POLL_MS = 5000

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const INSTANCE = /^[A-Za-z0-9_-]{1,40}$/

/** A random id of this process, carried by its notifications. */
export function newInstanceId(): string {
  return Buffer.from(crypto.getRandomValues(new Uint8Array(12))).toString('base64url')
}

/** `<documentId>:<lastId>:<instance>`, and `:<receivedAt>` (epoch ms of the batch's oldest update) when known. */
export function encodeUpdatesPayload(documentId: string, lastId: bigint, instanceId: string, receivedAt?: number): string {
  const at = receivedAt !== undefined && Number.isSafeInteger(receivedAt) && receivedAt > 0 ? `:${receivedAt}` : ''
  return `${documentId}:${lastId}:${instanceId}${at}`
}

export interface UpdatesNotification {
  documentId: string
  lastId: bigint
  instanceId: string | null
  receivedAt: number | null
}

export function parseUpdatesPayload(payload: string): UpdatesNotification | null {
  const [documentId, last, instanceId, at, ...rest] = payload.split(':')
  if (rest.length > 0 || !documentId || !UUID.test(documentId) || !last || !/^[1-9][0-9]{0,18}$/.test(last)) return null
  if (instanceId !== undefined && !INSTANCE.test(instanceId)) return null
  if (at !== undefined && !/^[1-9][0-9]{0,15}$/.test(at)) return null
  return { documentId, lastId: BigInt(last), instanceId: instanceId ?? null, receivedAt: at === undefined ? null : Number(at) }
}

/** In the group commit's transaction: the notification other instances read the new updates from. */
export async function notifyUpdatesInTx(tx: OrgTx, documentId: string, lastId: bigint, instanceId: string, receivedAt?: number): Promise<void> {
  await tx.named('specs.collab.fanout.notify')`select pg_notify(${COLLAB_UPDATES_CHANNEL}, ${encodeUpdatesPayload(documentId, lastId, instanceId, receivedAt)})`
}

/** The awareness notification of an update, or null when it is too large to send. */
export function encodeAwarenessPayload(documentId: string, instanceId: string, update: Uint8Array): string | null {
  const payload = `${documentId}:${instanceId}:${Buffer.from(update).toString('base64')}`
  return payload.length <= MAX_AWARENESS_PAYLOAD ? payload : null
}

export function parseAwarenessPayload(payload: string): { documentId: string; instanceId: string; update: Uint8Array } | null {
  if (payload.length > MAX_AWARENESS_PAYLOAD) return null
  const m = /^([0-9a-f-]{36}):([A-Za-z0-9_-]{1,40}):([A-Za-z0-9+/]+={0,2})$/i.exec(payload)
  if (!m || !UUID.test(m[1] as string)) return null
  return { documentId: m[1] as string, instanceId: m[2] as string, update: new Uint8Array(Buffer.from(m[3] as string, 'base64')) }
}
