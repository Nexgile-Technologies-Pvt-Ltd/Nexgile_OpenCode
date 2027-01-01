/**
 * A message from a customer's own application (BTN-1): the two routes that a sender's public key opens, and nothing else.
 *
 * POST /api/v1/feedback/:key                specs.feedback.send      a message
 * PUT  /api/v1/feedback/:key/files/:token   specs.feedback.sendFile  one file it announced, through a one-time address
 *
 * They are `auth: 'public'`: no cookie, no session and no token is read, so our own cookie sent along changes nothing. The
 * order of the checks of a message, each with its reason in `feedback_application_rejected_total`:
 *
 * 1. Size (the binder: 413 over 128 KB, 415 for anything but JSON, 400 for a body of another shape).
 * 2. The key (`key`): 404 for one that is none, was changed, or whose sender is switched off or its project closed, all alike.
 * 3. Where it comes from (`origin`, `signature`): a signature of the sender's secret key over the body, or an `Origin` on its
 *    list. A browser always says its origin; a program without one needs the signature. 403, with the same words for all.
 *    Our own web app may send a test (BTN-3): the page Connect has a live example of the button.
 * 4. The organisation's switches (`off`): 403 `feature_disabled`.
 * 5. The limits (`rate_limited`): 10 an hour from one address for one sender (for a signed message, which comes from the
 *    customer's server: from one person, where the application names them), 1,000 a UTC day for the sender. 429.
 * 6. The hidden `website` field (`honeypot`): the answer of a stored message, and nothing stored.
 * 7. The words, name and address (`validation`): 422 `invalid_feedback` naming the field.
 *
 * A message with `test: true` is kept apart from the feedback for a day (`keepTest`, connect.ts), without who sent it and without its
 * files. It counts as heard from when it came from the application, and not from our own page.
 *
 * Then, under the sender's row lock, so that two at once are one after the other: a message with an id this sender sent
 * already today is that message again (nothing is counted); the same words, of the same kind and from the same person (or from
 * nobody in both), within a minute are the same item, counted once more; anything else is a new item. What the
 * application says about the page, the version, the device and its errors is cut to its length, never a reason to
 * refuse a person's words; credentials in it are hidden, and addresses lose what stands behind `?`.
 *
 * Files. A message announces them; the item is stored with their names, and the answer has a one-time address for each,
 * good for an hour. So the words are safe before the first byte of a picture, no file is ever here without its message, and
 * an item says which of its files did not arrive. The bytes come to this service, are checked as every attachment is
 * (`inspectAttachment`: the declared type, an image's size, no credential in a text) and only then go to the storage. A
 * storage that does not answer is 503, and the address stays good for another try.
 *
 * The sender's IP address is used for the limits only: it is never stored, logged by this file or audited.
 */
import { createHash, randomBytes } from 'node:crypto'
import { type OrgTx, wholeText } from '@nexgile/db'
import {
  checkSentFeedback,
  cutTo,
  FEEDBACK_ATTACHMENT_LIMITS,
  FEEDBACK_LIMITS,
  FEEDBACK_SENDER_LIMITS,
  FEEDBACK_SIGNATURE_HEADER,
  matchingAddress,
  oneLineOf,
  pageOfMessage,
  SENT_FEEDBACK_LIMITS,
  titleOfWords,
  withoutBidiControls,
  type FeedbackMetadata,
  type SendFeedbackAnswer,
  type SendFeedbackBody,
  type SentFileAddress,
  type SPECS_FEEDBACK_SENDER_ROUTES,
} from '@nexgile/platform-client'
import { maskSecretLines } from '@nexgile/shared/artifacts/secret-check'
import type { Handlers } from '../http/bind-routes.ts'
import type { RequestContext } from '../http/context.ts'
import type { AppDeps } from '../http/deps.ts'
import { ApiError } from '../http/errors.ts'
import { sanitizeFileName } from '../modules/storage/object-store.ts'
import { inspectAttachment } from '../specs/attachment-inspect.ts'
import { keepTest } from './connect.ts'
import { announceFile, countItemAttachments, forgetAnnounced, sentBytesSince, sentFileOf, sentFilesOfItem } from './attachment-store.ts'
import { attachmentAdded, attachmentRefused, createFeedbackAttachmentMetrics } from './attachments.ts'
import { SENDER_FILES_FLOOD, SENDER_MESSAGES, FORM_POST_FLOOD, secondsToNextUtcDay, startOfUtcDay } from './limits.ts'
import { FEEDBACK_ATTACHMENT_CLASS, feedbackOwnerRef } from './object-class.ts'
import { FEEDBACK_OWN_AUDIT, hitLimit, rateLimited } from './public-form.ts'
import { orgOfSenderKey, openSender, secretOfSender, senderHeard, validSignature, type SenderRow } from './senders.ts'
import { createFeedbackItem, invalidFeedback, type FeedbackEnv, type Intake } from './service.ts'
import { countAgain, itemOfMessage, messagesOfSenderSince, type ItemRow, type SentError, type StoredSubmitter } from './store.ts'
import { networkOf } from '../http/middleware/client-ip.ts'

