/** The keys with which a service signs its tokens (JSON Web Key Set), as it publishes them. They are kept for a day. */
import { createLocalJWKSet, decodeProtectedHeader, errors, jwtVerify, type JWK, type JWTPayload } from 'jose'
import { beginningOf } from '../http/beginning.ts'
import type { Fetch } from './http.ts'

/** "All implementations should refresh their keys at least once a day" */
const KEPT_MS = 24 * 3_600_000
/** A key that is not in the list is looked for again, and not more often: anybody can send a token that names one. */
const AGAIN_MS = 5 * 60_000
const SPARE_S = 5 * 60
const READ_WITHIN_MS = 5_000
const MOST_BYTES = 1_000_000

export type SigningKey = JWK & { endorsements?: unknown }

export interface KeysDeps {
  fetch: Fetch
  now: () => Date
}

/** Nobody can read the keys now, so nobody can say whether a token is right. */
export class KeysNotRead extends Error {
  /** One word for a log. */
  constructor(readonly word: string) {
    super(`The keys of the service cannot be read now: ${word}.`)
  }
}

export class SigningKeys {
  private kept: { keys: SigningKey[]; issuer: string; at: number } | null = null
  private reading: Promise<{ keys: SigningKey[]; issuer: string }> | null = null

  constructor(
    /** Where the document of the service lies that names its keys (OpenID Connect Discovery), or both things that it would say. */
    private readonly from: string | { issuer: string; keys: string },
    private readonly deps: KeysDeps,
  ) {}

  /** `kid`: the key that is asked for. A list without it is read again. */
  async get(kid?: string): Promise<{ keys: SigningKey[]; issuer: string }> {
    const age = this.kept ? this.deps.now().getTime() - this.kept.at : Infinity
    const isEnough = kid === undefined || this.kept?.keys.some((key) => key.kid === kid)
    if (this.kept && age < (isEnough ? KEPT_MS : AGAIN_MS)) return this.kept
    this.reading ??= this.read().finally(() => (this.reading = null))
    try {
      return await this.reading
    } catch (error) {
      // keys that were good yesterday are better than none
      if (this.kept && age < 2 * KEPT_MS) return this.kept
      throw error instanceof KeysNotRead ? error : new KeysNotRead('keys_not_read')
    }
  }

  private async read(): Promise<{ keys: SigningKey[]; issuer: string }> {
    const { issuer, keys: address } = typeof this.from === 'string' ? await this.document(this.from) : this.from
    const { keys } = await this.json(address)
    if (!Array.isArray(keys) || keys.length === 0) throw new KeysNotRead('no_keys')
    this.kept = { keys: keys as SigningKey[], issuer, at: this.deps.now().getTime() }
    return this.kept
  }

  private async document(address: string): Promise<{ issuer: string; keys: string }> {
    const { issuer, jwks_uri: keys } = await this.json(address)
    if (typeof issuer !== 'string' || typeof keys !== 'string') throw new KeysNotRead('no_keys')
    return { issuer, keys }
  }

  private async json(address: string): Promise<Record<string, unknown>> {
    const answer = await this.deps.fetch(address, { headers: { accept: 'application/json' }, redirect: 'error', signal: AbortSignal.timeout(READ_WITHIN_MS) })
    const { bytes, isWhole } = await beginningOf(answer, MOST_BYTES)
    if (!answer.ok || !isWhole) throw new KeysNotRead(`keys_${answer.status}`)
    const value = JSON.parse(new TextDecoder().decode(bytes)) as unknown
    return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {}
  }
}

/** What stands behind `Authorization: Bearer`. */
export const bearerIn = (authorization: string | null): string | null => /^Bearer +([\w-]+\.[\w-]+\.[\w-]+)$/i.exec(authorization ?? '')?.[1] ?? null

/** What a token says, when one of these keys signed it for us and it holds now. `old`: it held once. Null: it does not hold. Rejects with `KeysNotRead`. */
export async function readToken(token: string, keys: SigningKeys, now: Date, audience: string | string[], issuer: (own: string) => string | string[] = (own) => own): Promise<{ said: JWTPayload; key: SigningKey } | 'old' | null> {
  try {
    const { kid } = decodeProtectedHeader(token)
    // without its name, nobody knows what the key is good for
    if (kid === undefined) return null
    const { keys: all, issuer: own } = await keys.get(kid)
    const { payload } = await jwtVerify(token, createLocalJWKSet({ keys: all }), { issuer: issuer(own), audience, algorithms: ['RS256'], clockTolerance: SPARE_S, currentDate: now, requiredClaims: ['exp'] })
    return { said: payload, key: all.find((key) => key.kid === kid)! }
  } catch (error) {
    if (error instanceof errors.JWTExpired) return 'old'
    if (error instanceof errors.JOSEError || error instanceof TypeError || error instanceof SyntaxError) return null
    throw error
  }
}
