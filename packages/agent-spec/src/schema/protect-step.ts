/**
 * The fields of the step `protect` (STP-1): it encrypts, decrypts, signs or checks a signature, with a key that the area keeps. What does not go
 * together in them is said here; what depends on the kind of the value, such as a file, is said by the check of the package (`../check/protect.ts`).
 */
import { z } from 'zod'
import {
  isLocking, KEY_NAME, LOCKED_PARTS, type LockedPart, PROTECT_DOES, PROTECT_WAYS, type ProtectDoes, type ProtectWay, SIGNATURE_FORMS, type SignatureForm, TEXT_FORMS, WAY_NAMES, waysFor,
} from '../protect/index.ts'
import { DataSchemaSchema, type DataSchema } from './data.ts'
import { PACKAGE_LIMITS } from './limits.ts'
import { noneTwice } from './text.ts'
import { ExpressionSchema, TemplateSchema } from './values.ts'

/** How the bytes are written, for a partner who wants it in their own way. */
export interface ProtectLayout {
  /** The letters: `base64` when nothing is written. */
  as?: SignatureForm
  /** What stands one behind the other in a text or file of AES-256-GCM. The nonce, the text and the tag when nothing is written. */
  order?: LockedPart[]
}
export interface ProtectFields {
  do: ProtectDoes
  way: ProtectWay
  /** The name of a secret of the area, which an administrator has given the purpose. */
  key: string
  /** Of OpenPGP: others who can open it too, who sign it too, or who have to have signed it too. */
  more_keys?: string[]
  /** A text, a number, an object, a list or a file. */
  value: string
  /** Only these fields of the object, or of each item of the list: `iban`, or `account.iban` for one inside another. */
  fields?: string[]
  /** The signature that is checked: a text, or a file. A message of OpenPGP can have it inside, and items have it in their field `signature`. */
  signature?: string
  /** Of OpenPGP, when something is encrypted: the key that signs it. */
  sign_with?: string
  /** Of OpenPGP, when something is decrypted: the key that has to have signed it. */
  signed_by?: string
  /** A layout of the partner. Without it, the usual form of the way, which says the key too. */
  layout?: ProtectLayout
  /** What the text belongs to: it can be opened only when the same is said again. */
  bound_to?: string
  /** What stands in the opened text, when it is JSON. */
  output?: DataSchema
  /** What agents may read of the opened value. Nothing, when it is left out: they read a sign. */
  agents_may_read?: true | string[]
  /** How the new file is called. */
  file_name?: string
}

/** The field in which each item of a list has its signature. */
export const SIGNATURE_FIELD = 'signature'
/** `account.iban`: a field inside another one. A list on the way is gone through. */
export const FIELD_PATH = /^[A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*){0,7}$/

const KeyNameSchema = z.string().regex(KEY_NAME, { error: 'This is no name of a secret of the area: small letters, digits and "-", at most 63.' })
const fieldPaths = z.array(z.string().max(300).regex(FIELD_PATH, { error: 'Write the name of a field: "iban", or "account.iban" for one inside another.' })).min(1).max(PACKAGE_LIMITS.resultFields).superRefine(noneTwice)