export const SENDER_KEY = "a sender's public key, which stands in a page and can only send: it is looked up inside its own organisation, and a wrong one, a changed one and one that is switched off answer 404"
export const APPLICATION_FEEDBACK_FLAG = 'specs.feedback_button'
/** What `last_heard_from` says of a signed message. */
export const SIGNED = 'signed'

export type SendRejection = 'key' | 'origin' | 'signature' | 'off' | 'rate_limited' | 'honeypot' | 'validation'

const sha256 = (value: string | Uint8Array): string => createHash('sha256').update(value).digest('hex')
const newToken = (): string => randomBytes(32).toString('base64url')
const TOKEN = /^[A-Za-z0-9_-]{43}$/
const NOT_FROM_HERE = 'Feedback with this key is not taken from here.'
const LANGUAGE = /^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{1,8})*$/

// ---- what the application says ----

/** One line without credentials, cut to its length; undefined when nothing is left. */
function said(value: string | undefined, max: number): string | undefined {
  const line = oneLineOf(value).toWellFormed()
  return (line && cutTo(maskSecretLines(line, undefined, { named: true }).text, max)) || undefined
}

/**
 * An address in a text without what stands behind `?` or `#`, but with the line and column a script's place ends with. It looks back from each `?`
 * to the address, so that a megabyte of `http://http://…` is read once and not from each of them.
 */
