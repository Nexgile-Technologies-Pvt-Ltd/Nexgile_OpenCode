/**
 * An email that somebody forwarded to a project's address for feedback (BTN-3), `POST /api/v1/webhooks/mail`: one more
 * message in the inbox, of the source `email`, from the member who forwarded it, with its pictures and files.
 *
 * It comes the way that emails for Knowledge come (`knowledge/mail/`), and the same is asked of it, in the same order: the address →
 * the switch → how many at once → who sent it, as our mail service proved it → whether they are a member who may give this
 * project feedback → an email that came before is taken again and nothing happens → 50 a day for each person, together with
 * those for Knowledge. A refused one leaves nothing but a count and a reason.
 *
 * The item is stored first and its files after it, each one checked as every attachment is: a file that cannot be kept never costs
 * somebody's words. How many were left out stands with the item. Everybody of the project sees them, so the place where a photo was taken goes out of it,
 * and the photo of an iPhone (HEIC) becomes a JPEG, which every browser shows: the same as when somebody chooses the photo in the web app.
 */
import { createHash } from 'node:crypto'
import { type Db, type OrgTx, wholeText } from '@nexgile/db'
import { convertHtml } from '@nexgile/file-readers/html'
import { withoutAddresses } from '@nexgile/file-readers/email-addresses'
import { type MessagePart, readMessage } from '@nexgile/file-readers/message-parts'
import { FEEDBACK_ATTACHMENT_LIMITS, FEEDBACK_ATTACHMENT_TYPES, KNOWLEDGE_MAIL_LIMITS } from '@nexgile/platform-client'
import { memberByAddress } from '../../knowledge/authz.ts'
import { senderOf } from '../../knowledge/mail/sender.ts'
import { isTaken, type IncomingMail, type MailRefusal, type MailResult } from '../../knowledge/mail/receive.ts'
import type { KnowledgeExtractor } from '../../knowledge/extractor.ts'
import { isPhonePhoto, jpegName, PHOTO_KEY, PHOTO_TYPE } from '../../knowledge/pictures/phone-photo.ts'
import { sanitizeFileName } from '../../modules/storage/object-store.ts'
import type { ObjectsService } from '../../modules/storage/objects-service.ts'
import type { Counter } from '../../observability/metrics.ts'
import { withoutPlace } from '@nexgile/shared/utils/photo'
import { inspectAttachment } from '../../specs/attachment-inspect.ts'
import { attachmentAdded } from '../attachments.ts'
import { feedbackActionsOn } from '../authz.ts'
import { FEEDBACK_ATTACHMENT_CLASS, feedbackOwnerRef } from '../object-class.ts'
import { createFeedbackItem, memberIntake, type FeedbackEnv } from '../service.ts'
import { wordsOfMail } from './words.ts'

const DAY_MS = 24 * 60 * 60_000
/** How long an email is known by its id: longer than a mail server tries again. */
const KNOWN_DAYS = 7
/** Of an email that has only a page and no plain text, so much is read: more is no message of a person. */
const PAGE_MAX_CHARS = 500_000
/** An inline picture smaller than this on one side is a logo or an icon of somebody's signature. */
const PICTURE_MIN_PIXELS = 100
/** How many files of one email are looked at. */
const FILES_LOOKED_AT = 30

export interface FeedbackMailDeps {
  db: Db
  objects: Pick<ObjectsService, 'putFromServer'>
  enabled(orgId: string): boolean
  /** Opens the photos of iPhones, in a process of its own. */
  extractor(): Pick<KnowledgeExtractor, 'picture'>
  feedback: FeedbackEnv
  now(): number
  /** `knowledge_mails_total{result}`: the emails to all addresses of projects. */
  mails?: Counter
}

interface Place {
  orgId: string
  projectId: string
}

interface MailFile {
  name: string
  contentType: string
  bytes: Uint8Array
  width: number | null
  height: number | null
}

