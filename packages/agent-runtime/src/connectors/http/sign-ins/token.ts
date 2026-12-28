/** JSON Web Tokens that the Runtime signs with a key of the connection (RFC 7519, RFC 7518). A token is made for one request, and its number is never used again. */
import { constants, type KeyObject, randomUUID, sign, type X509Certificate } from 'node:crypto'
import { CallFailure } from '../../failure.ts'
import { certificateHead, checkFits, type PrivateKey, UnusableKey } from './keys.ts'
import { type SignedTokenSettings, USUAL_TOKEN_SECONDS } from './settings.ts'

/** A token begins a little in the past, so that a system whose clock is behind takes it too. */
const BEFORE_S = 30

const encoded = (value: object): string => Buffer.from(JSON.stringify(value)).toString('base64url')

export interface Claims {
  issuer?: string | undefined
  subject?: string | undefined
  audience?: string | undefined
}

/** `usual`: what stands in it where the settings say nothing. */
export function signedToken(settings: SignedTokenSettings, { key, id, owner, chain }: PrivateKey & { chain: readonly X509Certificate[] }, { usual = {}, now, system }: { usual?: Claims; now: Date; system: string }): string {
  const { algorithm, key_id = id, issuer = owner ?? usual.issuer, subject = usual.subject, audience = usual.audience, seconds = USUAL_TOKEN_SECONDS, claims, certificate_as: as } = settings
  try {
    checkFits(key, algorithm)
  } catch (error) {
    if (error instanceof UnusableKey) throw new CallFailure('not_sent', 'bad_secret', `The key in the secret of the connection to ${system} ${error.message}.`)
    throw error
  }
  const begin = Math.floor(now.getTime() / 1000) - BEFORE_S
  const head = { alg: algorithm, typ: 'JWT', ...(key_id !== undefined && { kid: key_id }), ...(as !== undefined && certificateHead(as, chain)) }
  const body = {
    ...claims,
    ...(issuer !== undefined && { iss: issuer }),
    ...(subject !== undefined && { sub: subject }),
    ...(audience !== undefined && { aud: audience }),
    jti: randomUUID(),
    iat: begin,
    nbf: begin,
    exp: begin + seconds,
  }
  const text = `${encoded(head)}.${encoded(body)}`
  return `${text}.${signatureOf(algorithm, text, key).toString('base64url')}`
}

export function signatureOf(algorithm: SignedTokenSettings['algorithm'], text: string, key: KeyObject): Buffer {
  const data = Buffer.from(text)
  switch (algorithm) {
    case 'RS256': return sign('sha256', data, key)
    case 'PS256': return sign('sha256', data, { key, padding: constants.RSA_PKCS1_PSS_PADDING, saltLength: 32 })
    // the two numbers one after the other, and not the form of a certificate
    case 'ES256': return sign('sha256', data, { key, dsaEncoding: 'ieee-p1363' })
  }
}
