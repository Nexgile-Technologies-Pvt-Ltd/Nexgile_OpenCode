/**
 * SRC-13 (#916): an email that somebody sent to a project's address, `POST /api/v1/webhooks/mail`. It becomes a knowledge
 * file, `<subject>.eml`, and from there it is one like any other: read, checked for personal data and secrets, searched,
 * and its attached files are added beside it (`../attachments.ts`, DRD-11).
 *
 * In this order: the address → the switch → who sent it (sender.ts) → whether they may add files to the project, by the
 * confirmed address of their account → an email that came before is taken again and nothing happens → 50 a day for each
 * person → the limits of files. An email that is refused leaves nothing here but a count and a reason: whoever sent it hears
 * from their mail server that it was not taken, and not why. How often each reason was, whoever tries it with a real mailbox sees (SWI-2, try.ts).
 *
 * The file is the person's who sent it, as if they had uploaded it, and counts as a conversation (SRC-16): what somebody
 * said, on the day of the email.
 */
import { createHash } from 'node:crypto'
import type { Db, OrgTx } from '@nexgile/db'
import { KNOWLEDGE_MAIL_LIMITS, KNOWLEDGE_NAME_MAX_CHARS } from '@nexgile/platform-client'
import PostalMime from 'postal-mime'
import { ApiError } from '../../http/errors.ts'
import type { ObjectsService, ServerUploadRef } from '../../modules/storage/objects-service.ts'
import type { Logger } from '../../observability/logger.ts'
import type { Counter } from '../../observability/metrics.ts'
import { knowledgeActionsAt, memberByAddress } from '../authz.ts'
import { noteRefusal } from '../../specs/connection-tries/refusals.ts'
import { checkLimits, insertVersion, lockKnowledge, nextVersion, recordAdded, usageOf, type KnowledgeActor, type KnowledgeContext } from '../files.ts'
import { withoutAddresses } from '@nexgile/file-readers/email-addresses'
import { ownerRefOf } from '../object-ref.ts'
import { enqueueIngest } from '../queue.ts'
import { ensureFolderPath, freeName } from '../sources.ts'
import { cleanName } from '../sync-rules.ts'
import { setFileTrust } from '../trust/store.ts'
import { findMailAddress } from './address.ts'
import { senderOf, type NotProven } from './sender.ts'

export const EMAIL_TYPE = 'message/rfc822'
/** The folder that a project's emails go to; made with the first one, and then kept by its id, whatever it is called. */
export const MAIL_FOLDER = 'Emails'
const DAY_MS = 24 * 60 * 60_000
/** How long an email is known by its id: longer than a mail server tries again. */
const KNOWN_DAYS = 7

export interface MailDeps {
  db: Db
  objects: Pick<ObjectsService, 'beginServerUpload' | 'putServerPart' | 'finishServerUpload' | 'abortServerUpload'>
  /** For one organisation: `specs.knowledge` and `specs.knowledge_mail`. */
  enabled(orgId: string): boolean
  /** Whether emails are refused for the organisation now, as uploads are. */
  refuses(orgId: string, contentType: string): Promise<boolean>
  knowledge: KnowledgeContext
  fileMaxBytes: number
  now(): number
  /** `knowledge_mails_total{result}` */
  mails?: Counter
}

export interface IncomingMail {
  /** The address it was sent to, as the mail service says it. */
  to: string
  /** The host part of the project's addresses in this deployment. */
  domain: string
  raw: Uint8Array
  log: Logger
  /** Counts one more email for the organisation; true when it is over the limit of a minute. */
  overLimit(orgId: string): Promise<boolean>
}

export type MailRefusal = NotProven | 'unknown_address' | 'switched_off' | 'busy' | 'not_a_member' | 'may_not_add' | 'over_day' | 'full' | 'too_large' | 'type_off' | 'no_words'
export type MailResult = 'stored' | 'known' | MailRefusal
export const isTaken = (result: MailResult): boolean => result === 'stored' || result === 'known'
/** Too many at once is no refusal: the sender's mail server is told to try again. */
export const isForLater = (result: MailResult): boolean => result === 'busy'

/** An email is not taken any more, though it was a moment ago. */
class Refused extends Error {
  constructor(readonly reason: MailRefusal | 'known') {
    super(reason)
  }
}

