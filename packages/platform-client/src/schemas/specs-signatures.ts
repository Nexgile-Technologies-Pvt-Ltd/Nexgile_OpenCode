/**
 * Signatures (SGN-11): an approval that its person signs with a printed name, the time and a meaning, right after they
 * signed in again.
 *
 * POST   /api/v1/orgs/:orgId/specs/:specId/phases/:phase/signing-requests       specs.signing.start          who may approve the phase
 * POST   /api/v1/orgs/:orgId/guest/documents/:documentId/signing-requests       guest.documents.startSigning a guest who may (SGN-2)
 * GET    /api/v1/orgs/:orgId/signing-requests/:signingId                        specs.signing.get            whoever started it
 * POST   /api/v1/orgs/:orgId/signing-requests/:signingId/sign                   specs.signing.sign           whoever started it, signed in again since
 * DELETE /api/v1/orgs/:orgId/signing-requests/:signingId                        specs.signing.cancel         whoever started it
 * GET    /api/v1/orgs/:orgId/documents/:documentId/signatures                   specs.signatures.list        who reads the document
 * GET    /api/v1/orgs/:orgId/documents/:documentId/signatures/:signatureId/check specs.signatures.check      who reads the document
 *
 * A policy with `signature` takes no other approval: `specs.phases.approve` answers 409 `signature_required`. Only a person
 * in a browser signs, never an API token or an MCP client. Each signature asks for a sign-in of its own, made after the
 * person chose its meaning; the same sign-in gives no second one (docs/specs/signatures.md has the reasons).
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, Timestamp } from './common.ts'
import { Sha256Hex } from './file-transfers.ts'
import { APPROVAL_LIMITS, ApprovePhaseBody, SpecPhaseSchema } from './specs-approvals.ts'
import { SIGN_IN_WAYS, SignatureMeaning, SignedLocal, TimeZoneName } from './specs-signature-parts.ts'

export const SIGNATURE_LIMITS = {
  /** From choosing the meaning until the signature. */
  requestMinutes: 15,
  /** From signing in again until the signature. */
  confirmMinutes: 5,
  /** Signatures listed of one document, the newest. */
  listed: 200,
} as const

const Name = z.string().min(1).max(200)

/** What is printed of a signature, on the page and in every file. */
const PRINTED = {
  id: Id,
  /** The person's name as it was then, whatever the account is called now. */
  printedName: Name,
  /** SGN-2: a guest signed, with the mail domain of their account then. */
  guest: z.strictObject({ domain: z.string().max(255) }).optional(),
  /** SGN-8: a deputy signed for this person. */
  signedFor: Name.optional(),
  meaning: SignatureMeaning,
  signedAt: Timestamp,
  signedLocal: SignedLocal,
  timeZone: TimeZoneName,
  method: z.enum(SIGN_IN_WAYS),
} as const

/** A signature on a document of a spec, newest first. */
export const DocumentSignature = z.strictObject({
  ...PRINTED,
  phase: SpecPhaseSchema,
  /** The text that was signed: the version, its revision and the SHA-256 of its Markdown. */
  versionId: Id,
  revision: z.number().int().min(1),
  sha256: Sha256Hex,
  /** The document still holds that text. */
  sameText: z.boolean(),
  /** The approval it belongs to was withdrawn, or the phase reopened: the signature stays as a fact. */
  withdrawnAt: Timestamp.nullable(),
})
export type DocumentSignature = z.infer<typeof DocumentSignature>
export const DocumentSignatures = z.strictObject({ items: z.array(DocumentSignature).max(SIGNATURE_LIMITS.listed), more: z.boolean() })
export type DocumentSignatures = z.infer<typeof DocumentSignatures>

/**
 * What a check found: the stored sum compared with the text of the version now (`text`), and whether the record of the
 * signature is as it was written (`record`; `unknown` when the key it was sealed with is not here any more).
 */
export const SignatureCheck = z.strictObject({
  signatureId: Id,
  checkedAt: Timestamp,
  fits: z.boolean(),
  text: z.strictObject({ versionId: Id, revision: z.number().int().min(1), signed: Sha256Hex, found: Sha256Hex.nullable() }),
  /** DSI-1: how many of the other texts signed with it, the design and its API contracts, do not fit. */
  others: z.number().int().min(1).max(11).optional(),
  record: z.enum(['intact', 'changed', 'unknown']),
})
export type SignatureCheck = z.infer<typeof SignatureCheck>

