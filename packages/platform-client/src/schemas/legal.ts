/**
 * Accepting the legal documents (OPS-14, #475; the documents and their versions are in ../legal.ts).
 *
 * GET  /api/v1/legal/required   legal.required   session: what the person must accept, the changes to show, the CSRF token
 * POST /api/v1/legal/accept     legal.accept     session: accepts `[{ document, version }]` (at most the three documents)
 *
 * Until a person has accepted the current terms, acceptable use and privacy notice (and again after a version with
 * `requiresReacceptance`), every other route they call answers 403 `legal_not_accepted` with `details.required`
 * (`LegalNotAcceptedDetails`), except sign-out. These two routes are what the web app's acceptance screen calls; the
 * required list carries the CSRF token too, because `GET /api/v1/me` is refused until then.
 *
 * The email list of subprocessor changes (the owner's decision on #475: people join it from the subprocessors page and
 * get an email at least 30 days before a new subprocessor is used), public routes:
 *
 * POST /api/v1/legal/subprocessors/subscribe    legal.subprocessors.subscribe    `{ email }`: 202 `{ status: 'received' }`
 *      whatever the address (new, waiting for its confirmation, or already on the list), so it reveals nobody
 * POST /api/v1/legal/subprocessors/confirm      legal.subprocessors.confirm      `{ t }` of the confirmation email
 * POST /api/v1/legal/subprocessors/unsubscribe  legal.subprocessors.unsubscribe  `?t=` (RFC 8058 one-click, as a mail
 *      client posts it) or `{ t }` as JSON (the page); 200 `{ ok: true }`, also when the address had already left
 *
 * A bad or expired token answers 400 `validation_failed` and changes nothing.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { ACCEPTED_DOCUMENTS, LEGAL_VERSION_PATTERN } from '../legal.ts'
import { Email, Timestamp } from './common.ts'

export const AcceptedDocumentSchema = z.enum(ACCEPTED_DOCUMENTS)
export const LegalVersionSchema = z.string().regex(LEGAL_VERSION_PATTERN, 'a version is a date, YYYY-MM-DD')

/** A document to accept (or that changed), with its current version and its page (`/legal/<document>`). */
export const LegalRequirementSchema = z.strictObject({
  document: AcceptedDocumentSchema,
  version: LegalVersionSchema,
  url: z.string().regex(/^\/legal\/[a-z-]+$/),
})

/** `details` of 403 `legal_not_accepted`. */
export const LegalNotAcceptedDetails = z.strictObject({
  required: z.array(LegalRequirementSchema).min(1).max(ACCEPTED_DOCUMENTS.length),
})

/** `details` of 409 `legal_version_outdated`: the version to accept instead. */
export const LegalVersionOutdatedDetails = z.strictObject({
  current: z.array(LegalRequirementSchema).min(1).max(ACCEPTED_DOCUMENTS.length),
})

export const LegalRequiredResponse = z.strictObject({
  /** Empty when the person may use everything. */
  required: z.array(LegalRequirementSchema).max(ACCEPTED_DOCUMENTS.length),
  /** Documents changed in the last 30 days that need no new acceptance (the web app's `web.legal.updated` banner). */
  updated: z.array(LegalRequirementSchema).max(ACCEPTED_DOCUMENTS.length),
  /** The session's CSRF token, as `GET /api/v1/me` gives it (which answers 403 until the documents are accepted). */
  csrfToken: z.string().min(1).max(512),
  /**
   * Who they are, for somebody who has accepted nothing yet and is in no organisation, nor a guest of one: the web app asks
   * for the acceptance on its first page, beside their name and their company. Absent for everybody else.
   */
  newcomer: z.strictObject({ email: z.string().max(320).nullable(), displayName: z.string().max(200).nullable() }).optional(),
})

/** One acceptance: a document's current version. */
export const LegalAcceptanceItem = z.strictObject({ document: AcceptedDocumentSchema, version: LegalVersionSchema })

/** At most one entry per document. */
export const LegalAcceptBody = z
  .array(LegalAcceptanceItem)
  .min(1)
  .max(ACCEPTED_DOCUMENTS.length)
  .refine(items => new Set(items.map(item => item.document)).size === items.length, { message: 'each document at most once' })

export const LegalAcceptResponse = z.strictObject({
  accepted: z.array(z.strictObject({ document: AcceptedDocumentSchema, version: LegalVersionSchema, acceptedAt: Timestamp })).max(ACCEPTED_DOCUMENTS.length),
  /** What is still to accept (empty once everything is). */
  required: z.array(LegalRequirementSchema).max(ACCEPTED_DOCUMENTS.length),
})

/** The token of a link in an email of the subprocessor list (confirm or unsubscribe). */
export const SubprocessorListToken = z.string().min(1).max(600)

export const SubprocessorSubscribeBody = z.strictObject({ email: Email })

/** The same answer for every address. */
export const SubprocessorSubscribeResponse = z.strictObject({ status: z.literal('received') })

export type LegalRequirement = z.infer<typeof LegalRequirementSchema>
export type LegalRequired = z.infer<typeof LegalRequiredResponse>
export type LegalAccept = z.infer<typeof LegalAcceptResponse>

export const LEGAL_ROUTES = {
  'legal.required': defineRoute({
    id: 'legal.required',
    method: 'GET',
    path: '/api/v1/legal/required',
    response: LegalRequiredResponse,
    auth: 'session',
    scope: 'user',
  }),
  'legal.accept': defineRoute({
    id: 'legal.accept',
    method: 'POST',
    path: '/api/v1/legal/accept',
    body: LegalAcceptBody,
    response: LegalAcceptResponse,
    auth: 'session',
    scope: 'user',
  }),
  'legal.subprocessors.subscribe': defineRoute({
    id: 'legal.subprocessors.subscribe',
    method: 'POST',
    path: '/api/v1/legal/subprocessors/subscribe',
    body: SubprocessorSubscribeBody,
    response: SubprocessorSubscribeResponse,
    status: 202,
    auth: 'public',
    scope: 'none',
    idempotency: { refuse: 'a public route has no caller to keep a stored answer for; the same address sent again gets the same 202' },
    maxBodyBytes: 4096,
  }),
  'legal.subprocessors.confirm': defineRoute({
    id: 'legal.subprocessors.confirm',
    method: 'POST',
    path: '/api/v1/legal/subprocessors/confirm',
    body: z.strictObject({ t: SubprocessorListToken }),
    response: z.strictObject({ ok: z.literal(true) }),
    auth: 'public',
    scope: 'none',
    maxBodyBytes: 4096,
  }),
  'legal.subprocessors.unsubscribe': defineRoute({
    id: 'legal.subprocessors.unsubscribe',
    method: 'POST',
    path: '/api/v1/legal/subprocessors/unsubscribe',
    query: z.strictObject({ t: SubprocessorListToken.optional() }),
    rawBody: { contentTypes: ['multipart/form-data', 'application/x-www-form-urlencoded', 'application/json'], timeoutSeconds: 10 },
    maxBodyBytes: 4096,
    response: z.strictObject({ ok: z.literal(true) }),
    auth: 'public',
    scope: 'none',
  }),
} as const