interface Place {
  orgId: string
  projectId: string
}

export async function receiveMail(deps: MailDeps, mail: IncomingMail): Promise<MailResult> {
  const answer = async (result: MailResult, at?: Place): Promise<MailResult> => {
    deps.mails?.inc({ result })
    // too many at once come again by themselves
    if (at && !isTaken(result) && !isForLater(result)) await noteRefusal(deps.db, mail.log, at.orgId, 'mail', result, deps.now())
    mail.log[isTaken(result) ? 'info' : 'warn']('Email to a project', { event: 'knowledge.mail', result, ...(at ? { org_id: at.orgId, project_id: at.projectId } : {}) })
    return result
  }
  const to = mail.to.trim().toLowerCase()
  const place = await placeOf(deps.db, to, mail.domain)
  if (!place) return answer('unknown_address')
  const { orgId, projectId } = place
  if (!deps.enabled(orgId)) return answer('switched_off', place)
  if (await mail.overLimit(orgId)) return answer('busy', place)
  if (mail.raw.byteLength > deps.fileMaxBytes) return answer('too_large', place)
  if (await deps.refuses(orgId, EMAIL_TYPE)) return answer('type_off', place)
  const sender = senderOf(mail.raw, to)
  if ('problem' in sender) return answer(sender.problem, place)
  const digest = createHash('sha256').update(sender.messageId ?? mail.raw).digest()
  const sha256 = createHash('sha256').update(mail.raw).digest('hex')
  const sizeBytes = mail.raw.byteLength

  const first = await deps.db.withOrg(orgId, (tx) => admit(tx, projectId, sender.address, digest, deps.now()), { name: 'knowledge.mail.admit' })
  if ('refused' in first) return answer(first.refused, place)
  const actor: KnowledgeActor = { userId: first.userId }
  const { name: wanted, date } = await namesOf(mail.raw)

  let ref: ServerUploadRef | null = null
  try {
    ref = await deps.objects.beginServerUpload({ orgId, class: 'knowledge', contentType: EMAIL_TYPE })
    await deps.objects.putServerPart(ref, 1, mail.raw, sizeBytes)
    await deps.objects.finishServerUpload(
      { ...ref, partCount: 1, sizeBytes, sha256, fileName: wanted, contentType: EMAIL_TYPE, createdBy: actor.userId, ownerRef: ownerRefOf(ref.objectId), files: 'platform', lock: lockKnowledge },
      async (tx, object) => {
        // the same email may have come twice at once, and the person may be over the day's number by now
        const now = await admit(tx, projectId, sender.address, digest, deps.now())
        if ('refused' in now) throw new Refused(now.refused)
        checkLimits(deps.knowledge, await usageOf(tx, projectId), { newFiles: 1, addBytes: sizeBytes })
        const folderId = await folderOf(tx, deps.knowledge, actor, projectId)
        const { fileId, version } = await nextVersion(tx, actor, projectId, await freeName(tx, projectId, wanted, null), 'file', null, null, folderId)
        await tx.named('knowledge.mail.owner')`update objects set owner_ref = ${ownerRefOf(fileId)} where id = ${object.id} and org_id = ${tx.orgId}`
        await insertVersion(tx, actor, { fileId, version, objectId: object.id, contentType: EMAIL_TYPE, sizeBytes, sha256, uploadedBy: actor.userId, sourceModifiedAt: date })
        await tx.named('knowledge.mail.stored')`update knowledge_files set status = 'processing', updated_at = now() where id = ${fileId} and org_id = ${tx.orgId}`
        await tx.named('knowledge.mail.known')`
          insert into knowledge_mails (org_id, project_id, message_digest, user_id, received_at) values (${tx.orgId}, ${projectId}, ${digest}, ${actor.userId}, ${new Date(deps.now())})`
        await tx.named('knowledge.mail.forget')`delete from knowledge_mails where org_id = ${tx.orgId} and received_at < ${new Date(deps.now() - KNOWN_DAYS * DAY_MS)}`
        await enqueueIngest(tx, { orgId: tx.orgId, fileId, version })
        await recordAdded(tx, deps.knowledge, actor, { fileId, projectId, version, kind: 'file', sizeBytes, contentType: EMAIL_TYPE, via: 'email' })
        await setFileTrust(tx, deps.knowledge.audit, actor, fileId, { level: 'conversation' }, false)
      },
    )
    return answer('stored', place)
  } catch (err) {
    if (ref) await deps.objects.abortServerUpload(ref).catch(() => undefined)
    if (err instanceof Refused) return answer(err.reason, place)
    // full: the project, the organisation's knowledge or its storage
    if (err instanceof ApiError && (err.code === 'limit_reached' || err.code === 'quota_exceeded')) return answer('full', place)
    if (err instanceof ApiError && err.code === 'payload_too_large') return answer('too_large', place)
    throw err
  }
}

