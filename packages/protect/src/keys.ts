/**
 * The keys with which a step locks, opens, signs and checks (STP-1). An administrator gives them as secrets of the area (TOL-1), as text: random bytes in
 * hex or base64, a key or a certificate as openssl writes it (PEM), or one of OpenPGP. Which of them it is, the text says itself.
 */
import { createHash, createHmac, createPrivateKey, createPublicKey, type KeyObject, X509Certificate } from 'node:crypto'
import { fromText, utf8 } from './encode.ts'
import { readPgpKey } from './openpgp/keys.ts'
import type { PgpKey } from './openpgp/names.ts'
import { ProtectProblem } from './problem.ts'

export type ProtectKey =
  /** For AES and for HMAC. `bytes`: read as hex or as base64, null when it is neither. `text`: as it stands, which is what most partners mean with a secret for HMAC. */
  | { kind: 'secret'; id: string; bytes: Uint8Array | null; text: Uint8Array }
  | { kind: 'rsa' | 'ed25519'; id: string; publicKey: KeyObject; privateKey: KeyObject | null; /** Of a certificate. */ from: Date | null; until: Date | null; bits: number }
  | { kind: 'openpgp'; id: string; key: PgpKey }

export const LEAST_RSA_BITS = 2048
const notRight = (message: string): ProtectProblem => new ProtectProblem('key_not_right', message)
const PEM = /-----BEGIN ([A-Z0-9 ]{1,60})-----[\s\S]*?-----END \1-----/g

/** Reads what an administrator gave. Throws `ProtectProblem` with a sentence for that person, and never with a part of the key in it. */
export async function readProtectKey(given: string): Promise<ProtectKey> {
  const text = given.trim()
  if (text.includes('-----BEGIN PGP ')) {
    const key = await readPgpKey(text)
    return { kind: 'openpgp', id: key.fingerprint.slice(-16), key }
  }
  if (text.includes('-----BEGIN ')) return keyOfPem(text)
  const [, form, rest] = /^(hex|base64|text):([\s\S]*)$/.exec(text) ?? []
  const bytes = form === 'text' ? utf8(rest!) : form === 'hex' ? fromText(rest!, 'hex') : form === 'base64' ? anyBase64(rest!) : ((/^[0-9a-fA-F]{64}$/.test(text) ? fromText(text, 'hex') : null) ?? anyBase64(text))
  if (form !== undefined && bytes === null) throw notRight(`This key is not written in ${form}, as its beginning says.`)
  const asItIs = form === undefined ? utf8(text) : bytes!
  // nobody finds the key out by its number, and the same key always has the same one
  const id = createHmac('sha256', bytes ?? asItIs).update('nexgile key id').digest('hex').slice(0, 16)
  return { kind: 'secret', id, bytes, text: asItIs }
}

const anyBase64 = (text: string): Uint8Array | null => fromText(text, 'base64') ?? fromText(text, 'base64url')

function keyOfPem(text: string): ProtectKey {
  const blocks = [...text.matchAll(PEM)].map(([block, kind]) => ({ block, kind: kind! }))
  if (blocks.length === 0) throw notRight('This key was cut: its last line, which begins with "-----END", is not there.')
  if (blocks.some(({ block, kind }) => kind === 'ENCRYPTED PRIVATE KEY' || /^Proc-Type: 4,ENCRYPTED/m.test(block))) throw notRight('This private key is locked with a password, so the Runtime cannot use it. Write it without one (openssl pkey -in key.pem -out open.pem): the Runtime keeps it encrypted.')
  const certificate = blocks.find(({ kind }) => kind === 'CERTIFICATE')
  const secret = blocks.find(({ kind }) => kind.endsWith('PRIVATE KEY'))
  const open = blocks.find(({ kind }) => kind === 'PUBLIC KEY' || kind === 'RSA PUBLIC KEY')
  let [publicKey, privateKey]: [KeyObject | null, KeyObject | null] = [null, null]
  let [from, until]: [Date | null, Date | null] = [null, null]
  try {
    if (secret) privateKey = createPrivateKey(secret.block)
    if (certificate) {
      const read = new X509Certificate(certificate.block)
      ;[from, until] = [new Date(read.validFrom), new Date(read.validTo)]
      publicKey = read.publicKey
    } else if (privateKey) publicKey = createPublicKey(privateKey)
    else if (open) publicKey = createPublicKey(open.block)
  } catch {
    throw notRight('This key cannot be read. Give it as openssl writes it, with its first and its last line.')
  }
  if (!publicKey) throw notRight('There is no key in this text that is offered here. Give an RSA or an Ed25519 key, or a certificate with one.')
  if (certificate && privateKey && !same(createPublicKey(privateKey), publicKey)) throw notRight('The certificate and the private key do not belong together.')
  const kind = publicKey.asymmetricKeyType
  if (kind !== 'rsa' && kind !== 'ed25519') throw notRight(`This is a key for ${kind === 'ec' ? 'ECDSA' : String(kind).toUpperCase()}, which is not offered here. Take an RSA key with ${LEAST_RSA_BITS} bits or more, or one for Ed25519.`)
  const bits = kind === 'rsa' ? (publicKey.asymmetricKeyDetails?.modulusLength ?? 0) : 256
  if (kind === 'rsa' && bits < LEAST_RSA_BITS) throw notRight(`This RSA key has ${bits} bits, and somebody can break it. It needs ${LEAST_RSA_BITS} or more.`)
  return { kind, id: createHash('sha256').update(derOf(publicKey)).digest('hex').slice(0, 16), publicKey, privateKey, from, until, bits }
}
const derOf = (key: KeyObject): Buffer => key.export({ format: 'der', type: 'spki' })
const same = (one: KeyObject, other: KeyObject): boolean => derOf(one).equals(derOf(other))
