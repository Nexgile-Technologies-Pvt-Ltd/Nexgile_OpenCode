/**
 * What the made-up clouds have in common (MCH-13): a call and its answer, and how a cloud decides whether it believes a token of somebody else's sign-in. This
 * part is as strict as the real ones, each step with the document that says so:
 *
 * - the issuer's own document must name that issuer, letter for letter, and its keys: https://openid.net/specs/openid-connect-discovery-1_0.html#ProviderConfigurationValidation
 * - the signature, with a key of that list and an algorithm that the cloud takes, never one that the token chooses: https://www.rfc-editor.org/rfc/rfc8725#section-3.1
 * - issuer, audience and time: https://www.rfc-editor.org/rfc/rfc7519#section-4.1
 * - the keys are kept as long as the issuer allows (`Cache-Control`) and not asked for again before that, also not for a key that is not in the list: a platform
 *   that signs with a new key too early is refused here.
 */
import { createPublicKey, verify } from 'node:crypto'

export interface CloudCall {
  method: string
  /** The host that the program meant, from the first part of the path. */
  host: string
  /** The path as it came, still encoded, without that part. */
  path: string
  /** The path that the program signed, with that part. */
  signedPath: string
  query: URLSearchParams
  headers: Record<string, string>
  body: Uint8Array
  now: number
}
export interface CloudAnswer {
  status: number
  body?: string | object | Uint8Array
  headers?: Record<string, string>
}

export const textOf = (call: CloudCall): string => new TextDecoder().decode(call.body)
export const formOf = (call: CloudCall): Record<string, string> => Object.fromEntries(new URLSearchParams(textOf(call)))
export function jsonOf(call: CloudCall): Record<string, any> {
  try {
    const value: unknown = JSON.parse(textOf(call))
    return typeof value === 'object' && value !== null ? value : {}
  } catch {
    return {}
  }
}

export type TokenFault = 'form' | 'issuer' | 'keys' | 'key' | 'algorithm' | 'signature' | 'audience' | 'expired' | 'early' | 'long'
export class TokenRefused extends Error {
  constructor(readonly fault: TokenFault, message: string, readonly claims: Record<string, any> = {}) {
    super(message)
  }
}

export interface Trusts {
  /** As it was typed there. */
  issuer: string
  audiences: readonly string[]
}

export class Issuers {
  private readonly kept = new Map<string, { until: number; keys: Array<Record<string, any>> }>()
  /** `readAt`: an address inside the machine for an issuer that the made-up cloud does not reach by its name. */
  constructor(private readonly readAt: Record<string, string> = {}) {}

  read(issuer: string, at: string): void {
    this.readAt[issuer] = at
  }
  forget(): void {
    this.kept.clear()
  }

  private async get(issuer: string, address: string): Promise<{ body: Record<string, any>; seconds: number }> {
    const base = this.readAt[issuer]
    const answer = await fetch(base && address.startsWith(issuer) ? `${base}${address.slice(issuer.length)}` : address, { redirect: 'error', signal: AbortSignal.timeout(5_000) })
    if (answer.status !== 200) throw new TokenRefused('keys', `${address} answered ${answer.status}`)
    return { body: (await answer.json()) as Record<string, any>, seconds: Number(/max-age=(\d+)/.exec(answer.headers.get('cache-control') ?? '')?.[1] ?? 0) }
  }