/** The project whose address it is, in an organisation that is not suspended or deleted. */
async function placeOf(db: Db, to: string, domain: string): Promise<Place | null> {
  const at = to.lastIndexOf('@')
  const localPart = to.slice(0, at)
  if (at < 1 || to.slice(at + 1) !== domain || localPart.length > 64) return null
  const [row] = await db.system(
    'webhook.route',
    (tx) => tx.named('knowledge.mail.route')<Place>`
      select a.org_id as "orgId", a.project_id as "projectId" from knowledge_mail_addresses a
        join organizations o on o.id = a.org_id join spec_projects p on p.org_id = a.org_id and p.id = a.project_id
      where a.local_part = ${localPart} and o.deleted_at is null and o.suspended_at is null and o.key_locked_at is null and p.archived_at is null`,
    { name: 'knowledge.mail' },
  )
  return row ?? null
}

/** The member with this address who may add files to the project now, or why the email is not taken. */
async function admit(tx: OrgTx, projectId: string, address: string, digest: Uint8Array, now: number): Promise<{ userId: string } | { refused: MailRefusal | 'known' }> {
  const member = await memberByAddress(tx, address)
  if (!member) return { refused: 'not_a_member' }
  if (!(await knowledgeActionsAt(tx, member.userId, projectId))?.has('knowledge.manage')) return { refused: 'may_not_add' }
  const [seen] = await tx.named('knowledge.mail.seen')<{ known: boolean; today: number }>`
    select exists (select 1 from knowledge_mails k where k.org_id = ${tx.orgId} and k.project_id = ${projectId} and k.message_digest = ${digest}) as known,
      (select count(*)::int from knowledge_mails k where k.org_id = ${tx.orgId} and k.user_id = ${member.userId} and k.received_at > ${new Date(now - DAY_MS)}) as today`
  if (seen?.known) return { refused: 'known' }
  if (Number(seen?.today ?? 0) >= KNOWLEDGE_MAIL_LIMITS.perPersonDay) return { refused: 'over_day' }
  return { userId: member.userId }
}

/** The folder of the project's emails, made anew when somebody deleted it; none where the project has no room for one. */
async function folderOf(tx: OrgTx, ctx: KnowledgeContext, actor: KnowledgeActor, projectId: string): Promise<string | null> {
  const address = await findMailAddress(tx, projectId, { lock: true })
  // another address took its place while this email was stored
  if (!address) throw new Refused('unknown_address')
  if (address.folderId) return address.folderId
  const folderId = await ensureFolderPath(tx, ctx, actor, projectId, [MAIL_FOLDER], { orNearest: true })
  if (folderId) await tx.named('knowledge.mail.folder')`update knowledge_mail_addresses set folder_id = ${folderId} where org_id = ${tx.orgId} and project_id = ${projectId}`
  return folderId
}

/** What the file is called, by the subject, and the day the email was sent. */
async function namesOf(raw: Uint8Array): Promise<{ name: string; date: Date | null }> {
  const end = Buffer.from(raw.buffer, raw.byteOffset, raw.byteLength).indexOf('\n\r\n')
  const mail = await PostalMime.parse(end === -1 ? raw.slice(0, 256 * 1024) : raw.slice(0, end + 3)).catch(() => null)
  const date = mail?.date ? new Date(mail.date) : null
  const subject = cleanName(withoutAddresses(mail?.subject ?? '').trim() || 'Email', KNOWLEDGE_NAME_MAX_CHARS - 4)
  return { name: `${subject}.eml`, date: date && !Number.isNaN(date.getTime()) ? date : null }
}
