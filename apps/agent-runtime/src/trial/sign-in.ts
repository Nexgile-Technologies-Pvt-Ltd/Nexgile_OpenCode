/**
 * The sign-in service of a trial: the real way of OpenID Connect, with the one page left out on which somebody types who they are. The door has asked the platform
 * already, and tells with each request who comes. So nobody has a password here, and who may not open the trial any more gets no new session.
 *
 * The browser comes to `/.nexgile/sign-in/authorize`; everything else of it the Runtime asks inside of this program (`fetch`), so no other program reaches it.
 */
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { exportJWK, importJWK, type JWK, jwtVerify, SignJWT } from 'jose'
import { z } from 'zod'
import type { Fetch } from '../sign-in/service.ts'
import { LEADS, PEOPLE } from './settings.ts'

/** Who comes, as the door says it: base64url of JSON in the header `x-nexgile-person`. */
export const Person = z.object({ id: z.string().min(1).max(100), name: z.string().min(1).max(300), leads: z.boolean() })
export type Person = z.infer<typeof Person>

export function personIn(header: string | null): Person | null {
  if (header === null) return null
  try {
    return Person.safeParse(JSON.parse(Buffer.from(header, 'base64url').toString('utf8'))).data ?? null
  } catch {
    return null
  }
}

const CODE_MS = 60_000
/** Longer than a session of the Runtime. */
const REFRESH_SECONDS = 86_400
const ALGORITHM = 'ES256'

export interface SignInOf {
  /** `https://<label>.trials.example.com/.nexgile/sign-in`. */
  issuer: string
  redirectUri: string
  clientId: string
  clientSecret: string
  /** The private key, which stays the same as long as the trial. */
  key: JWK
  now(): number
}

export const newSigningKey = async (): Promise<JWK> => exportJWK((await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])).privateKey)

const isSame = (a: string, b: string): boolean => timingSafeEqual(createHash('sha256').update(a).digest(), createHash('sha256').update(b).digest())

export class TrialSignIn {
  private readonly codes = new Map<string, { person: Person; nonce: string; challenge: string; until: number }>()
  /** As the door last spoke of them: a renewal names what somebody may do now. */
  private readonly people = new Map<string, Person>()

  constructor(private readonly of: SignInOf) {}

  seen(person: Person): void {
    this.people.set(person.id, person)
  }

  /** The browser comes from the Runtime and goes back to it. Null: this is no request of the Runtime. */
  authorize(asked: URLSearchParams, person: Person): string | null {
    const [state, nonce, challenge] = ['state', 'nonce', 'code_challenge'].map((name) => asked.get(name) ?? '')
    if (asked.get('client_id') !== this.of.clientId || asked.get('redirect_uri') !== this.of.redirectUri || asked.get('response_type') !== 'code' || asked.get('code_challenge_method') !== 'S256' || !state || !nonce || !challenge) return null
    const code = randomBytes(32).toString('base64url')
    for (const [old, { until }] of this.codes) if (until < this.of.now()) this.codes.delete(old)
    this.codes.set(code, { person, nonce, challenge, until: this.of.now() + CODE_MS })
    return `${this.of.redirectUri}?${new URLSearchParams({ code, state })}`
  }

  /** What the Runtime asks its sign-in service. */
  readonly fetch: Fetch = async (address, init = {}) => {
    const { issuer } = this.of
    switch (address) {
      case `${issuer}/.well-known/openid-configuration`:
        return Response.json({ issuer, authorization_endpoint: `${issuer}/authorize`, token_endpoint: `${issuer}/token`, jwks_uri: `${issuer}/keys`, token_endpoint_auth_methods_supported: ['client_secret_post'] })
      case `${issuer}/keys`: {
        const { kty, crv, x, y } = this.of.key
        return Response.json({ keys: [{ kty, crv, x, y, alg: ALGORITHM, use: 'sig' }] })
      }
      case `${issuer}/token`:
        return this.token(new URLSearchParams(typeof init.body === 'string' ? init.body : ''))
      default:
        return new Response(null, { status: 404 })
    }
  }

  private async token(form: URLSearchParams): Promise<Response> {
    const refuse = (error: string, status = 400) => Response.json({ error }, { status })
    if (form.get('client_id') !== this.of.clientId || !isSame(form.get('client_secret') ?? '', this.of.clientSecret)) return refuse('invalid_client', 401)
    if (form.get('grant_type') === 'refresh_token') {
      const known = await this.read(form.get('refresh_token') ?? '')
      return known ? this.tokens(this.people.get(known.id) ?? known) : refuse('invalid_grant')
    }
    const code = form.get('code') ?? ''
    const kept = this.codes.get(code)
    this.codes.delete(code)
    const challenge = createHash('sha256').update(form.get('code_verifier') ?? '').digest('base64url')
    if (!kept || kept.until < this.of.now() || !isSame(challenge, kept.challenge) || form.get('redirect_uri') !== this.of.redirectUri) return refuse('invalid_grant')
    return this.tokens(kept.person, kept.nonce)
  }

  private async tokens(person: Person, nonce?: string): Promise<Response> {
    const { issuer, clientId } = this.of
    const at = Math.floor(this.of.now() / 1000)
    const key = await importJWK(this.of.key, ALGORITHM)
    const sign = (claims: Record<string, unknown>, audience: string, seconds: number) => new SignJWT(claims).setProtectedHeader({ alg: ALGORITHM }).setIssuer(issuer).setAudience(audience).setSubject(person.id).setIssuedAt(at).setExpirationTime(at + seconds).sign(key)
    // it does not say the person's address: nothing in a trial needs one
    const id = await sign({ name: person.name, groups: person.leads ? [PEOPLE, LEADS] : [PEOPLE], ...(nonce !== undefined && { nonce }) }, clientId, 300)
    return Response.json({ id_token: id, refresh_token: await sign({ person }, `${issuer}/token`, REFRESH_SECONDS), token_type: 'Bearer', expires_in: 300 })
  }

  private async read(token: string): Promise<Person | null> {
    const { d: _, ...open } = this.of.key
    try {
      const { payload } = await jwtVerify(token, await importJWK(open, ALGORITHM), { issuer: this.of.issuer, audience: `${this.of.issuer}/token`, algorithms: [ALGORITHM], currentDate: new Date(this.of.now()) })
      return Person.safeParse(payload.person).data ?? null
    } catch {
      return null
    }
  }
}
