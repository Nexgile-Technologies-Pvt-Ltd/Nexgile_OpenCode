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

/** GitHub's clock and ours may differ by so much: the 60 seconds in the past cover it. */
const CLOCKS_DIFFER_SECONDS = 30

export class AppJwtSigner {
  private readonly key: KeyObject
  private cached: { jwt: string; iat: number; exp: number } | null = null
  /** By how much GitHub's clock is ahead of ours, once it refused a JWT because of that. */
  private aheadSeconds = 0

  constructor(
    privateKeyPem: string,
    private readonly clientId: string,
    private readonly now: () => number = Date.now,
  ) {
    this.key = createPrivateKey(privateKeyPem)
  }

  /** For a request of `GitHubClient`, which asks for another one when GitHub refuses this one and says another time than ours. */
  async auth(): Promise<{ kind: 'jwt'; jwt: string; again: (hostTime: number) => Promise<string | null> }> {
    return { kind: 'jwt', jwt: await this.jwt(), again: (hostTime) => this.byClockOf(hostTime) }
  }

  /**
   * A JWT by GitHub's clock; null when that is the one it was made by already. With a clock of this machine that is wrong by minutes GitHub refused every
   * JWT, which read as an App that lost its access: a pull request of that minute never got its review (LST-4).
   */
  private async byClockOf(hostTime: number): Promise<string | null> {
    const ahead = Math.round((hostTime - this.now()) / 1000)
    if (!Number.isFinite(ahead) || Math.abs(ahead - this.aheadSeconds) <= CLOCKS_DIFFER_SECONDS) return null
    this.aheadSeconds = Math.abs(ahead) <= CLOCKS_DIFFER_SECONDS ? 0 : ahead
    return this.jwt()
  }

  async jwt(): Promise<string> {
    const nowSeconds = Math.floor(this.now() / 1000) + this.aheadSeconds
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
