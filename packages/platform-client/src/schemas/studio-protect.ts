/**
 * "Try it" of a step that encrypts, decrypts, signs or checks a signature (STP-1, docs/agents/protect.md): there and back with made-up keys, so that a person
 * sees what a partner gets, and a partner can send what their program makes before anybody has a real key. Nothing of a try is kept.
 *
 * Behind `studio.gaps.flw`:
 *
 * POST /api/v1/orgs/:orgId/studio/projects/:projectId/protect/try   studio.protect.try   studio.package.edit
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id } from './common.ts'
import { studioWrite } from './studio-rights.ts'

export const STUDIO_PROTECT_LIMITS = {
  /** Bytes of a text or a file, before it is locked and after. */
  bytes: 256 * 1024,
  keys: 20,
  fields: 100,
} as const
const L = STUDIO_PROTECT_LIMITS

/** `PROTECT_DOES`, `PROTECT_WAYS`, `SIGNATURE_FORMS` and `LOCKED_PARTS` of `@nexgile/agent-spec/protect`. */
export const STUDIO_PROTECT_DOES = ['encrypt', 'decrypt', 'sign', 'check'] as const
export const STUDIO_PROTECT_WAYS = ['aes-256-gcm', 'rsa-oaep-256', 'openpgp', 'hmac-sha256', 'rsa-sha256', 'rsa-pss-sha256', 'ed25519'] as const
export const STUDIO_PROTECT_FORMS = ['base64', 'base64url', 'hex', 'jws'] as const
export const STUDIO_PROTECT_PARTS = ['nonce', 'text', 'tag'] as const

const KeyName = z.string().regex(/^[a-z0-9][a-z0-9-]{0,62}$/)
/** A file has more bytes as base64, and what is locked is longer than it was. */
const Bytes = z.string().max(Math.ceil((L.bytes * 4) / 3) + 4)

/** The fields of the step that say how it is done. What does not go together in them is refused, with the words of the check of the package. */
export const StudioProtectStep = z.strictObject({
  do: z.enum(STUDIO_PROTECT_DOES),
  way: z.enum(STUDIO_PROTECT_WAYS),
  key: KeyName,
  more_keys: z.array(KeyName).max(L.keys).optional(),
  sign_with: KeyName.optional(),
  signed_by: KeyName.optional(),
  fields: z.array(z.string().max(300)).max(L.fields).optional(),
  layout: z.strictObject({ as: z.enum(STUDIO_PROTECT_FORMS).optional(), order: z.array(z.enum(STUDIO_PROTECT_PARTS)).length(3).optional() }).optional(),
})
export type StudioProtectStep = z.infer<typeof StudioProtectStep>

export const StudioProtectTry = z.strictObject({
  step: StudioProtectStep,
  /** What is locked or signed; with `fields` of something that is signed, an object as JSON. Of a file: its bytes as base64. */
  clear: Bytes,
  /** The name of the file. Null: it is a text. */
  file: z.string().min(1).max(255).nullable(),
  /** What the text belongs to, with the values of this try in it. */
  boundTo: z.string().min(1).max(1_000).nullable(),
  /** Only for "check": the signature stands around the text, and not beside it. */
  isInside: z.boolean(),
  /** Only for "decrypt" and "check": what the other side has made with the made-up key. Null: the platform makes it, out of `clear`. Of a file: its bytes as base64. */
  theirs: Bytes.nullable(),
})
export type StudioProtectTry = z.infer<typeof StudioProtectTry>

export const StudioProtectTried = z.strictObject({
  /** Why it does not work, in words. Null: it does. */
  problem: z.strictObject({ code: z.string(), message: z.string() }).nullable(),
  /** What goes to the other side, or came from there: the locked text or the signature. Of a file: its bytes as base64. */
  made: z.string().nullable(),
  /** What came out in the end. Of a file: its bytes as base64. */
  clear: z.string().nullable(),
  /** The very text that was signed, when only some fields of an object are. */
  signed: z.string().nullable(),
  signature: z.strictObject({ valid: z.boolean(), problem: z.string().nullable() }).nullable(),
  signedBy: z.array(z.string()),
  /** The made-up keys that the other side needs to try its part. They protect nothing. */
  keys: z.array(z.strictObject({ name: z.string(), half: z.enum(['both', 'private', 'public']), text: z.string() })),
})
export type StudioProtectTried = z.infer<typeof StudioProtectTried>

export const STUDIO_PROTECT_ROUTES = {
  'studio.protect.try': defineRoute({
    id: 'studio.protect.try', ...studioWrite, method: 'POST', repeatable: true, path: '/api/v1/orgs/:orgId/studio/projects/:projectId/protect/try',
    params: z.strictObject({ orgId: Id, projectId: Id }), body: StudioProtectTry, response: StudioProtectTried,
    idempotency: { refuse: 'nothing is kept: the same try can be made again' }, maxBodyBytes: 1024 * 1024,
  }),
} as const