export async function receiveFeedbackMail(deps: FeedbackMailDeps, mail: IncomingMail): Promise<MailResult> {
  const answer = (result: MailResult, at?: Place): MailResult => {
    deps.mails?.inc({ result })
    mail.log[isTaken(result) ? 'info' : 'warn']('Email to the feedback of a project', { event: 'feedback.mail', result, ...(at ? { org_id: at.orgId, project_id: at.projectId } : {}) })
    return result
  }
  const to = mail.to.trim().toLowerCase()
  const place = await placeOf(deps.db, to, mail.domain)
  if (!place) return answer('unknown_address')
  const { orgId, projectId } = place
  if (!deps.enabled(orgId)) return answer('switched_off', place)
  if (await mail.overLimit(orgId)) return answer('busy', place)
  const sender = senderOf(mail.raw, to)
  if ('problem' in sender) return answer(sender.problem, place)
  // not the digest of the same email in Knowledge: it may have been sent to both
  const digest = createHash('sha256').update('feedback:').update(sender.messageId ?? mail.raw).digest()

  const read = await readMessage(mail.raw, 'message/rfc822', { isForwardedInText: true })
  const text = read.text?.trim() || (read.html ? convertHtml(read.html.slice(0, PAGE_MAX_CHARS), { mail: true, isQuick: true }).markdown : '')
  const words = wordsOfMail(read.subject, text)
  if (!words) return answer('no_words', place)
  const { files, leftOut } = filesOf(read.attachments)

  const stored = await deps.db.withOrg(
    orgId,
    async (tx) => {
      const member = await admit(tx, projectId, sender.address, digest, deps.now())
      if ('refused' in member) return member
      await tx.named('feedback.mail.known')`
        insert into knowledge_mails (org_id, project_id, message_digest, user_id, received_at) values (${tx.orgId}, ${projectId}, ${digest}, ${member.userId}, ${new Date(deps.now())})`
      await tx.named('feedback.mail.forget')`delete from knowledge_mails where org_id = ${tx.orgId} and received_at < ${new Date(deps.now() - KNOWN_DAYS * DAY_MS)}`
      const item = await createFeedbackItem(tx, deps.feedback, { ...memberIntake(member.userId), source: 'email' }, projectId, { ...words, metadata: leftOut > 0 ? { filesLeftOut: leftOut } : {} })
      return { userId: member.userId, itemId: item.id }
    },
    { name: 'feedback.mail' },
  )
  if ('refused' in stored) return answer(stored.refused, place)

  let lost = 0
  for (const file of files) {
    try {
      const kept = file.contentType === PHOTO_TYPE ? await madeJpeg(deps.extractor(), file) : file
      if (kept) await keepFile(deps, { ...place, ...stored }, kept)
      else lost++
    } catch (err) {
      lost++
      mail.log.warn('A file of an email was not kept', { event: 'feedback.mail_file_failed', org_id: orgId, item_id: stored.itemId, error: err instanceof Error ? err.name : 'unknown' })
    }
  }
  if (lost > 0) {
    await deps.db.withOrg(orgId, (tx) => tx.named('feedback.mail.files_lost')`
      update feedback_items set metadata = jsonb_set(metadata, '{filesLeftOut}', to_jsonb(${leftOut + lost}::int)) where org_id = ${tx.orgId} and id = ${stored.itemId}`, { name: 'feedback.mail' })
  }
  return answer('stored', place)
}

/** The project whose address it is, in an organisation that is not suspended or deleted. */
async function placeOf(db: Db, to: string, domain: string): Promise<Place | null> {
  const at = to.lastIndexOf('@')
  const localPart = to.slice(0, at)
  if (at < 1 || to.slice(at + 1) !== domain || localPart.length > 64) return null
  const [row] = await db.system(
    'webhook.route',
    (tx) => tx.named('feedback.mail.route')<Place>`
      select a.org_id as "orgId", a.project_id as "projectId" from feedback_mail_addresses a
        join organizations o on o.id = a.org_id join spec_projects p on p.org_id = a.org_id and p.id = a.project_id
      where a.local_part = ${localPart} and o.deleted_at is null and o.suspended_at is null and o.key_locked_at is null and p.archived_at is null`,
    { name: 'feedback.mail' },
  )
  return row ?? null
}

/** The member with this address who may give the project feedback now, or why the email is not taken. */
async function admit(tx: OrgTx, projectId: string, address: string, digest: Uint8Array, now: number): Promise<{ userId: string } | { refused: MailRefusal | 'known' }> {
  // the same email twice at once: the second one waits here, and then it is known
  await tx.named('feedback.mail.lock')`select 1 from feedback_mail_addresses where org_id = ${tx.orgId} and project_id = ${projectId} for update`
  const member = await memberByAddress(tx, address)
  if (!member) return { refused: 'not_a_member' }
  if (!(await feedbackActionsOn(tx, member.userId, projectId))?.has('feedback.submit')) return { refused: 'may_not_add' }
  const [seen] = await tx.named('feedback.mail.seen')<{ known: boolean; today: number }>`
    select exists (select 1 from knowledge_mails k where k.org_id = ${tx.orgId} and k.project_id = ${projectId} and k.message_digest = ${digest}) as known,
      (select count(*)::int from knowledge_mails k where k.org_id = ${tx.orgId} and k.user_id = ${member.userId} and k.received_at > ${new Date(now - DAY_MS)}) as today`
  if (seen?.known) return { refused: 'known' }
  if (Number(seen?.today ?? 0) >= KNOWLEDGE_MAIL_LIMITS.perPersonDay) return { refused: 'over_day' }
  return { userId: member.userId }
}

// ---- its files ----

const BY_ENDING: Readonly<Record<string, string>> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', pdf: 'application/pdf', txt: 'text/plain', log: 'text/plain', json: 'application/json' }
const TAKEN = new Set<string>(FEEDBACK_ATTACHMENT_TYPES)