export const protectFields = {
  do: z.enum(PROTECT_DOES, { error: `Write one of ${PROTECT_DOES.map((one) => `"${one}"`).join(', ')}.` }).describe('What it does: "encrypt", "decrypt", "sign", or "check" a signature.'),
  way: z.enum(PROTECT_WAYS, { error: `Write one of ${PROTECT_WAYS.map((one) => `"${one}"`).join(', ')}. Older ways are weak, and are not offered: docs/agents/protect.md says what to do when a partner wants one.` })
    .describe('With what. To encrypt: "aes-256-gcm" (both sides have the same key), "rsa-oaep-256" (a public key) or "openpgp" (the usual form for files). To sign: "hmac-sha256", "rsa-sha256", "rsa-pss-sha256", "ed25519" or "openpgp".'),
  key: KeyNameSchema.describe('The key: the name of a secret of the area, such as "north-pgp". An administrator gives it, with the purpose "lock" or "sign". The package never holds it.'),
  more_keys: z.array(KeyNameSchema).min(1).max(PACKAGE_LIMITS.protectKeys).superRefine(noneTwice).describe('Only for "openpgp": more keys. Each of them can open what is encrypted, signs too, or has to have signed too.').optional(),
  value: ExpressionSchema.describe('What it works on: a text, a number, an object, a list or a file: "${input.salaries}".'),
  fields: fieldPaths.describe('Only these fields of the object, or of each item of the list: [iban]. One that is missing somewhere is left out there.').optional(),
  signature: ExpressionSchema.describe('Only for "check": the signature that stands beside the value, a text or a file. Items of a list have it in their field "signature".').optional(),
  sign_with: KeyNameSchema.describe('Only for "encrypt" with "openpgp": the key that signs it too.').optional(),
  signed_by: KeyNameSchema.describe('Only for "decrypt" with "openpgp": the key that has to have signed it. Without a right signature nothing is given out.').optional(),
  layout: z
    .strictObject({
      as: z.enum(SIGNATURE_FORMS).describe('How the bytes are written: "base64" (when nothing is written), "base64url" or "hex". A signature can be "jws" too.').optional(),
      order: z.array(z.enum(LOCKED_PARTS)).refine((parts) => parts.length === LOCKED_PARTS.length && new Set(parts).size === parts.length, 'Name "nonce", "text" and "tag", each once.')
        .describe('Only for "aes-256-gcm": what stands behind what. [nonce, text, tag] when nothing is written.').optional(),
    })
    .describe('A layout of the partner. Without it, the usual form, which says with which key it was locked.').optional(),
  bound_to: TemplateSchema.describe('What it belongs to, such as "contract ${input.number}". It opens only when the same is said again, so nobody can put it into another place.').optional(),
  output: DataSchemaSchema.describe('Only for "decrypt": the shape of what was in the text, when it is JSON. Without it, it is a text.').optional(),
  // of a file they are the headings of its columns, which can be anything
  agents_may_read: z.union([z.literal(true), z.array(z.string().trim().min(1).max(300)).min(1).max(PACKAGE_LIMITS.resultFields).superRefine(noneTwice)], { error: 'Write "true", or a list of fields: [number, until].' })
    .describe('Only for "decrypt": what agents may read of it: true, or fields such as [number, until]; of a file, its columns. They read a sign in place of everything else.').optional(),
  file_name: TemplateSchema.describe('How the new file is called. Without it, the name of the file with another ending.').optional(),
}

export function protectProblems(value: ProtectFields, ctx: z.core.$RefinementCtx<unknown>): void {
  const { do: does, way, layout } = value
  const wrong = (field: keyof ProtectFields, message: string, ...more: string[]) => ctx.addIssue({ code: 'custom', message, path: [field, ...more] })
  const not = (field: keyof ProtectFields, isRight: boolean, message: string) => {
    if (value[field] !== undefined && !isRight) wrong(field, message)
  }
  const isPgp = way === 'openpgp'
  if (!waysFor(does).includes(way)) return wrong('way', `"${way}" ${isLocking(does) ? 'signs, and encrypts nothing' : 'encrypts, and signs nothing'}. For "${does}" there are ${waysFor(does).map((one) => `"${one}"`).join(', ')}.`)

  not('more_keys', isPgp && does !== 'decrypt', isPgp ? 'One key is enough to open it. Take "more_keys" out.' : `${WAY_NAMES[way]} works with one key. More than one belong to "openpgp".`)
  not('sign_with', isPgp && does === 'encrypt', '"sign_with" belongs to "encrypt" with "openpgp". With another way, sign it in a step of its own.')
  not('signed_by', isPgp && does === 'decrypt', '"signed_by" belongs to "decrypt" with "openpgp". With another way, check the signature in a step of its own.')
  if (value.more_keys?.includes(value.key)) wrong('more_keys', `"${value.key}" is the key already.`)

  not('signature', does === 'check' && value.fields === undefined, does === 'check' ? `With "fields", each item has its signature in its field "${SIGNATURE_FIELD}". Take "signature" out.` : 'Only "check" has a signature to look at.')
  if (does === 'check' && value.signature === undefined && value.fields === undefined && !isPgp) wrong('signature', 'Say where the signature is. Only a message of OpenPGP can have it inside.')

  not('layout', !isPgp, 'OpenPGP has one form, and every program for it knows it. Take "layout" out.')
  if (layout?.order && way !== 'aes-256-gcm') ctx.addIssue({ code: 'custom', message: 'Only a text of "aes-256-gcm" has three parts. Take "order" out.', path: ['layout', 'order'] })
  if (layout?.as === 'jws' && isLocking(does)) ctx.addIssue({ code: 'custom', message: `"jws" is a form of a signature. Write ${TEXT_FORMS.map((one) => `"${one}"`).join(', ')}, or take "layout" out: the usual form of an encrypted text is JWE.`, path: ['layout', 'as'] })

  not('bound_to', isLocking(does) && !isPgp, isPgp ? 'A message of OpenPGP can say nothing of this. Take "bound_to" out, or use "aes-256-gcm".' : 'A signature belongs to its text already. Take "bound_to" out.')
  if (value.bound_to !== undefined && way === 'rsa-oaep-256' && layout) wrong('bound_to', 'One block of RSA cannot say what it belongs to. Take "layout" out: then it can.')
  not('output', does === 'decrypt' && value.fields === undefined, does === 'decrypt' ? 'With "fields", each of them becomes a text again. Take "output" out.' : 'Only "decrypt" opens a text.')
  not('agents_may_read', does === 'decrypt', 'Only "decrypt" opens something that agents could read.')
  if (Array.isArray(value.agents_may_read) && value.fields) {
    for (const [index, field] of value.agents_may_read.entries()) if (!value.fields.includes(field)) ctx.addIssue({ code: 'custom', message: `"${field}" is not among the "fields" that are opened. What was never encrypted, agents read anyway.`, path: ['agents_may_read', index] })
  }
  not('file_name', isLocking(does) || (does === 'check' && isPgp && value.signature === undefined), 'Only what is encrypted or opened becomes a new file.')
}