  private async keysOf(issuer: string, now: number): Promise<Array<Record<string, any>>> {
    const kept = this.kept.get(issuer)
    if (kept && kept.until > now) return kept.keys
    try {
      const { body } = await this.get(issuer, `${issuer}/.well-known/openid-configuration`)
      if (body.issuer !== issuer) throw new TokenRefused('keys', `the document of ${issuer} names ${String(body.issuer)}`)
      for (const [name, value] of [['response_types_supported', 'id_token'], ['subject_types_supported', 'public'], ['id_token_signing_alg_values_supported', 'RS256']] as const) {
        if (!Array.isArray(body[name]) || !body[name].includes(value)) throw new TokenRefused('keys', `${name} does not have ${value}`)
      }
      const list = await this.get(issuer, String(body.jwks_uri))
      const keys = (list.body.keys ?? []) as Array<Record<string, any>>
      // "The JWKS must not contain private key parts" and at most 100 RSA keys: https://docs.aws.amazon.com/IAM/latest/UserGuide/id_roles_providers_create_oidc.html
      if (keys.length === 0 || keys.length > 100 || keys.some((key) => ['d', 'p', 'q', 'k'].some((part) => part in key))) throw new TokenRefused('keys', 'the list of keys cannot be used')
      this.kept.set(issuer, { until: now + list.seconds * 1000, keys })
      return keys
    } catch (error) {
      if (error instanceof TokenRefused) throw error
      throw new TokenRefused('keys', `could not read the keys of ${issuer}`)
    }
  }

  /** The claims of a token that this trust believes. `leeway`: how many seconds a clock may be wrong. */
  async believe(token: unknown, trusts: (issuer: string) => Trusts | null, now: number, { leeway = 0, longest = 24 * 3600 }: { leeway?: number; longest?: number } = {}): Promise<Record<string, any>> {
    const parts = typeof token === 'string' ? token.split('.') : []
    let header: Record<string, any>
    let claims: Record<string, any>
    try {
      if (parts.length !== 3) throw new Error('parts')
      header = JSON.parse(Buffer.from(parts[0]!, 'base64url').toString())
      claims = JSON.parse(Buffer.from(parts[1]!, 'base64url').toString())
      if (typeof header !== 'object' || typeof claims !== 'object' || header === null || claims === null) throw new Error('object')
    } catch {
      throw new TokenRefused('form', 'not a signed token')
    }
    const trust = typeof claims.iss === 'string' ? trusts(claims.iss) : null
    if (!trust || trust.issuer !== claims.iss) throw new TokenRefused('issuer', `nobody trusts ${String(claims.iss)}`, claims)
    if (header.alg !== 'RS256') throw new TokenRefused('algorithm', `algorithm ${String(header.alg)}`, claims)
    if (header.crit !== undefined) throw new TokenRefused('form', 'crit', claims)
    const key = (await this.keysOf(trust.issuer, now)).find((one) => one.kid === header.kid)
    if (!key || key.kty !== 'RSA' || (key.use !== undefined && key.use !== 'sig')) throw new TokenRefused('key', `no key ${String(header.kid)}`, claims)
    const isSigned = verify('RSA-SHA256', Buffer.from(`${parts[0]}.${parts[1]}`), createPublicKey({ key: { kty: 'RSA', n: key.n, e: key.e }, format: 'jwk' }), Buffer.from(parts[2]!, 'base64url'))
    if (!isSigned) throw new TokenRefused('signature', 'the signature does not match', claims)
    if (typeof claims.aud !== 'string' || !trust.audiences.includes(claims.aud)) throw new TokenRefused('audience', `audience ${String(claims.aud)}`, claims)
    const at = now / 1000
    for (const name of ['sub', 'exp', 'iat'] as const) if (claims[name] === undefined) throw new TokenRefused('form', `${name} is missing`, claims)
    if (claims.exp + leeway <= at) throw new TokenRefused('expired', 'expired', claims)
    if (Math.max(claims.iat, claims.nbf ?? 0) - leeway > at) throw new TokenRefused('early', 'not valid yet', claims)
    if (claims.exp - claims.iat > longest) throw new TokenRefused('long', 'valid for too long', claims)
    return claims
  }
}

/** `*` for any signs and `?` for one, as policies write them. */
export const like = (pattern: string, value: string): boolean => new RegExp(`^${pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replaceAll('*', '.*').replaceAll('?', '.')}$`, 's').test(value)

/** Files by `<bucket>/<name>`. */
export type Files = Map<string, Uint8Array>
export const random = (length: number, signs = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'): string => [...crypto.getRandomValues(new Uint8Array(length))].map((b) => signs[b % signs.length]).join('')
