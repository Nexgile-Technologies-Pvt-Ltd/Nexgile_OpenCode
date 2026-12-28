/** JSON Web Tokens that the Runtime signs with a key of the connection (RFC 7519, RFC 7518). A token is made for one request, and its number is never used again. */
import { randomUUID, type X509Certificate } from 'node:crypto'
import { CallFailure } from '../../failure.ts'
import { certificateHead, checkFits, type PrivateKey, signedJwt, UnusableKey } from '../../../secrets/keys.ts'
import { type SignedTokenSettings, USUAL_TOKEN_SECONDS } from './settings.ts'

/** A token begins a little in the past, so that a system whose clock is behind takes it too. */
const BEFORE_S = 30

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
  const head = { ...(key_id !== undefined && { kid: key_id }), ...(as !== undefined && certificateHead(as, chain)) }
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
  return signedJwt(algorithm, head, body, key)
}
