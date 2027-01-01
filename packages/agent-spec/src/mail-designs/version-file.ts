/**
 * One version of a design, in the file in which it reaches a Runtime: over the link from Nexgile Studio, or by hand (STP-3). It is a DSSE envelope like the
 * statement of a release, signed with the same keys, and of a kind of its own: nobody can take one for the other. What goes out in the name of a company is
 * drawn with it, so a Runtime takes only a file whose signature it knows, and looks at the HTML once more by itself.
 */
import { z } from 'zod'
import { startOf } from '../cut/index.ts'
import { bytesOf, sha256, textOf } from '../release/bytes.ts'
import { type Envelope, readEnvelope, signedBytes, writeEnvelope } from '../release/envelope.ts'
import type { TrustedKey } from '../release/keys.ts'
import { withSignature } from '../release/sign.ts'
import { Refused, signersOf, trustedKeys } from '../release/signers.ts'
import { PersonSchema } from '../schema/index.ts'
import { ID_PATTERN } from '../schema/text.ts'
import { MAIL_DESIGN_LIMITS, type MailDesign, MailDesignSchema } from './design.ts'
import { cleanOf } from './draw.ts'
import { sizeOfDesign } from './words.ts'

export const DESIGN_TYPE = 'application/vnd.nexgile.mail-design+json'
export const DESIGN_FORMAT = 'nexgile.mail-design/v1'
/** Its HTML and its pictures, in JSON, in an envelope that writes its body in Base64. A character can take 4 bytes. */
export const DESIGN_FILE_MOST_BYTES = 500_000

const OneLine = (max: number) => z.string().trim().min(1).max(max).regex(/^[^\p{Cc}\u2028\u2029]*$/u, 'is one line')
const Head = z.object({
  /** The id never changes, and the name is for people. */
  organization: z.object({ id: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,99}$/), name: OneLine(200) }),
  /** By which a package names it: `design: suppliers`. */
  id: z.string().max(100).regex(ID_PATTERN),
  title: OneLine(MAIL_DESIGN_LIMITS.title),
  number: z.int().min(1).max(1_000_000_000),
  /** When it was taken into use. The signer says so, and nobody else can check it. */
  time: z.iso.datetime(),
  by: PersonSchema,
})
export type DesignHead = z.infer<typeof Head>
export interface DesignVersion extends DesignHead {
  design: MailDesign
}

export type PreparedDesign = { ok: true; /** The file without a signature, for `signedDesign`. */ file: Uint8Array; to_sign: Uint8Array } | { ok: false; message: string }

/** The design as it goes out: its HTML as it is after the cleaning. */
export const cleanedDesign = (design: MailDesign): MailDesign => { const clean = cleanOf(design); return clean ? { ...design, html: clean.html } : design }

/** Makes the file of a version and the bytes that have to be signed with Ed25519, for a key that is somewhere else. */
export function prepareDesign({ design, ...head }: DesignVersion): PreparedDesign {
  const read = z.strictObject({ ...Head.shape, design: MailDesignSchema }).safeParse({ ...head, design: cleanedDesign(design) })
  if (!read.success) {
    const { path, message } = read.error.issues[0]!
    return { ok: false, message: `${path.join('.')} ${message}` }
  }
  const problem = problemOf(read.data.design) ?? sizeProblemOf(read.data.design)
  if (problem !== null) return { ok: false, message: problem }
  const body = bytesOf(JSON.stringify({ format: DESIGN_FORMAT, ...read.data }))
  return { ok: true, file: writeEnvelope({ type: DESIGN_TYPE, body, signatures: [] }), to_sign: signedBytes(DESIGN_TYPE, body) }
}

/** What stands in the way of an email with this design. Null: nothing. */
function problemOf(design: MailDesign): string | null {
  const clean = cleanOf(design)
  if (clean && clean.problems.length > 0) return `The HTML has not all places of the email, or some cannot be read: ${clean.problems.map(({ place }) => `{{${place}}}`).join(', ')}.`
  if (clean && clean.taken.length > 0) return `The HTML holds what no email may have: line ${clean.taken[0]!.line}, ${clean.taken[0]!.text}`
  return null
}
/** Asked only before it is signed: a Runtime leaves the pictures out of an email that gets too large. */
function sizeProblemOf(design: MailDesign): string | null {
  const { bytes, isTooLarge } = sizeOfDesign(design)
  return isTooLarge ? `An email in this design has about ${Math.ceil(bytes / 1000)} KB, and some mail programs cut off what is above ${MAIL_DESIGN_LIMITS.mailBytes / 1000}. Take smaller pictures or a shorter HTML.` : null
}

