/** Whether a release may be installed, and if not, why. */
import { startOf } from '../cut/index.ts'
import { readPackage, type FileProblem, type OpenPackage } from '../files/index.ts'
import { PACKAGE_FORMAT, pathText, readPart, type AgentPackage } from '../schema/index.ts'
import { BESIDE, RELEASE_LIMITS, REPORT_PATH, STATEMENT_PATH, unpackPackage } from './archive.ts'
import { sha256, textOf } from './bytes.ts'
import { digestPackage } from './digest.ts'
import { readEnvelope, type Envelope } from './envelope.ts'
import { Refused, signersOf, trustedKeys } from './signers.ts'
import type { TrustedKey } from './keys.ts'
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

const newer = 'Use a newer version of this program.'

/**
 * Files that were signed and that this program cannot read. Whoever signs a release checks it before, so a field that is not known here came later than this
 * program. Of anything else nobody can say it for sure.
 */
function refuseFiles(problems: FileProblem[]): never {
  const unknown = problems.find(({ code }) => code === 'unknown_field')
  if (unknown) throw new Refused('format_too_new', `${unknown.file} in this release has the field "${pathText(unknown.path)}", which this program does not know. ${newer}`, { problems })
  const [{ file, message }] = problems as [FileProblem]
  throw new Refused('package_invalid', `This release is signed, but its files are not valid for this program: ${file}: ${message} If it was made for a newer version of this program, use that one.`, { problems })
}

/** The statement of a trusted signer. */
function readStatement({ type, body }: Envelope): Statement {
  if (type !== STATEMENT_TYPE) throw new Refused('not_a_release', `This is a signed file of the kind "${startOf(type, 100)}", and no release of an agent package.`)
  let value: unknown
  try {
    value = JSON.parse(textOf(body) ?? '')
  } catch {
    throw new Refused('not_a_release', 'The statement of this release cannot be read.')
  }
  const versionOf = (format: unknown) => (typeof format === 'string' ? Number(/^nexgile\.agents\/v(\d{1,9})$/.exec(format)?.[1]) : Number.NaN)
  const format = (value as { format?: unknown } | null)?.format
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
  const trusted = await trustedKeys(keys)
  if (Number.isNaN(now.getTime())) throw new TypeError('"now" is no time.')

  const entries = entriesOf(archive, { beside: BESIDE })
  let statement: Statement | undefined
  try {
    const first = entries.next()
    if (first.done || first.value.path !== STATEMENT_PATH) throw new Refused('not_a_release', `Nobody has signed this package: "${STATEMENT_PATH}" is missing in it.`)
    const envelope = readEnvelope(first.value.bytes)
    if (!envelope) throw new Refused('not_a_release', 'The statement of this release cannot be read.', { file: STATEMENT_PATH })
    const signed_by = await signersOf(envelope, trusted, now, 'release')
    const signed = (statement = readStatement(envelope))

    // the report stands before the files, because an archive has one order
    const second = entries.next()
    const report = !second.done && second.value.path === REPORT_PATH ? second.value.bytes : undefined
    const files = await read(archive, signed.digest)
    if (!files.ok && files.why === 'damaged') throw new ArchiveError(files.message, files.file)
    if (!files.ok && files.why === 'other_files') throw new Refused('digest_differs', 'The files of this release are not the ones that were signed.')
    if (report && (await sha256(report)) !== signed.test_report?.digest) throw new Refused('digest_differs', 'The test report of this release is not the one that was signed.', { file: REPORT_PATH })
    if (!report && (signed.test_report || test_report === 'required')) throw new Refused('test_report_missing', signed.test_report ? 'The test report that belongs to this release is missing in the file.' : 'This release has no test report. Without one it can be installed only in an area that is marked as test.')

    if (!files.ok) refuseFiles(files.problems)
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
