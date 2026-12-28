/** Private keys and certificates, in each form in which a company gets one: PEM, a JSON Web Key, or the key file of a cloud. Nothing here says in a message what stands in one. */
import { constants, createHash, createPrivateKey, type KeyObject, sign, X509Certificate } from 'node:crypto'

/** The algorithms with which the Runtime signs (RFC 7518). */
export type SigningAlgorithm = 'RS256' | 'PS256' | 'ES256'
/** How a token names the certificate of its key (RFC 7515). */
export type CertificateName = 'x5t' | 'x5t#S256' | 'x5c'

/** Why a key or a certificate cannot be used, for whoever has to give another one. */
export class UnusableKey extends Error {
  override readonly name = 'UnusableKey'
}

export interface PrivateKey {
  key: KeyObject
  /** What the file of the key says about itself. */
  id?: string
  owner?: string
}

const A_KEY = /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]+?-----END [A-Z ]*PRIVATE KEY-----/
const A_CERTIFICATE = /-----BEGIN CERTIFICATE-----[A-Za-z0-9+/=\s]+-----END CERTIFICATE-----/g

export const holdsKey = (text: string): boolean => A_KEY.test(text)

/** A key as PEM, also with a certificate beside it, as a JSON Web Key (RFC 7517), or as the file that Google Cloud gives for an account of a program. */
export function privateKeyIn(text: string, password?: string): PrivateKey {
  const given = jsonOf(text)
  if (given === undefined) return { key: fromPem(text, password) }
  const word = (name: string) => (typeof given[name] === 'string' && given[name] !== '' ? given[name] : undefined)
  const pem = word('private_key')
  if (pem !== undefined) {
    const [id, owner] = [word('private_key_id'), word('client_email')]
    return { key: fromPem(pem, password), ...(id !== undefined && { id }), ...(owner !== undefined && { owner }) }
  }
  if (word('kty') === undefined || word('d') === undefined) throw new UnusableKey('is JSON, and neither a private JSON Web Key nor the key file of an account')
  const id = word('kid')
  try {
    return { key: createPrivateKey({ key: given as never, format: 'jwk' }), ...(id !== undefined && { id }) }
  } catch {
    throw new UnusableKey('is a JSON Web Key that cannot be read')
  }
}

function fromPem(text: string, password: string | undefined): KeyObject {
  const pem = A_KEY.exec(text)?.[0]
  if (pem === undefined) throw new UnusableKey('has no private key as PEM ("-----BEGIN PRIVATE KEY-----")')
  const isLocked = pem.includes('ENCRYPTED')
  if (isLocked && password === undefined) throw new UnusableKey('is locked with a password, and none is there')
  try {
    return createPrivateKey({ key: pem, ...(isLocked && { passphrase: password }) })
  } catch {
    throw new UnusableKey(isLocked ? 'is locked with another password' : 'has a private key that cannot be read')
  }
}

function jsonOf(text: string): Record<string, unknown> | undefined {
  if (!/^\s*\{/.test(text)) return undefined
  try {
    const value: unknown = JSON.parse(text)
    return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : undefined
  } catch {
    return undefined
  }
}

/** Whether this algorithm can sign with this key. A key that is too short is refused by the service later, with less to read. */
export function checkFits({ asymmetricKeyType: type, asymmetricKeyDetails: about }: KeyObject, algorithm: SigningAlgorithm): void {
  if (algorithm === 'ES256') {
    if (type !== 'ec' || !['prime256v1', 'P-256'].includes(about?.namedCurve ?? '')) throw new UnusableKey(`is no key for ES256, which needs one of the curve P-256`)
  } else if (type !== 'rsa') throw new UnusableKey(`is no key for ${algorithm}, which needs one of RSA`)
  else if ((about?.modulusLength ?? 2048) < 2048) throw new UnusableKey(`is too short for ${algorithm}, which needs 2048 bits`)
}

export interface Certificate {
  /** The own one first, and then those that stand behind it. */
  chain: X509Certificate[]
  /** The chain and the key as PEM, for the line. */
  cert: string
  key: string
  startsAt: Date
  /** The first end in the chain: from then on nobody can follow it to its authority. */
  endsAt: Date
}

/** The certificates in a text. The text can hold a key too. */
export function certificatesIn(text: string): X509Certificate[] {
  const found = text.match(A_CERTIFICATE)
  if (!found) throw new UnusableKey('has no certificate as PEM ("-----BEGIN CERTIFICATE-----")')
  return found.map((pem) => {
    try {
      return new X509Certificate(pem)
    } catch {
      throw new UnusableKey('has a certificate that cannot be read')
    }
  })
}

/** A client certificate with its key, wherever each of them stands. `keyText`: where the key is, when it is not beside the certificate. */
export function certificateIn(text: string, { keyText = text, password }: { keyText?: string; password?: string | undefined } = {}): Certificate {
  const found = certificatesIn(text)
  const { key } = privateKeyIn(keyText, password)
  // some tools write the authority first
  const own = found.find((one) => one.checkPrivateKey(key))
  if (!own) throw new UnusableKey('has a key that belongs to no certificate in it')
  const chain = [own, ...found.filter((one) => one !== own)]
  return {
    chain,
    cert: chain.map((one) => one.toString().trim()).join('\n'),
    key: key.export({ type: 'pkcs8', format: 'pem' }) as string,
    startsAt: new Date(Math.max(...chain.map((one) => Date.parse(one.validFrom)))),
    endsAt: endOf(chain),
  }
}

export const endOf = (chain: readonly X509Certificate[]): Date => new Date(Math.min(...chain.map((one) => Date.parse(one.validTo))))

/** How a token names the certificate of its key (RFC 7515, 4.1.6 to 4.1.8). */
export function certificateHead(as: CertificateName, chain: readonly X509Certificate[]): Record<string, string | string[]> {
  if (as === 'x5c') return { x5c: chain.map((one) => one.raw.toString('base64')) }
  return { [as]: createHash(as === 'x5t' ? 'sha1' : 'sha256').update(chain[0]!.raw).digest('base64url') }
}

export function signatureOf(algorithm: SigningAlgorithm, text: string, key: KeyObject): Buffer {
  const data = Buffer.from(text)
  switch (algorithm) {
    case 'RS256': return sign('sha256', data, key)
    case 'PS256': return sign('sha256', data, { key, padding: constants.RSA_PKCS1_PSS_PADDING, saltLength: 32 })
    // the two numbers one after the other, and not the form of a certificate
    case 'ES256': return sign('sha256', data, { key, dsaEncoding: 'ieee-p1363' })
  }
}

/** Head and body of a JSON Web Token with their signature (RFC 7519). */
export function signedJwt(algorithm: SigningAlgorithm, head: object, body: object, key: KeyObject): string {
  const encoded = (value: object): string => Buffer.from(JSON.stringify(value)).toString('base64url')
  const text = `${encoded({ alg: algorithm, typ: 'JWT', ...head })}.${encoded(body)}`
  return `${text}.${signatureOf(algorithm, text, key).toString('base64url')}`
}
