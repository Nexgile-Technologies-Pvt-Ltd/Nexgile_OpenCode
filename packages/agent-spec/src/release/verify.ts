/** Whether a release may be installed, and if not, why. */
import { readPackage, type FileProblem, type OpenPackage } from '../files/index.ts'
import { PACKAGE_FORMAT, pathText, readPart, type AgentPackage } from '../schema/index.ts'
import { BESIDE, RELEASE_LIMITS, REPORT_PATH, STATEMENT_PATH, unpackPackage } from './archive.ts'
import { sha256, textOf } from './bytes.ts'
import { digestPackage } from './digest.ts'
import { readEnvelope, signedBytes, type Envelope } from './envelope.ts'
import { isSignedBy, readPublicKey, TrustedKeySchema, type PublicKey, type TrustedKey } from './keys.ts'
import { STATEMENT_TYPE, StatementSchema, type Statement } from './statement.ts'
import { ArchiveError, entriesOf } from './tar.ts'

/** Why a release is refused. The words are stored, so they never change. */
export const REFUSALS = [
  /** The file is damaged, breaks a limit, or is no release at all. */
  'not_a_release',
  'unknown_key',
  'key_revoked',
  /** Its time is over, or has not begun. */
  'key_expired',
  'bad_signature',
  /** Files or the test report are not those that were signed. */
  'digest_differs',
  'format_too_new',
  'test_report_missing',
  /** Signed, but its files are not valid for this program. */
  'package_invalid',
] as const
export type ReleaseRefusal = (typeof REFUSALS)[number]

export interface VerifyOptions {
  keys: readonly TrustedKey[]
  /** The time that the dates of the keys are compared with. Now, when it is left out. */
  now?: Date
  /** `optional` is for an area that is marked as test. */
  test_report?: 'required' | 'optional'
}

export type VerifyResult =
  | {
      ok: true
      statement: Statement
      /** The files that were signed, already read. */
      package: OpenPackage<AgentPackage>
      report?: Uint8Array
      /** The trusted keys whose signatures fit. A key that is revoked later takes its releases with it (RTM-6). */
      signed_by: { key_id: string; name: string }[]
    }
  | {
      ok: false
      reason: ReleaseRefusal
      message: string
      /** The path in the archive, when it is about one file. */
      file?: string
      /** Only when a trusted key has signed it: otherwise nobody knows whose words these are. */
      statement?: Statement
      /** With `package_invalid`: what is wrong in which file. */
      problems?: FileProblem[]
    }

/** What the files of a release say, without a word about who signed it. */
export type ReleaseFiles =
  | { ok: true; digest: string; model: AgentPackage }
  /** The archive itself. */
  | { ok: false; why: 'damaged'; message: string; file?: string }
  /** They have another digest than the one that was asked for, so nobody has read them. */
  | { ok: false; why: 'other_files' }
  | { ok: false; why: 'invalid'; problems: FileProblem[] }

/** As `VerifyResult`, with the model alone: whoever has read the files may be somewhere else. */
export type VerifiedRelease = Omit<Extract<VerifyResult, { ok: true }>, 'package'> & { model: AgentPackage }

class Refused extends Error {
  readonly reason: ReleaseRefusal
  readonly more: { file?: string; problems?: FileProblem[] }

  constructor(reason: ReleaseRefusal, message: string, more: { file?: string; problems?: FileProblem[] } = {}) {
    super(message)
    this.reason = reason
    this.more = more
  }
}

const day = (time: string) => time.slice(0, 10)