/** Puts a signature into the file. One that does not fit is refused. */
export async function signedDesign(file: Uint8Array, by: { public_key: string; signature: Uint8Array }): Promise<Uint8Array | null> {
  if (readEnvelope(file)?.type !== DESIGN_TYPE) return null
  const signed = await withSignature(file, by)
  return signed.ok ? signed.envelope : null
}

/** Why a version is refused. The words are stored, so they never change. */
export const DESIGN_REFUSALS = [
  /** The file is damaged, too large, or something else. */
  'not_design',
  'unknown_key', 'key_revoked', 'key_expired', 'bad_signature', 'format_too_new',
  /** Its HTML holds what no email may have, although it is signed. */
  'not_clean',
  /** It is for others: a Runtime belongs to one organisation. */
  'other_organization',
] as const
export type DesignRefusal = (typeof DESIGN_REFUSALS)[number]
export interface ReadDesign extends DesignVersion {
  /** The SHA-256 of what was signed. Two files with other signatures of the same version have the same one. */
  digest: string
}
export type DesignResult = { ok: true; version: ReadDesign } | { ok: false; reason: DesignRefusal; message: string }

class NotTaken extends Error {
  readonly reason: DesignRefusal
  constructor(reason: DesignRefusal, message: string) {
    super(message)
    this.reason = reason
  }
}

function envelopeOf(file: Uint8Array): Envelope {
  const envelope = file.length > DESIGN_FILE_MOST_BYTES ? null : readEnvelope(file)
  if (!envelope) throw new NotTaken('not_design', 'This file holds no design for emails, or it is damaged.')
  if (envelope.type !== DESIGN_TYPE) throw new NotTaken('not_design', `This is a signed file of the kind "${startOf(envelope.type, 100)}", and no design for emails.`)
  return envelope
}
async function versionIn(envelope: Envelope): Promise<ReadDesign> {
  let said: unknown
  try {
    said = JSON.parse(textOf(envelope.body) ?? '')
  } catch {
    throw new NotTaken('not_design', 'What was signed cannot be read.')
  }
  const { format, design } = (typeof said === 'object' && said !== null ? said : {}) as { format?: unknown; design?: unknown }
  if (format !== DESIGN_FORMAT) throw new NotTaken('format_too_new', `This file has the format "${startOf(String(format), 100)}", and this program knows "${DESIGN_FORMAT}". Use a newer version of this program.`)
  const [head, read] = [Head.safeParse(said), MailDesignSchema.safeParse(design)]
  if (!head.success || !read.success) throw new NotTaken('not_design', 'What was signed is no whole design for emails.')
  const problem = problemOf(read.data)
  if (problem !== null) throw new NotTaken('not_clean', problem)
  return { ...head.data, design: read.data, digest: await sha256(envelope.body) }
}

/** What stands in a file that somebody has checked before. Null: it is none, or it is not clean. */
export async function readDesignFile(file: Uint8Array): Promise<ReadDesign | null> {
  try {
    return await versionIn(envelopeOf(file))
  } catch (error) {
    if (error instanceof NotTaken) return null
    throw error
  }
}

/**
 * Whether a file may be taken as a design of the organisation. It never throws because of what the file holds; it throws a `TypeError` when the list of trusted
 * keys itself is wrong. `organization`: the one to which this Runtime belongs. Null: it does not know that yet.
 */
export async function verifyDesign(file: Uint8Array, { keys, now = new Date(), organization }: { keys: readonly TrustedKey[]; now?: Date; organization: { id: string; name: string } | null }): Promise<DesignResult> {
  const trusted = await trustedKeys(keys)
  try {
    const envelope = envelopeOf(file)
    await signersOf(envelope, trusted, now, 'file')
    const version = await versionIn(envelope)
    if (organization && organization.id !== version.organization.id) throw new NotTaken('other_organization', `This is a design of "${version.organization.name}". This Runtime belongs to "${organization.name}".`)
    return { ok: true, version }
  } catch (error) {
    if (error instanceof NotTaken) return { ok: false, reason: error.reason, message: error.message }
    if (error instanceof Refused) return { ok: false, reason: isOfKey(error.reason) ? error.reason : 'not_design', message: error.message }
    throw error
  }
}

const isOfKey = (reason: string): reason is 'unknown_key' | 'key_revoked' | 'key_expired' | 'bad_signature' => ['unknown_key', 'key_revoked', 'key_expired', 'bad_signature'].includes(reason)