/**
 * Many programs say only that it is a file. `PHOTO_TYPE` is a photo of which a JPEG has to be made, whatever its name is: one of an iPhone, and a JPEG that is
 * too large as it came.
 */
function typeOf(file: MessagePart, bytes: Uint8Array): string | null {
  if (isPhonePhoto(bytes)) return PHOTO_TYPE
  const type = saidTypeOf(file)
  return type === 'image/jpeg' && bytes.byteLength > FEEDBACK_ATTACHMENT_LIMITS.maxBytes ? PHOTO_TYPE : type
}

function saidTypeOf(file: MessagePart): string | null {
  const said = file.contentType?.toLowerCase() ?? 'application/octet-stream'
  if (TAKEN.has(said)) return said
  const ending = BY_ENDING[/\.([a-z0-9]+)$/i.exec(file.name)?.[1]?.toLowerCase() ?? '']
  return ending && TAKEN.has(ending) && (said === 'application/octet-stream' || said === 'image/jpg') ? ending : null
}

/** Its size is known when the JPEG is there. */
const TO_BE_MADE = { ok: true, width: null, height: null } as const

/** The files of the email that an item takes, and how many it does not. The logo of a signature is no file of the message. */
export function filesOf(attached: readonly MessagePart[]): { files: MailFile[]; leftOut: number } {
  const files: MailFile[] = []
  let leftOut = Math.max(0, attached.length - FILES_LOOKED_AT)
  for (const file of attached.slice(0, FILES_LOOKED_AT)) {
    const bytes = file.bytes()
    const contentType = typeOf(file, bytes)
    const verdict = contentType === PHOTO_TYPE ? TO_BE_MADE : contentType && bytes.byteLength <= FEEDBACK_ATTACHMENT_LIMITS.maxBytes ? inspectAttachment(bytes, contentType) : null
    if (file.isInText && contentType !== PHOTO_TYPE && (!verdict?.ok || Math.min(verdict.width ?? 0, verdict.height ?? 0) < PICTURE_MIN_PIXELS)) continue
    if (!contentType || !verdict?.ok || files.length >= FEEDBACK_ATTACHMENT_LIMITS.perItem) {
      leftOut++
      continue
    }
    const given = wholeText(sanitizeFileName(withoutAddresses(file.name.toWellFormed())).slice(0, 200))
    files.push({ name: file.name.trim() ? given : `${contentType.startsWith('image/') ? 'Picture' : 'File'} ${files.length + 1}`, contentType, bytes: contentType === PHOTO_TYPE ? bytes : withoutPlace(new Uint8Array(bytes)), width: verdict.width, height: verdict.height })
  }
  return { files, leftOut }
}

/** The photo as a JPEG that every browser shows. Null when it cannot be opened, or is larger than an attachment may be even then. */
async function madeJpeg(extractor: Pick<KnowledgeExtractor, 'picture'>, file: MailFile): Promise<MailFile | null> {
  const bytes = await extractor.picture(file.bytes, PHOTO_TYPE, PHOTO_KEY)
  const verdict = bytes && bytes.byteLength <= FEEDBACK_ATTACHMENT_LIMITS.maxBytes ? inspectAttachment(bytes, 'image/jpeg') : null
  return bytes && verdict?.ok ? { name: jpegName(file.name), contentType: 'image/jpeg', bytes, width: verdict.width, height: verdict.height } : null
}

async function keepFile(deps: FeedbackMailDeps, at: Place & { userId: string; itemId: string }, file: MailFile): Promise<void> {
  const id = Bun.randomUUIDv7()
  const sizeBytes = file.bytes.byteLength
  await deps.objects.putFromServer(
    { orgId: at.orgId, class: FEEDBACK_ATTACHMENT_CLASS, fileName: file.name, contentType: file.contentType, body: new Blob([file.bytes as Uint8Array<ArrayBuffer>]).stream(), createdBy: at.userId, ownerRef: feedbackOwnerRef(at.itemId) },
    async (tx, object) => {
      const now = new Date(deps.now())
      await tx.named('feedback.mail.file')`
        insert into feedback_attachments (id, org_id, item_id, name, content_type, size_bytes, sha256, object_id, status, width, height, created_by, created_at, ready_at)
        values (${id}, ${tx.orgId}, ${at.itemId}, ${file.name}, ${file.contentType}, ${sizeBytes}, ${createHash('sha256').update(file.bytes).digest('hex')}, ${object.id}, 'ready',
          ${file.width}, ${file.height}, ${at.userId}, ${now}, ${now})`
      await attachmentAdded(tx, deps.feedback.audit, { id, projectId: at.projectId, itemId: at.itemId, contentType: file.contentType, sizeBytes, createdBy: at.userId })
    },
  )
}