const ProtectFieldsSchema = z.strictObject(protectFields).superRefine(protectProblems)
/** What does not go together in these fields, in the words of the check of a package. */
export const protectProblemsOf = (fields: unknown): string[] => ProtectFieldsSchema.safeParse(fields).error?.issues.map(({ message }) => message) ?? []

/** What a test encrypts or signs in its input before the run begins, with keys that are made up for the test. So everybody can read what stands in the test. */
export interface ProtectInTest {
  /** The field of the input that is encrypted, or that gets the signature. */
  at: string
  do: 'encrypt' | 'sign'
  /** Of "sign": the field of the input that is signed. */
  of?: string
  way: ProtectWay
  key: string
  more_keys?: string[]
  sign_with?: string
  fields?: string[]
  layout?: ProtectLayout
  bound_to?: string
}
export const ProtectInTestSchema: z.ZodType<ProtectInTest> = z
  .strictObject({
    at: z.string().max(300).regex(FIELD_PATH, { error: 'Write the name of a field of the input: "file", or "letter.text" for one inside another.' }).describe('The field of the input that is encrypted, or that gets the signature.'),
    do: z.enum(['encrypt', 'sign'], { error: 'Write "encrypt" or "sign".' }).describe('"encrypt" or "sign", as somebody outside has done it before the case began.'),
    of: z.string().max(300).regex(FIELD_PATH, { error: 'Write the name of a field of the input: "file", or "letter.text" for one inside another.' }).describe('Only for "sign": the field of the input that is signed. With "openpgp", the same field as in "at" gets its signature inside, as a letter that people can read.').optional(),
    way: protectFields.way,
    key: protectFields.key,
    more_keys: protectFields.more_keys,
    sign_with: protectFields.sign_with,
    fields: protectFields.fields,
    layout: protectFields.layout,
    bound_to: z.string().min(1).max(300).describe('What it belongs to, as the step says it with the values of this test: "contract 7".').optional(),
  })
  .superRefine((value, ctx) => {
    const { at: _at, of, ...rest } = value
    if (value.do === 'sign' && !value.fields && of === undefined) ctx.addIssue({ code: 'custom', message: 'Say in "of" which field of the input is signed.', path: ['of'] })
    if (of !== undefined && (value.do === 'encrypt' || value.fields)) ctx.addIssue({ code: 'custom', message: value.do === 'encrypt' ? 'Only a signature stands beside what is signed. Take "of" out.' : `With "fields", each item gets its signature in its field "${SIGNATURE_FIELD}". Take "of" out.`, path: ['of'] })
    protectProblems({ ...rest, value: '${input}' }, ctx)
  })
