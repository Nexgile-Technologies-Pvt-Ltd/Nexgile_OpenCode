/**
 * The App JWT (PLT-05 step 5; GitHub Docs, "Generating a JSON Web Token (JWT) for a GitHub App"): RS256, signed with
 * the App's private key, `iat` 60 seconds in the past against clock drift, `exp` 9 minutes ahead (GitHub allows at
 * most 10), `iss` the App's client id ("Use of the client ID is recommended"). One JWT is reused until it has less
 * than a minute left.
 */
import { createPrivateKey, type KeyObject } from 'node:crypto'
import { SignJWT } from 'jose'

export const APP_JWT_BACKDATE_SECONDS = 60
export const APP_JWT_LIFETIME_SECONDS = 9 * 60
/** A cached JWT is replaced once it has less than this left. */
const RENEW_BEFORE_SECONDS = 60

export interface AppJwtClaims {
  iat: number
  exp: number
  iss: string
}

/** The claims of a JWT made at `nowSeconds`. */
export function appJwtClaims(clientId: string, nowSeconds: number): AppJwtClaims {
  return { iat: nowSeconds - APP_JWT_BACKDATE_SECONDS, exp: nowSeconds + APP_JWT_LIFETIME_SECONDS, iss: clientId }
}

export class AppJwtSigner {
  private readonly key: KeyObject
  private cached: { jwt: string; iat: number; exp: number } | null = null

  constructor(
    privateKeyPem: string,
    private readonly clientId: string,
    private readonly now: () => number = Date.now,
  ) {
    this.key = createPrivateKey(privateKeyPem)
  }

  async jwt(): Promise<string> {
    const nowSeconds = Math.floor(this.now() / 1000)
    // Reused while it has more than a minute left, and only while its `iat` is still in the past (a clock that went
    // back would otherwise hand GitHub an `iat` in the future, which it refuses).
    if (this.cached && this.cached.exp - nowSeconds > RENEW_BEFORE_SECONDS && this.cached.iat <= nowSeconds) return this.cached.jwt
    const claims = appJwtClaims(this.clientId, nowSeconds)
    const jwt = await new SignJWT({})
      .setProtectedHeader({ alg: 'RS256', typ: 'JWT' })
      .setIssuedAt(claims.iat)
      .setExpirationTime(claims.exp)
      .setIssuer(claims.iss)
      .sign(this.key)
    this.cached = { jwt, iat: claims.iat, exp: claims.exp }
    return jwt
  }
}
