/**
 * PLT-17's `agent_chat_attachment` object class (AGT-4.2): the files a person attaches to an Ask the agent question, in
 * the `objects` bucket, at most 25 MB, of the knowledge formats and the four image types, counted toward the storage
 * quota and kept as long as their chat. Each object's `owner_ref` is `agent_chat:<chatId>`, and one
 * `spec_agent_chat_attachments` row (attachments.ts) says what the file is and how far it got.
 *
 * A class of its own: SPC-17's sweep deletes every `spec_attachment` object without a `spec_attachments` row, and a
 * knowledge object belongs to a knowledge file.
 *
 * - `canRead` (PLT-17's `objects.get` and `objects.downloadUrl`): the chat's owner only, while the chat is not deleted
 *   (chats are personal: nobody else, an Admin neither). Anyone else gets PLT-17's 404.
 * - `onReady` (in `storage.verify`'s transaction that makes the object `ready`): the attachment, still `uploading`,
 *   becomes `processing` and `agent_chat.attachments.extract` is queued, which converts it.
 * - `onRejected`: PLT-17's own check refused the upload (size, type or SHA-256): the attachment is `refused` with
 *   `upload_rejected`.
 */
import { createJobQueue, type Db, type OrgTx, type Tx } from '@nexgile/db'
import { AGENT_CHAT_ATTACHMENT_TYPES, AGENT_CHAT_LIMITS } from '@nexgile/platform-client'
import type { RequestContext } from '../../http/context.ts'
import type { ObjectClassSpec, ObjectRow } from '../../modules/storage/classes.ts'

export const AGENT_CHAT_ATTACHMENT_CLASS = 'agent_chat_attachment'
export const AGENT_CHAT_EXTRACT_JOB = 'agent_chat.attachments.extract'

const OWNER_REF = /^agent_chat:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/

export const agentChatOwnerRef = (chatId: string): string => `agent_chat:${chatId}`

/** The chat id of an `agent_chat:<id>` owner reference, or null. */
export function chatIdOfOwnerRef(ownerRef: string | null | undefined): string | null {
  return OWNER_REF.exec(ownerRef ?? '')?.[1] ?? null
}

interface ObjectAttachment {
  id: string
  chatId: string
  userId: string
  status: string
  chatDeleted: boolean
}

async function attachmentOfObject(tx: OrgTx | Tx, orgId: string, objectId: string, opts: { forUpdate?: boolean } = {}): Promise<ObjectAttachment | null> {
  const rows = opts.forUpdate
    ? await tx.named('specs.agent_chat.attachments.of_object_lock')<ObjectAttachment>`
        select a.id, a.chat_id as "chatId", a.user_id as "userId", a.status, (c.deleted_at is not null) as "chatDeleted"
        from spec_agent_chat_attachments a join spec_agent_chats c on c.org_id = a.org_id and c.id = a.chat_id
        where a.object_id = ${objectId} and a.org_id = ${orgId}
        for update of a`
    : await tx.named('specs.agent_chat.attachments.of_object')<ObjectAttachment>`
        select a.id, a.chat_id as "chatId", a.user_id as "userId", a.status, (c.deleted_at is not null) as "chatDeleted"
        from spec_agent_chat_attachments a join spec_agent_chats c on c.org_id = a.org_id and c.id = a.chat_id
        where a.object_id = ${objectId} and a.org_id = ${orgId}`
  return rows[0] ?? null
}

/** The class's read rule: the chat's owner, while the chat is not deleted. */
export async function canReadChatAttachmentObject(ctx: Pick<RequestContext, 'principal' | 'org'>, object: ObjectRow): Promise<boolean> {
  const chatId = chatIdOfOwnerRef(object.ownerRef)
  const tx = ctx.org?.tx
  if (!chatId || !tx || !object.orgId || object.orgId !== tx.orgId) return false
  const me = ctx.principal.kind === 'user' ? ctx.principal.userId : null
  if (!me) return false
  const a = await attachmentOfObject(tx, object.orgId, object.id)
  return a !== null && a.chatId === chatId && a.userId === me && !a.chatDeleted
}

/** Enqueues only inside the transaction that made the object ready, so it never opens a connection of its own. */
const IN_TX = createJobQueue(
  new Proxy({} as Db, {
    get() {
      throw new Error(`${AGENT_CHAT_EXTRACT_JOB} is enqueued in the transaction of storage.verify only`)
    },
  }),
)

/** `onReady`: an attachment still `uploading` goes to the conversion. */
export async function chatAttachmentObjectReady(tx: OrgTx | Tx, object: ObjectRow): Promise<void> {
  if (!object.orgId) return
  const a = await attachmentOfObject(tx, object.orgId, object.id, { forUpdate: true })
  if (!a || a.status !== 'uploading') return
  await tx.named('specs.agent_chat.attachments.processing')`
    update spec_agent_chat_attachments set status = 'processing' where id = ${a.id} and org_id = ${object.orgId} and status = 'uploading'`
  await IN_TX.enqueue(
    { kind: AGENT_CHAT_EXTRACT_JOB, orgId: object.orgId, payload: { orgId: object.orgId, attachmentId: a.id }, dedupeKey: `agent-chat-attachment-extract:${a.id}` },
    tx as Tx & { orgId?: string },
  )
}

/** `onRejected`: PLT-17 refused the upload (another size, type or SHA-256 than the one declared). */
export async function chatAttachmentObjectRejected(tx: OrgTx | Tx, object: ObjectRow): Promise<void> {
  if (!object.orgId) return
  const a = await attachmentOfObject(tx, object.orgId, object.id, { forUpdate: true })
  if (!a || a.status !== 'uploading') return
  await tx.named('specs.agent_chat.attachments.upload_rejected')`
    update spec_agent_chat_attachments set status = 'refused', reason = 'upload_rejected' where id = ${a.id} and org_id = ${object.orgId} and status = 'uploading'`
}

/** The class as PLT-17's registry holds it (modules/storage/classes.ts). */
export const AGENT_CHAT_ATTACHMENT_OBJECT_CLASS: ObjectClassSpec = {
  bucket: 'objects',
  owner: 'AGT-4.2',
  maxBytes: AGENT_CHAT_LIMITS.attachmentMaxBytes,
  contentTypes: AGENT_CHAT_ATTACHMENT_TYPES,
  uploadedBy: 'browser',
  retentionDays: null,
  countsTowardQuota: true,
  canRead: canReadChatAttachmentObject,
  onReady: chatAttachmentObjectReady,
  onRejected: chatAttachmentObjectRejected,
}
