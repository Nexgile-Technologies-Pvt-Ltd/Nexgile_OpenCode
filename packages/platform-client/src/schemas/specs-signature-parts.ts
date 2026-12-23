/** The parts of a signature that a policy, an approval and the signatures' own routes share (SGN-11; `specs-signatures.ts`). */
import { z } from 'zod'
import { Id } from './common.ts'
import { Sha256Hex } from './file-transfers.ts'

export const SIGNATURE_RULE_LIMITS = { meanings: 10, meaningChars: 80 } as const

/** What a person says with their signature, such as "Approver": the words that are printed, in the language of the policy. */
export const SignatureMeaning = z.string().trim().min(1).max(SIGNATURE_RULE_LIMITS.meaningChars).regex(/^[^\p{Cc}]*$/u, { message: 'must be one line' })

/** With it, every approval of the policy is signed: the approver chooses one of the meanings and signs in again. */
export const SignatureRule = z.strictObject({
  meanings: z
    .array(SignatureMeaning)
    .min(1)
    .max(SIGNATURE_RULE_LIMITS.meanings)
    .refine((m) => new Set(m.map((x) => x.toLowerCase())).size === m.length, { message: 'must not repeat a meaning' }),
})
export type SignatureRule = z.infer<typeof SignatureRule>

/** With the Nexgile account, a code sent to the person's mailbox, or the single sign-on of their organisation. */
export const SIGN_IN_WAYS = ['account', 'email_code', 'single_sign_on'] as const
export type SignInWay = (typeof SIGN_IN_WAYS)[number]

/** An IANA time zone, as `Intl` names it. */
export const TimeZoneName = z.string().min(1).max(64).regex(/^[A-Za-z0-9_+\-/]+$/, { message: 'must be a time zone, such as Europe/Berlin' })
/** The moment on the clock of the person who signed, with its offset: `2026-12-23T20:56:12+05:30`. */
export const SignedLocal = z.string().max(25).regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}[+-]\d{2}:\d{2}$/, { message: 'must be a date and time with its offset' })

/** The signature of an approval, as the approval shows it: the name, the person signed for and the time are the approval's. */
export const ApprovalSignature = z.strictObject({
  id: Id,
  meaning: SignatureMeaning,
  signedLocal: SignedLocal,
  timeZone: TimeZoneName,
  method: z.enum(SIGN_IN_WAYS),
  /** Of the text that was signed. */
  sha256: Sha256Hex,
})
export type ApprovalSignature = z.infer<typeof ApprovalSignature>