export const withoutQueries = (text: string): string => text.replace(/[?#](?<=(?:https?|wss?):\/\/[^\s?#]+[?#])[^\s:)]*(?::(?!\d)[^\s:)]*)*/gi, '')

export function errorsOf(errors: SendFeedbackBody['errors']): SentError[] | null {
  const out = (errors ?? []).flatMap((e) => {
    const message = maskSecretLines(withoutQueries(withoutBidiControls(e.message)).toWellFormed(), undefined, { named: true }).text
      .replace(/[\u0000-\u0009\u000B-\u001F\u007F]/g, ' ')
      .trim()
    if (!message) return []
    return [{ message: cutTo(message, SENT_FEEDBACK_LIMITS.errorChars), place: said(withoutQueries(e.place ?? ''), SENT_FEEDBACK_LIMITS.errorChars) ?? null }]
  })
  return out.length > 0 ? out : null
}

export function metadataOf(body: Pick<SendFeedbackBody, 'page' | 'version' | 'language' | 'device'>): FeedbackMetadata {
  const page = said(pageOfMessage(body.page) ?? undefined, SENT_FEEDBACK_LIMITS.pageChars)
  const version = said(body.version, SENT_FEEDBACK_LIMITS.versionChars)
  const device = said(body.device, SENT_FEEDBACK_LIMITS.deviceChars)
  const language = body.language?.trim()
  return { ...(page ? { page } : {}), ...(version ? { version } : {}), ...(language && LANGUAGE.test(language) ? { language } : {}), ...(device ? { device } : {}) }
}

/** The person as the application and they themselves say: never a member, whatever name or address it is. */
export function submitterOf(body: Pick<SendFeedbackBody, 'name' | 'email' | 'person'>, now: Date): StoredSubmitter {
  const name = oneLineOf(body.name)
  const email = body.email?.trim()
  const personId = said(body.person, SENT_FEEDBACK_LIMITS.personChars)
  return { kind: 'external', ...(name ? { name } : {}), ...(email ? { email } : {}), ...(personId ? { personId } : {}), ...(name || email ? { agreedAt: now.toISOString() } : {}) }
}

const intakeOf = (submitter: StoredSubmitter): Intake => ({ source: 'application', submitter, eventSource: 'api', actorUserId: null, auditActor: { type: 'anonymous', id: null } })

/** The same id is the same message; so is the same signature, for a message without an id. */
const messageIdOf = (body: SendFeedbackBody, signature: string | null): string | null => body.id ?? (signature ? `signed:${sha256(signature).slice(0, 48)}` : null)

// ---- files ----

interface Announced {
  name: string
  contentType: string
  sizeBytes: number
}
const announcedOf = (f: { name: string; contentType: string; sizeBytes: number }): Announced => ({ ...f, name: wholeText(sanitizeFileName(f.name.toWellFormed()).slice(0, 200)) })

/**
 * A one-time address for each announced file that is not here yet. For a message sent again the addresses of the first
 * answer end and new ones take their place. No address (the item then says that the file did not arrive) for a file over what
 * an item takes, or when the sender's files of the day are over their limit.
 */
async function addressesFor(tx: OrgTx, senderId: string, itemId: string, files: readonly Announced[], at: { now: Date; urlOf: (token: string) => string }): Promise<Array<SentFileAddress | null>> {
  if (files.length === 0) return []
  const there = await sentFilesOfItem(tx, itemId)
  await forgetAnnounced(tx, itemId)
  const here = there.filter((f) => f.status === 'ready')
  let bytes = await sentBytesSince(tx, senderId, startOfUtcDay(at.now.getTime()))
  let count = await countItemAttachments(tx, itemId)
  const until = new Date(at.now.getTime() + SENT_FEEDBACK_LIMITS.uploadMinutes * 60_000)
  const out: Array<SentFileAddress | null> = []
  for (const file of files) {
    const same = here.findIndex((f) => f.name === file.name && f.contentType === file.contentType && f.sizeBytes === file.sizeBytes)
    if (same !== -1) {
      here.splice(same, 1)
      out.push(null)
      continue
    }
    bytes += file.sizeBytes
    count++
    const taken = count <= FEEDBACK_ATTACHMENT_LIMITS.perItem && bytes <= FEEDBACK_SENDER_LIMITS.fileBytesPerDay
    const token = newToken()
    await announceFile(tx, { itemId, ...file, tokenHash: taken ? sha256(token) : null, until: taken ? until : at.now, now: at.now })
    out.push(taken ? { url: at.urlOf(token), method: 'PUT', contentType: file.contentType, maxBytes: file.sizeBytes, until: until.toISOString() } : null)
  }
  return out
}

const answerOf = (body: SendFeedbackBody, addresses: ReadonlyArray<SentFileAddress | null>): SendFeedbackAnswer => {
  const picture = body.picture ? (addresses[0] ?? null) : null
  return { received: true, picture, files: addresses.slice(body.picture ? 1 : 0) }
}

// ---- the routes ----

type R = typeof SPECS_FEEDBACK_SENDER_ROUTES

export function sendFeedbackHandlers(deps: AppDeps, envOf: (ctx: RequestContext) => FeedbackEnv): Pick<Handlers<R>, 'specs.feedback.send' | 'specs.feedback.sendFile'> {
  const refused = (ctx: RequestContext, reason: SendRejection, err: ApiError): ApiError => {
    deps.metrics.feedbackApplicationRejected.inc({ reason })
    ctx.log.info('Feedback of an application refused', { event: 'feedback.application_rejected', reason, status: err.status })
    return err
  }
  const notFound = (ctx: RequestContext) => refused(ctx, 'key', new ApiError('not_found'))

  /** Checks 2 to 4: the key's sender, and where the request comes from; `from` is null for a test from our own web app. */
  const admit = async (ctx: RequestContext, key: string, rawBody: Uint8Array | null, test = false): Promise<{ sender: SenderRow; from: string | null; signature: string | null }> => {
    const orgId = orgOfSenderKey(key)
    if (!orgId) throw notFound(ctx)
    const origin = ctx.headers.get('origin')
    const signature = rawBody ? ctx.headers.get(FEEDBACK_SIGNATURE_HEADER) : null
    const { sender, secret } = await deps.db.withOrg(
      orgId,
      async (tx) => {
        const found = await openSender(tx, key)
        return { sender: found, secret: found && signature !== null ? await secretOfSender(tx, found, (t, c, v) => deps.keys.decryptForOrg(t, c, v)) : null }
      },
      { name: 'feedback.sender_admit' },
    )
    if (!sender) throw notFound(ctx)
    ctx.spanAttributes['nexgile.spec_project.id'] = sender.projectId
    let from: string | null
    if (signature !== null) {
      if (!secret || !validSignature(secret, signature, rawBody!, deps.now())) throw refused(ctx, 'signature', new ApiError('forbidden', NOT_FROM_HERE))
      from = SIGNED
    } else if (origin !== null) {
      const allowed = matchingAddress(sender.addresses, origin) !== null
      if (!allowed && !(test && deps.config.allowedOrigins.includes(origin))) throw refused(ctx, 'origin', new ApiError('forbidden', NOT_FROM_HERE))
      from = allowed ? origin.toLowerCase().slice(0, 300) : null
    } else {
      // a file's address is a secret of its own, which only the sender of the message was told
      if (rawBody) throw refused(ctx, 'origin', new ApiError('forbidden', NOT_FROM_HERE))
      from = SIGNED
    }
    if (deps.flags.firstDisabled(['specs.enabled', APPLICATION_FEEDBACK_FLAG], { orgId })) throw refused(ctx, 'off', new ApiError('feature_disabled'))
    return { sender, from, signature }
  }
  const timed = async <T>(route: 'send' | 'file', work: () => Promise<T>): Promise<T> => {
    const started = performance.now()
    try {
      return await work()
    } finally {
      deps.metrics.feedbackFormSeconds.observe({ route }, (performance.now() - started) / 1000)
    }
  }

  return {
    'specs.feedback.send': {
      authz: { public: SENDER_KEY },
      rateLimit: FORM_POST_FLOOD,
      audit: { none: FEEDBACK_OWN_AUDIT },
      handle: (ctx, { params, body, rawBody }) =>
        timed('send', async () => {
          const { sender, from, signature } = await admit(ctx, params.key, rawBody ?? new Uint8Array(), body.test)
          const person = said(body.person, SENT_FEEDBACK_LIMITS.personChars)
          try {
            // a signed message comes from the customer's server, one address for all their people
            if (!signature) await hitLimit(deps, 'sender_ip', SENDER_MESSAGES, `${sender.id}|ip:${networkOf(ctx.clientIp)}`)
            else if (person) await hitLimit(deps, 'sender_person', SENDER_MESSAGES, `${sender.id}|person:${sha256(person)}`)
          } catch (err) {
            throw refused(ctx, 'rate_limited', err as ApiError)
          }
          const urlOf = (token: string) => new URL(`/api/v1/feedback/${params.key}/files/${token}`, deps.config.publicUrl).toString()
          const files = [...(body.picture ? [body.picture] : []), ...(body.files ?? [])].map(announcedOf)
          if (body.website?.trim()) {
            refused(ctx, 'honeypot', new ApiError('forbidden'))
            // addresses that lead nowhere, so that a program that fills in every field learns nothing
            const until = new Date(deps.now() + SENT_FEEDBACK_LIMITS.uploadMinutes * 60_000).toISOString()
            return answerOf(body, files.map((f) => ({ url: urlOf(newToken()), method: 'PUT' as const, contentType: f.contentType, maxBytes: f.sizeBytes, until })))
          }
          const problems = checkSentFeedback(body)
          if (problems.length > 0) throw refused(ctx, 'validation', invalidFeedback(problems))

          const addresses = await deps.db.withOrg(
            sender.orgId,
            async (tx) => {
              // once more under the lock: the key may have been changed, or the sender switched off, since
              const open = await openSender(tx, params.key, { forUpdate: true })
              if (!open) throw notFound(ctx)
              const now = new Date(deps.now())
              const messageId = messageIdOf(body, signature)
              if (body.test) {
                await keepTest(tx, open, { messageId, words: body.text.trim(), kind: body.kind ?? null, metadata: metadataOf(body), errors: errorsOf(body.errors), from }, now)
                if (from !== null) await senderHeard(tx, open.id, from, now)
                return files.map(() => null)
              }
              const submitter = submitterOf(body, now)
              const message = { senderId: open.id, messageId, words: body.text.trim(), kind: body.kind ?? null, submitter }
              const known = await itemOfMessage(tx, message, now)
              let item: Pick<ItemRow, 'id'>
              if (known?.again) item = known
              else {
                const day = startOfUtcDay(now.getTime())
                if ((await messagesOfSenderSince(tx, open.id, day)) >= FEEDBACK_SENDER_LIMITS.perDay) {
                  throw refused(ctx, 'rate_limited', rateLimited(secondsToNextUtcDay(now.getTime()), FEEDBACK_SENDER_LIMITS.perDay))
                }
                if (known) {
                  await countAgain(tx, known.id, messageId, now)
                  item = known
                } else {
                  item = await createFeedbackItem(tx, envOf(ctx), intakeOf(submitter), open.projectId, {
                    title: cutTo(titleOfWords(message.words), FEEDBACK_LIMITS.titleChars),
                    body: message.words,
                    metadata: metadataOf(body),
                    application: { senderId: open.id, kind: message.kind, errors: errorsOf(body.errors), messageIds: messageId ? [messageId] : null },
                  })
                }
              }
              await senderHeard(tx, open.id, from ?? SIGNED, now)
              return await addressesFor(tx, open.id, item.id, files, { now, urlOf })
            },
            { name: 'feedback.application_message' },
          )
          return answerOf(body, addresses)
        }),
    },

    'specs.feedback.sendFile': {
      authz: { public: SENDER_KEY },
      rateLimit: SENDER_FILES_FLOOD,
      audit: { none: `${FEEDBACK_OWN_AUDIT}: feedback.attachment_added once the file passed its checks` },
      handle: (ctx, { params, bodyStream }) =>
        timed('file', async () => {
          const { sender } = await admit(ctx, params.key, null)
          const { orgId } = sender
          if (!TOKEN.test(params.token)) throw notFound(ctx)
          const tokenHash = sha256(params.token)
          const find = (tx: OrgTx) => sentFileOf(tx, { tokenHash, senderId: sender.id, now: new Date(deps.now()) })
          const file = await deps.db.withOrg(orgId, find, { name: 'feedback.application_file' })
          if (!file) throw notFound(ctx)
          const contentType = (ctx.headers.get('content-type') ?? '').split(';')[0]!.trim().toLowerCase()
          const bytes = new Uint8Array(await new Response(bodyStream ?? null).arrayBuffer())
          const metrics = createFeedbackAttachmentMetrics(deps.metrics.registry)
          const verdict =
            contentType !== file.contentType || bytes.byteLength !== file.sizeBytes ? { ok: false as const, reason: 'upload_rejected' as const } : inspectAttachment(bytes, file.contentType)
          if (!verdict.ok) {
            const rule = 'rule' in verdict ? verdict.rule : undefined
            await deps.db.withOrg(orgId, async (tx) => {
              if (await find(tx)) await attachmentRefused(tx, file.id, verdict.reason, rule)
            }, { name: 'feedback.application_file' })
            metrics.refused.inc({ reason: verdict.reason })
            ctx.log.info('Feedback attachment refused', {
              event: 'feedback.attachment_refused', org_id: orgId, project_id: file.projectId, item_id: file.itemId, attachment_id: file.id,
              reason: verdict.reason, ...(rule ? { rule } : {}), content_type: file.contentType, size_bytes: bytes.byteLength,
            })
            throw verdict.reason === 'upload_rejected' ? new ApiError('type_not_allowed', 'This is not the file that the message announced.') : new ApiError(verdict.reason)
          }
          const digest = sha256(bytes)
          try {
            await deps.objects.putFromServer(
              {
                orgId,
                class: FEEDBACK_ATTACHMENT_CLASS,
                fileName: file.name,
                contentType: file.contentType,
                body: new Blob([bytes]).stream(),
                createdBy: null,
                ownerRef: feedbackOwnerRef(file.itemId),
              },
              // the address is used up in the transaction that keeps the file: of two at once, the second finds nothing and its bytes go
              async (tx, object) => {
                const [row] = await tx.named('feedback.application_file_ready')<{ id: string }>`
                  update feedback_attachments set status = 'ready', object_id = ${object.id}, sha256 = ${digest}, width = ${verdict.width}, height = ${verdict.height},
                    ready_at = ${new Date(deps.now())}, upload_token_hash = null
                  where org_id = ${orgId} and id = ${file.id} and status = 'uploading' and upload_token_hash = ${tokenHash} returning id`
                if (!row) throw notFound(ctx)
                await attachmentAdded(tx, deps.auditSink, file)
              },
            )
          } catch (err) {
            // the customer's plan is nobody's business here
            if (err instanceof ApiError && err.code === 'quota_exceeded') {
              ctx.log.warn('No room for a file of an application', { event: 'feedback.application_file_no_room', org_id: orgId, item_id: file.itemId })
              throw new ApiError('unavailable', 'The file cannot be kept now. The message is safe.')
            }
            throw err
          }
          metrics.uploaded.inc({ type: file.contentType })
          return { received: true as const }
        }),
    },
  }
}
