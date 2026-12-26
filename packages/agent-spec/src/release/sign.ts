/** From a package to a release. */
import { readPackage, type FileProblem, type PackageFiles, type PackageMemory } from '../files/index.ts'
import { readPart } from '../schema/index.ts'
import { packPackage, RELEASE_LIMITS } from './archive.ts'
import { bytesOf, sha256 } from './bytes.ts'
import { digestPackage } from './digest.ts'
import { readEnvelope, signedBytes, writeEnvelope } from './envelope.ts'
import { isSignedBy, readPublicKey, type Signer } from './keys.ts'
import { STATEMENT_TYPE, StatementSchema, type Statement } from './statement.ts'

export interface ReleaseInput {
  files: PackageFiles
  /** The bytes of the test report (EVL-3). Without one, the release can run only where tests are not asked for. */
  report?: Uint8Array
  /** Who releases it: `person:mia@acme.test`. */
  released_by: string
  /** Now, when it is left out. */
  time?: Date
  /** Of whoever has read the files before: they are not read once more. */
  memory?: PackageMemory
}

const problem = (message: string, path: string[] = []): FileProblem => ({ file: '', path, code: 'wrong_value', message })

export type PrepareResult =
  | { ok: true; statement: Statement; /** The statement without a signature, for `withSignature`. */ envelope: Uint8Array; /** What has to be signed with Ed25519. */ to_sign: Uint8Array }
  | { ok: false; problems: FileProblem[] }

/**
 * Makes the statement of a release and the bytes that have to be signed, for a signature that is made later or somewhere else. The files
 * must have the right form. Whether they fit together, are tested and approved is for the caller to ask first (PKG-4, EVL-3, STU-8).
 */
export async function prepareRelease({ files, report, released_by, time = new Date(), memory }: ReleaseInput): Promise<PrepareResult> {
  const read = readPackage(files, memory)
  if (!read.ok) return { ok: false, problems: read.problems }
  const digest = await digestPackage(files)
  if (!digest.ok) return digest
  const { name, version, format } = read.package.model.manifest
  const statement = readPart(StatementSchema, { name, version, digest: digest.digest, format, time: time.toISOString(), test_report: report ? { digest: await sha256(report) } : null, released_by })
  if (!statement.ok) return { ok: false, problems: statement.problems.map(({ message, path }) => problem(message, path as string[])) }
  const body = bytesOf(JSON.stringify(statement.value))
  return { ok: true, statement: statement.value, envelope: writeEnvelope({ type: STATEMENT_TYPE, body, signatures: [] }), to_sign: signedBytes(STATEMENT_TYPE, body) }
}

/** The bytes that have to be signed for an envelope of `prepareRelease` that was stored, or null when this is none. */
export function bytesToSign(envelope: Uint8Array): Uint8Array | null {
  const read = readEnvelope(envelope)
  return read && signedBytes(read.type, read.body)
}

export type SignatureResult = { ok: true; envelope: Uint8Array } | { ok: false; message: string }

/** Puts a signature into the envelope of `prepareRelease`, or a further one into that of a release. A signature that does not fit is refused. */
export async function withSignature(envelope: Uint8Array, { public_key, signature }: { public_key: string; signature: Uint8Array }): Promise<SignatureResult> {
  const read = readEnvelope(envelope)
  if (!read) return { ok: false, message: 'This is no statement of a release.' }
  const key = await readPublicKey(public_key)
  if (!key) return { ok: false, message: 'This is no public Ed25519 key. Its file begins with "-----BEGIN PUBLIC KEY-----".' }
  if (!(await isSignedBy(key, signature, signedBytes(read.type, read.body)))) return { ok: false, message: 'This signature does not fit to this release and this key. Sign exactly the bytes in "to_sign", without a hash of your own.' }
  const signatures = [...read.signatures.filter(({ keyid }) => keyid !== key.id), { keyid: key.id, signature }]
  if (signatures.length > RELEASE_LIMITS.signatures) return { ok: false, message: `A release has at most ${RELEASE_LIMITS.signatures} signatures.` }
  return { ok: true, envelope: writeEnvelope({ ...read, signatures }) }
}

export type SignResult = { ok: true; archive: Uint8Array; statement: Statement } | { ok: false; problems: FileProblem[] }

/** Signs a package and packs it into the one file that is installed. When a key service cannot be reached, its error comes through. */
export async function signRelease({ signers, ...input }: ReleaseInput & { signers: readonly Signer[] }): Promise<SignResult> {
  if (signers.length === 0) return { ok: false, problems: [problem('Nobody signs this release. Give at least one key.')] }
  const prepared = await prepareRelease(input)
  if (!prepared.ok) return prepared
  let { envelope } = prepared
  for (const signer of signers) {
    const signed = await withSignature(envelope, { public_key: signer.public_key, signature: await signer.sign(prepared.to_sign) })
    if (!signed.ok) return { ok: false, problems: [problem(signed.message)] }
    envelope = signed.envelope
  }
  const packed = packPackage(input.files, { statement: envelope, ...(input.report ? { report: input.report } : {}) })
  return packed.ok ? { ok: true, archive: packed.archive, statement: prepared.statement } : packed
}