/**
 * `sign_in`: they have not signed in since they started; `old_sign_in`: they did, but the identity provider let them in on
 * an earlier sign-in, or did not say when it asked them; `ready`: they can sign until `signBy`; `ended`: cancelled, or too late.
 */
export const SIGNING_STATES = ['sign_in', 'old_sign_in', 'ready', 'signed', 'ended'] as const
export const SigningRequest = z.strictObject({
  id: Id,
  state: z.enum(SIGNING_STATES),
  specId: Id,
  phase: SpecPhaseSchema,
  meaning: SignatureMeaning,
  note: z.string().max(APPROVAL_LIMITS.noteChars).nullable(),
  revision: z.number().int().min(1),
  /** What will be printed; null for an account without a name (409 `conflict`, reason `name_missing`, on starting). */
  printedName: Name.nullable(),
  /** Printed with the name: the mail domain of a guest, and the person a deputy signs for. */
  guest: PRINTED.guest,
  signedFor: PRINTED.signedFor,
  timeZone: TimeZoneName,
  /** Signs the person in again and comes back to the page. */
  signInUrl: z.string().max(8192),
  expiresAt: Timestamp,
  signBy: Timestamp.nullable(),
})
export type SigningRequest = z.infer<typeof SigningRequest>

const SIGNING = {
  meaning: SignatureMeaning,
  timeZone: TimeZoneName,
  /** The page to come back to; the address gets `sign=<id>`. Anything that is not a local path means `/`. */
  returnTo: z.string().max(2000).optional(),
} as const
export const StartSigningBody = ApprovePhaseBody.extend(SIGNING)
export type StartSigningBody = z.infer<typeof StartSigningBody>

/** Where the phase stands once it is signed. */
export const SigningResult = z.strictObject({ signatureId: Id, phase: SpecPhaseSchema, count: z.number().int().min(0), required: z.number().int().min(1), approved: z.boolean() })
export type SigningResult = z.infer<typeof SigningResult>

const RequestParams = z.strictObject({ orgId: Id, signingId: Id })
const DocumentParams = z.strictObject({ orgId: Id, documentId: Id })
const REQUEST = '/api/v1/orgs/:orgId/signing-requests/:signingId'
const SIGNATURES = '/api/v1/orgs/:orgId/documents/:documentId/signatures'
const session = { auth: 'session', scope: 'org' } as const
/** As approving: 501 change ids of each of 10 contracts, and their reasons. */
const maxBodyBytes = 1024 * 1024

export const SPECS_SIGNATURE_ROUTES = {
  'specs.signing.start': defineRoute({
    id: 'specs.signing.start',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/specs/:specId/phases/:phase/signing-requests',
    params: z.strictObject({ orgId: Id, specId: Id, phase: SpecPhaseSchema }),
    body: StartSigningBody,
    response: SigningRequest,
    status: 201,
    idempotency: 'supported',
    maxBodyBytes,
    ...session,
  }),
  'guest.documents.startSigning': defineRoute({
    id: 'guest.documents.startSigning',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/guest/documents/:documentId/signing-requests',
    params: DocumentParams,
    body: StartSigningBody,
    response: SigningRequest,
    status: 201,
    idempotency: 'supported',
    maxBodyBytes,
    ...session,
  }),
  'specs.signing.get': defineRoute({ id: 'specs.signing.get', method: 'GET', path: REQUEST, params: RequestParams, response: SigningRequest, ...session }),
  'specs.signing.sign': defineRoute({ id: 'specs.signing.sign', method: 'POST', path: `${REQUEST}/sign`, params: RequestParams, response: SigningResult, ...session }),
  'specs.signing.cancel': defineRoute({ id: 'specs.signing.cancel', method: 'DELETE', path: REQUEST, params: RequestParams, response: z.undefined(), status: 204, ...session }),
  'specs.signatures.list': defineRoute({ id: 'specs.signatures.list', method: 'GET', path: SIGNATURES, params: DocumentParams, response: DocumentSignatures, ...session }),
  'specs.signatures.check': defineRoute({
    id: 'specs.signatures.check',
    method: 'GET',
    path: `${SIGNATURES}/:signatureId/check`,
    params: DocumentParams.extend({ signatureId: Id }),
    response: SignatureCheck,
    ...session,
  }),
} as const
