/**
 * The signed list every update is checked against (DSK-15).
 *
 * Each release folder (`releases/<version>/`) holds `SHA256SUMS` (the SHA-256 of every installer, in `sha256sum`
 * format) and, since DSK-15, `SHA256SUMS.sig`: an Ed25519 signature, base64, of
 *
 *     nexgile-update-v1\n<version>\n<the exact bytes of SHA256SUMS>
 *
 * made at publish (`scripts/release/publish.ts`, key `NEXGILE_UPDATE_SIGNING_KEY`) and checked by the app before an
 * update may be installed (`apps/electron/src/main/update-verify.ts`, public keys in
 * `apps/electron/resources/update-keys/`). The version is part of the signed message, so the list and signature of one
 * release copied into another release's folder (to make the app install an older package under the same file name)
 * fail the check.
 *
 * Node only (node:crypto): the main process and the release scripts import it, never the renderer.
 */
import { createHash, createPrivateKey, createPublicKey, sign, verify, type KeyObject } from 'node:crypto'

/** First line of the signed message; a new format would use another. */
export const UPDATE_SIGNATURE_DOMAIN = 'nexgile-update-v1'
export const UPDATE_SUMS_FILE = 'SHA256SUMS'
export const UPDATE_SIGNATURE_FILE = 'SHA256SUMS.sig'
/** Larger answers are refused: a release lists a few dozen files (about 100 bytes each). */
export const UPDATE_SUMS_MAX_BYTES = 64 * 1024
/** An Ed25519 signature is 64 bytes, 88 characters of base64. */
export const UPDATE_SIGNATURE_MAX_BYTES = 1024

/** A version as the feed and the release folder name it: without a leading `v`. */
export function normalizeUpdateVersion(version: string): string {
  return version.trim().replace(/^v/, '')
}

/** The bytes the signature covers: the domain line, the version line, then the list as published. */
export function updateSignedMessage(version: string, sums: Uint8Array | string): Buffer {
  const list = typeof sums === 'string' ? Buffer.from(sums, 'utf-8') : Buffer.from(sums)
  return Buffer.concat([Buffer.from(`${UPDATE_SIGNATURE_DOMAIN}\n${normalizeUpdateVersion(version)}\n`, 'utf-8'), list])
}

/** A key's id: the first 16 hex characters of the SHA-256 of its public key's DER (SubjectPublicKeyInfo) bytes. */
export function updateKeyId(key: KeyObject | string): string {
  const publicKey = typeof key === 'string' ? createPublicKey(key) : key.type === 'private' ? createPublicKey(key) : key
  const der = publicKey.export({ type: 'spki', format: 'der' })
  return createHash('sha256').update(der).digest('hex').slice(0, 16)
}

export interface UpdateKey {
  id: string
  key: KeyObject
}

/** An Ed25519 public key from its PEM text. Throws for anything else (a private key, another algorithm). */
export function updatePublicKey(pem: string): UpdateKey {
  if (/PRIVATE KEY/.test(pem)) throw new Error('This is a private key; the app holds public keys only')
  const key = createPublicKey(pem)
  if (key.asymmetricKeyType !== 'ed25519') {
    throw new Error(`Update keys are Ed25519 keys (this one is ${key.asymmetricKeyType ?? 'unknown'})`)
  }
  return { id: updateKeyId(key), key }
}

/**
 * The private key of `NEXGILE_UPDATE_SIGNING_KEY` (PEM, as `openssl genpkey -algorithm ed25519` writes it). The error
 * never quotes the value.
 */
export function updateSigningKey(pem: string): KeyObject {
  let key: KeyObject
  try {
    key = createPrivateKey(pem.replace(/\\n/g, '\n'))
  } catch {
    throw new Error('NEXGILE_UPDATE_SIGNING_KEY is not a PEM private key (docs/release.md "How updates are checked")')
  }
  if (key.asymmetricKeyType !== 'ed25519') {
    throw new Error(`NEXGILE_UPDATE_SIGNING_KEY must be an Ed25519 key (it is ${key.asymmetricKeyType ?? 'unknown'})`)
  }
  return key
}

/** The content of `SHA256SUMS.sig` for a release: the signature in base64 and a newline. */
export function signUpdateSums(privateKey: KeyObject, version: string, sums: Uint8Array | string): string {
  return `${sign(null, updateSignedMessage(version, sums), privateKey).toString('base64')}\n`
}

/** The 64 signature bytes of a `SHA256SUMS.sig` text, or null when it is not one base64 signature. */
export function parseUpdateSignature(text: string): Buffer | null {
  const trimmed = text.trim()
  if (!/^[A-Za-z0-9+/]{86}==$/.test(trimmed)) return null
  const bytes = Buffer.from(trimmed, 'base64')
  return bytes.length === 64 ? bytes : null
}

/**
 * The id of the first key whose signature over `version` and `sums` this is, or null. A signature that is not
 * well-formed, or made over another version or another list, matches no key.
 */
export function verifyUpdateSums(keys: readonly UpdateKey[], version: string, sums: Uint8Array | string, signatureText: string): string | null {
  const signature = parseUpdateSignature(signatureText)
  if (!signature) return null
  const message = updateSignedMessage(version, sums)
  for (const { id, key } of keys) {
    try {
      if (verify(null, message, key, signature)) return id
    } catch {
      // a key the runtime cannot use matches nothing
    }
  }
  return null
}

/**
 * The file names and SHA-256 hashes (lower case) of a `sha256sum`-format list: `<64 hex>  <name>` or `<64 hex> *<name>`
 * per line. Lines that are not that are ignored; a name listed twice keeps its first hash.
 */
export function parseSha256Sums(text: string): Map<string, string> {
  const sums = new Map<string, string>()
  for (const line of text.split(/\r?\n/)) {
    const match = /^([0-9a-fA-F]{64}) [ *](.+)$/.exec(line)
    if (!match) continue
    const name = match[2]!
    if (!sums.has(name)) sums.set(name, match[1]!.toLowerCase())
  }
  return sums
}
