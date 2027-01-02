/**
 * One version of the rules of an organisation, in the file in which it reaches a Runtime: over the link from Nexgile Studio, or by hand. It is a
 * DSSE envelope like the statement of a release, signed with the same keys, and of a kind of its own: nobody can take one for the other.
 */
import { z } from 'zod'
import { startOf } from '../cut/index.ts'
import { bytesOf, sha256, textOf } from '../release/bytes.ts'
import { type Envelope, readEnvelope, signedBytes, writeEnvelope } from '../release/envelope.ts'
import type { TrustedKey } from '../release/keys.ts'
import { withSignature } from '../release/sign.ts'
import { Refused, signersOf, trustedKeys } from '../release/signers.ts'
import { PersonSchema } from '../schema/index.ts'
import { type OrganizationRules, OrganizationRulesSchema, readKnownRules, RULES_MOST } from './rules.ts'

export const RULES_TYPE = 'application/vnd.nexgile.organization-rules+json'
export const RULES_FORMAT = 'nexgile.organization-rules/v1'
/** An envelope writes its body in Base64, and a character can take 4 bytes. */
export const RULES_FILE_MOST_BYTES = RULES_MOST * 6

const OneLine = (max: number) => z.string().trim().min(1).max(max).regex(/^[^\p{Cc}\u2028\u2029]*$/u, 'is one line')
const Head = z.object({
  /** The id never changes, and the name is for people. */
  organization: z.object({ id: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,99}$/), name: OneLine(200) }),
  number: z.int().min(1).max(1_000_000_000),
  /** When it was approved. The signer says so, and nobody else can check it. */
  time: z.iso.datetime(),
  /** Why it is as it is, in the words of the person who asked for it. */
  reason: z.string().trim().min(1).max(2_000),
  written_by: z.array(PersonSchema).min(1).max(50),
  approved_by: PersonSchema,
  /** The ready sets for laws that are on (SAF-8). What they ask for stands in the rules already. A program that does not know one says nothing of it. */
  sets: z.array(z.object({ id: z.string().regex(/^[a-z][a-z0-9-]{0,62}$/), edition: z.int().min(1) })).max(100).optional(),
})
export type RulesHead = z.infer<typeof Head>
export interface RulesVersion extends RulesHead {
  rules: OrganizationRules
}

export type PreparedRules = { ok: true; /** The file without a signature, for `signedRules`. */ file: Uint8Array; to_sign: Uint8Array } | { ok: false; message: string }

/** Makes the file of a version and the bytes that have to be signed with Ed25519, for a key that is somewhere else. */
export function prepareRules({ rules, ...head }: RulesVersion): PreparedRules {
  const read = z.strictObject({ ...Head.shape, rules: OrganizationRulesSchema }).safeParse({ ...head, rules })
  if (!read.success) {
    const { path, message } = read.error.issues[0]!
    return { ok: false, message: `${path.join('.')} ${message}` }
  }
  const body = bytesOf(JSON.stringify({ format: RULES_FORMAT, ...head, rules }))
  return { ok: true, file: writeEnvelope({ type: RULES_TYPE, body, signatures: [] }), to_sign: signedBytes(RULES_TYPE, body) }
}

/** Puts a signature into the file. One that does not fit is refused. */
export async function signedRules(file: Uint8Array, by: { public_key: string; signature: Uint8Array }): Promise<Uint8Array | null> {
  if (readEnvelope(file)?.type !== RULES_TYPE) return null
  const signed = await withSignature(file, by)
  return signed.ok ? signed.envelope : null
}

/** Why a version is refused. The words are stored, so they never change. */
export const RULES_REFUSALS = [
  /** The file is damaged, too large, or something else. */
  'not_rules',
  'unknown_key', 'key_revoked', 'key_expired', 'bad_signature', 'format_too_new',
  /** It is for others: a Runtime belongs to one organisation. */
  'other_organization',
  /** The Runtime has this version, or one that came after it. Going back is a new version with the old content. */
  'older_number',
] as const
export type RulesRefusal = (typeof RULES_REFUSALS)[number]