/** Finds the trusted keys that have signed the envelope and that may be used now. */
async function signersOf(envelope: Envelope, trusted: readonly { key: PublicKey; trust: TrustedKey }[], now: Date): Promise<{ key_id: string; name: string }[]> {
  const { type, body, signatures } = envelope
  if (signatures.length === 0) throw new Refused('not_a_release', 'Nobody has signed this release.')
  if (signatures.length > RELEASE_LIMITS.signatures) throw new Refused('not_a_release', `A release has at most ${RELEASE_LIMITS.signatures} signatures. This one has ${signatures.length}.`)
  const bytes = signedBytes(type, body)
  const good = new Map<string, string>()
  const problems: Refused[] = []
  for (const { keyid, signature } of signatures) {
    // The id beside a signature is not signed. It only says which keys to try, and a wrong one finds none.
    const named = trusted.filter(({ key }) => keyid === '' || key.id === keyid)
    const fitting: typeof named = []
    for (const one of named) if (await isSignedBy(one.key, signature, bytes)) fitting.push(one)
    if (fitting.length === 0) {
      problems.push(
        keyid !== '' && named.length > 0
          ? new Refused('bad_signature', `The signature of "${named[0]!.trust.name}" does not fit. The release was changed after it was signed, or the file is damaged.`)
          : new Refused('unknown_key', `The key${keyid === '' ? '' : ` ${keyid.slice(0, 16)}`} of this release is not trusted here. If you know who has signed it, add the public key to the trusted keys.`),
      )
      continue
    }
    const revoked = fitting.find(({ trust }) => trust.state === 'revoked')
    if (revoked) {
      problems.push(new Refused('key_revoked', `The key "${revoked.trust.name}" was revoked, so nothing that it has signed is trusted. Sign the release again with another key.`))
      continue
    }
    const usable = fitting.find(({ trust: { valid_from, valid_until } }) => !(valid_from && now < new Date(valid_from)) && !(valid_until && now >= new Date(valid_until)))
    if (usable) {
      good.set(usable.key.id, usable.trust.name)
      continue
    }
    const { name, valid_from, valid_until } = fitting[0]!.trust
    problems.push(new Refused('key_expired', valid_until && now >= new Date(valid_until) ? `The key "${name}" was valid until ${day(valid_until)}. Sign the release again with a new key.` : `The key "${name}" is valid from ${day(valid_from!)} on, and not yet.`))
  }
  if (good.size > 0) return [...good].map(([key_id, name]) => ({ key_id, name }))
  // What says most about the release comes first
  const order: ReleaseRefusal[] = ['key_revoked', 'key_expired', 'bad_signature', 'unknown_key']
  throw problems.sort((a, b) => order.indexOf(a.reason) - order.indexOf(b.reason))[0]!
}

/** The statement of a trusted signer. */
function readStatement({ type, body }: Envelope): Statement {
  if (type !== STATEMENT_TYPE) throw new Refused('not_a_release', `This is a signed file of the kind "${type.slice(0, 100)}", and no release of an agent package.`)
  let value: unknown
  try {
    value = JSON.parse(textOf(body) ?? '')
  } catch {
    throw new Refused('not_a_release', 'The statement of this release cannot be read.')
  }
  const versionOf = (format: unknown) => (typeof format === 'string' ? Number(/^nexgile\.agents\/v(\d{1,9})$/.exec(format)?.[1]) : Number.NaN)
  const format = (value as { format?: unknown } | null)?.format
  const newer = 'Use a newer version of this program.'
  if (versionOf(format) > versionOf(PACKAGE_FORMAT)) throw new Refused('format_too_new', `This release has the format "${format as string}", and this program knows "${PACKAGE_FORMAT}". ${newer}`)
  const read = readPart(StatementSchema, value)
  if (read.ok) return read.value
  const [first] = read.problems
  // Never pass over something that a signer has said and that this program does not understand
  if (read.problems.every(({ code }) => code === 'unknown_field')) throw new Refused('format_too_new', `The statement of this release has the field "${pathText(first!.path)}", which this program does not know. ${newer}`)
  throw new Refused('not_a_release', `The statement of this release is not valid: ${pathText(first!.path)}: ${first!.message}`)
}

async function openFiles(archive: Uint8Array, digest: string | null): Promise<{ said: ReleaseFiles; package?: OpenPackage<AgentPackage> }> {
  const unpacked = unpackPackage(archive)
  if (!unpacked.ok) {
    const { file, message } = unpacked.problems[0]!
    return { said: { ok: false, why: 'damaged', message, ...(file === '' ? {} : { file }) } }
  }
  const found = await digestPackage(unpacked.files)
  if (!found.ok || (digest !== null && found.digest !== digest)) return { said: { ok: false, why: 'other_files' } }
  const read = readPackage(unpacked.files)
  if (!read.ok) return { said: { ok: false, why: 'invalid', problems: read.problems } }
  return { said: { ok: true, digest: found.digest, model: read.package.model }, package: read.package }
}

/** Reads the files of an archive, whoever has made it. `digest`: only when they have this one. */
export const readReleaseFiles = async (archive: Uint8Array, digest: string | null = null): Promise<ReleaseFiles> => (await openFiles(archive, digest)).said

