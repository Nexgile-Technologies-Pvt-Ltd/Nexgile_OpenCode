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
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { ACCEPTED_DOCUMENTS, LEGAL_VERSION_PATTERN } from '../legal.ts'
import { Timestamp } from './common.ts'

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
} as const