export interface ReadRules extends RulesVersion {
  /** The SHA-256 of what was signed. Two files with other signatures of the same version have the same one. */
  digest: string
  /** What stands in the version and is not known here. Everything else holds. */
  notKnown: string[]
  signed_by: { key_id: string; name: string }[]
}
export type RulesResult = { ok: true; version: ReadRules } | { ok: false; reason: RulesRefusal; message: string }

export interface RulesOptions {
  keys: readonly TrustedKey[]
  now?: Date
  /** The version that holds now. Null: this Runtime has none yet, and belongs to nobody. */
  has: { organization: { id: string; name: string }; number: number } | null
}

class NotTaken extends Error {
  readonly reason: RulesRefusal
  constructor(reason: RulesRefusal, message: string) {
    super(message)
    this.reason = reason
  }
}

interface Opened {
  envelope: Envelope
  read(): Promise<Omit<ReadRules, 'signed_by'>>
}
function open(file: Uint8Array): Opened {
  const envelope = file.length > RULES_FILE_MOST_BYTES ? null : readEnvelope(file)
  if (!envelope) throw new NotTaken('not_rules', 'This file holds no version of the rules of an organization, or it is damaged.')
  if (envelope.type !== RULES_TYPE) throw new NotTaken('not_rules', `This is a signed file of the kind "${startOf(envelope.type, 100)}", and no version of the rules of an organization.`)
  const read = async () => {
    let said: unknown
    try {
      said = JSON.parse(textOf(envelope.body) ?? '')
    } catch {
      throw new NotTaken('not_rules', 'What was signed cannot be read.')
    }
    const { format, rules } = (typeof said === 'object' && said !== null ? said : {}) as { format?: unknown; rules?: unknown }
    if (format !== RULES_FORMAT) throw new NotTaken('format_too_new', `This file has the format "${startOf(String(format), 100)}", and this program knows "${RULES_FORMAT}". Use a newer version of this program.`)
    const head = Head.safeParse(said)
    if (!head.success || typeof rules !== 'object' || rules === null || Array.isArray(rules)) throw new NotTaken('not_rules', 'What was signed is no whole version of the rules of an organization.')
    return { ...head.data, ...readKnownRules(rules), digest: await sha256(envelope.body) }
  }
  return { envelope, read }
}

/** What stands in a file that somebody has checked before. Null: it is none. */
export async function readRulesFile(file: Uint8Array): Promise<Omit<ReadRules, 'signed_by'> | null> {
  try {
    return await open(file).read()
  } catch (error) {
    if (error instanceof NotTaken) return null
    throw error
  }
}

/**
 * Whether a file may be taken as the rules of the organisation, and what stands in it. It never throws because of what the file holds; it throws a
 * `TypeError` when the list of trusted keys itself is wrong.
 */
export async function verifyRules(file: Uint8Array, { keys, now = new Date(), has }: RulesOptions): Promise<RulesResult> {
  const trusted = await trustedKeys(keys)
  try {
    const { envelope, read } = open(file)
    const signed_by = await signersOf(envelope, trusted, now, 'file')
    const version = await read()
    const { organization, number } = version
    if (has && has.organization.id !== organization.id) throw new NotTaken('other_organization', `These are the rules of "${organization.name}". This Runtime belongs to "${has.organization.name}".`)
    if (has && number <= has.number) throw new NotTaken('older_number', number === has.number ? `Version ${number} holds here already.` : `This is version ${number}, and version ${has.number} holds here. To go back, somebody approves a new version with the old content.`)
    return { ok: true, version: { ...version, signed_by } }
  } catch (error) {
    if (error instanceof NotTaken) return { ok: false, reason: error.reason, message: error.message }
    if (error instanceof Refused) return { ok: false, reason: isOfKey(error.reason) ? error.reason : 'not_rules', message: error.message }
    throw error
  }
}

const isOfKey = (reason: string): reason is 'unknown_key' | 'key_revoked' | 'key_expired' | 'bad_signature' => ['unknown_key', 'key_revoked', 'key_expired', 'bad_signature'].includes(reason)