/**
 * Checks a release: who signed it, whether every byte is the one that was signed, and whether it can run here. It never throws because of
 * what the archive holds. The signature is checked before anything else is unpacked or read.
 *
 * It throws a `TypeError` when the list of trusted keys itself is wrong. Read the settings with `TrustedKeySchema`.
 */
export async function verifyRelease(archive: Uint8Array, options: VerifyOptions): Promise<VerifyResult> {
  let opened: OpenPackage<AgentPackage> | undefined
  const result = await verifyReleaseWith(archive, options, async (same, digest) => {
    const { said, package: open } = await openFiles(same, digest)
    opened = open
    return said
  })
  if (!result.ok) return result
  const { model: _, ...verified } = result
  return { ...verified, package: opened! }
}

/**
 * The same for a program that opens the same release again and again, or reads it in a process of its own: `read` does what
 * `readReleaseFiles` does, or knows it already. It is asked only when a trusted key has signed the archive, with the digest that was signed.
 */
export async function verifyReleaseWith(
  archive: Uint8Array, { keys, now = new Date(), test_report = 'required' }: VerifyOptions, read: (archive: Uint8Array, digest: string) => Promise<ReleaseFiles>,
): Promise<VerifiedRelease | Extract<VerifyResult, { ok: false }>> {
  const trusted = await Promise.all(
    keys.map(async (one, index) => {
      const trust = TrustedKeySchema.safeParse(one)
      const key = trust.success ? await readPublicKey(trust.data.public_key) : null
      if (!trust.success || !key) throw new TypeError(`The trusted key ${index + 1}${typeof one?.name === 'string' ? ` ("${one.name}")` : ''} cannot be used: ${trust.success ? 'its public key is no Ed25519 key.' : trust.error.issues.map(({ path, message }) => `${path.join('.')}: ${message}`).join(' ')}`)
      return { key, trust: trust.data }
    }),
  )
  if (Number.isNaN(now.getTime())) throw new TypeError('"now" is no time.')

  const entries = entriesOf(archive, { beside: BESIDE })
  let statement: Statement | undefined
  try {
    const first = entries.next()
    if (first.done || first.value.path !== STATEMENT_PATH) throw new Refused('not_a_release', `Nobody has signed this package: "${STATEMENT_PATH}" is missing in it.`)
    const envelope = readEnvelope(first.value.bytes)
    if (!envelope) throw new Refused('not_a_release', 'The statement of this release cannot be read.', { file: STATEMENT_PATH })
    const signed_by = await signersOf(envelope, trusted, now)
    const signed = (statement = readStatement(envelope))

    // the report stands before the files, because an archive has one order
    const second = entries.next()
    const report = !second.done && second.value.path === REPORT_PATH ? second.value.bytes : undefined
    const files = await read(archive, signed.digest)
    if (!files.ok && files.why === 'damaged') throw new ArchiveError(files.message, files.file)
    if (!files.ok && files.why === 'other_files') throw new Refused('digest_differs', 'The files of this release are not the ones that were signed.')
    if (report && (await sha256(report)) !== signed.test_report?.digest) throw new Refused('digest_differs', 'The test report of this release is not the one that was signed.', { file: REPORT_PATH })
    if (!report && (signed.test_report || test_report === 'required')) throw new Refused('test_report_missing', signed.test_report ? 'The test report that belongs to this release is missing in the file.' : 'This release has no test report. Without one it can be installed only in an area that is marked as test.')

    if (!files.ok) throw new Refused('package_invalid', `This release is signed, but its files are not valid: ${files.problems[0]!.file}: ${files.problems[0]!.message}`, { problems: files.problems })
    const { name, version, format } = files.model.manifest
    if (name !== signed.name || version !== signed.version || format !== signed.format) throw new Refused('package_invalid', `The statement says "${signed.name}" ${signed.version}, but the package in it is "${name}" ${version}.`)
    return { ok: true, statement: signed, model: files.model, ...(report ? { report } : {}), signed_by }
  } catch (error) {
    const said = statement ? { statement } : {}
    if (error instanceof Refused) return { ok: false, reason: error.reason, message: error.message, ...error.more, ...said }
    if (error instanceof ArchiveError) return { ok: false, reason: 'not_a_release', message: error.message, ...(error.file === '' ? {} : { file: error.file }), ...said }
    throw error
  }
}
