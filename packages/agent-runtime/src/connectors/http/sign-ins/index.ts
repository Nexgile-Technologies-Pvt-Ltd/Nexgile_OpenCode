/** How a request over HTTP signs in, for each way that the settings can name. (docs/agents/sign-ins.md) */
import { partsFor } from '@nexgile/agent-connectors/secrets'
import type { ToolCall } from '../../../contracts/index.ts'
import type { Fetch } from '../../../http/index.ts'
import { checkWay, readable, usableSecret } from '../../access.ts'
import { CallFailure } from '../../failure.ts'
import type { ConsentSignIn } from '../../settings.ts'
import type { Client } from '../../token-service.ts'
import type { HttpRequest } from '../request.ts'
import type { HttpSettings } from '../settings.ts'
import { digestOf, Tokens } from '../tokens.ts'
import { AwsIdentities, signedByAws } from './aws.ts'
import { keyOf, signedBody } from './body.ts'
import { checkHolds, showing, trusting } from './certificate.ts'
import type { Certificate } from '../../../secrets/keys.ts'
import { clientCertificate, type Parts, partsIn, signingKey } from './secret.ts'
import type { SignedTokenSettings } from './settings.ts'
import { withSignIn } from './soap-header.ts'
import { type Claims, signedToken } from './token.ts'

/** The settings of every kind of connection over HTTP. `area`: an administrator has agreed once for the whole area. */
export type SignInSettings = Pick<HttpSettings, 'url' | 'ca' | 'client_certificate'> & { sign_in: HttpSettings['sign_in'] | { area: ConsentSignIn } }

/** Takes what must stand in no message and no answer. */
export type Hide = (secret: string) => void

/** What a request signs in with, for one try of it. */
export interface Access {
  /** The request as it leaves to its address at this moment. What is used once, such as a number or a time, is made anew. `hide` as below. */
  signed(request: HttpRequest, now: Date, hide: Hide): HttpRequest
  /** What of it is told to nobody. */
  secrets: readonly string[]
  /** A token that can be asked for again when it is not accepted. */
  token?: string
  scope?: string | null
  /** Shown on the line. */
  certificate?: Certificate
  /** It holds only for a moment, so a wrong clock is a reason for a no. */
  isOfMoment?: true
}
/** `refused`: the token that the system did not accept. Null: nothing is needed. */
export type SignIn = (refused: string | null) => Promise<Access | null>

export interface SigningConnection<S extends SignInSettings> {
  settings: S
  secret: string | null
  /** Where somebody has agreed and the line needs a certificate too: the secret of the connection itself. */
  own?: string | null
  renew?(): Promise<string>
  scope?: string | null
}

type Asked = Pick<ToolCall, 'connection' | 'forPerson'>

const withHeaders = (request: HttpRequest, named: Record<string, string>): HttpRequest => {
  const headers = new Headers(request.headers)
  for (const [name, value] of Object.entries(named)) headers.set(name, value)
  return { ...request, headers }
}

export class SignIns {
  private readonly tokens: Tokens
  private readonly identities: AwsIdentities

  constructor(
    private readonly fetch: Fetch,
    private readonly now: () => Date,
  ) {
    this.tokens = new Tokens(fetch, now)
    this.identities = new AwsIdentities(fetch, now)
  }

  /** Rejects when the secret is missing or cannot be used, before anything leaves. */
  of<S extends SignInSettings>(connection: SigningConnection<S>, call: Asked, system: string, hide: Hide): SignIn {
    const { settings, secret, own } = connection
    checkWay(typeof settings.sign_in === 'object' && 'person' in settings.sign_in, call.forPerson, system)
    const byConsent = typeof settings.sign_in === 'object' && ('person' in settings.sign_in || 'area' in settings.sign_in)
    const shows = settings.client_certificate === true
    // where somebody has agreed, `secret` is what came of it, and the one of the connection is only needed for the line
    const text = byConsent ? (own ?? null) : secret
    let parts: Parts = {}
    if (shows || !byConsent) {
      if (text !== null) parts = partsIn(settings, text, system)
      else if (partsFor(settings).length > 0) throw new CallFailure('not_sent', 'no_secret', `The connection to ${system} needs a secret, and none is stored.`)
      for (const part of Object.values(parts)) hide(part)
    }
    if (!shows) return this.wayOf(connection, call, parts, null, system)

    const certificate = clientCertificate(parts, system)
    const signIn = this.wayOf(connection, call, parts, certificate, system)
    return async (refused) => {
      checkHolds(certificate, this.now(), system)
      const access = await signIn(refused)
      return { signed: (request) => request, secrets: [], ...access, certificate }
    }
  }

  private wayOf<S extends SignInSettings>({ settings, secret, renew, scope }: SigningConnection<S>, { connection }: Asked, parts: Parts, certificate: Certificate | null, system: string): SignIn {
    const { sign_in } = settings
    const fixed = (name: string, secret: string, before = ''): SignIn => async () => ({ signed: (request) => withHeaders(request, { [name]: before + secret }), secrets: [secret] })
    /** One that stands in a header. */
    const word = (part: string | undefined) => usableSecret(part ?? null, system)
    const asBearer = (token: string): Pick<Access, 'signed' | 'secrets'> => ({ signed: (request) => withHeaders(request, { authorization: `Bearer ${token}` }), secrets: [token] })

    if (sign_in === 'none') return async () => null
    if (sign_in === 'bearer') return fixed('authorization', word(parts.token), 'Bearer ')
    if ('header' in sign_in) return fixed(sign_in.header, word(parts.key))
    if ('basic' in sign_in) return fixed('authorization', Buffer.from(`${sign_in.basic.user}:${word(parts.password)}`, 'utf8').toString('base64'), 'Basic ')
    if ('person' in sign_in || 'area' in sign_in) {
      let token = usableSecret(secret, system)
      let renewing: Promise<void> | null = null
      return async (refused) => {
        // requests that run at the same time meet the end of the token together
        if (refused === token) await (renewing ??= readable(connection, renew!()).then((other) => { token = other }))
        return { ...asBearer(token), ...(renew !== undefined && { token }), scope }
      }
    }
    if ('oauth' in sign_in) {
      const { signed, ...service } = sign_in.oauth
      const make = signed && this.tokenMaker(signed, parts, { issuer: service.client_id, ...(signed.as === 'client' && { subject: service.client_id }), audience: service.token_url }, system)
      const hasSecret = signed ? service.client_in === 'header' || service.client_in === 'body' : service.client_in !== 'certificate'
      const client: Client = { settings: service, secret: hasSecret ? word(parts.secret) : null, system, ...(make && { proof: { as: signed.as, make } }) }
      const line = trusting(this.fetch, settings)
      const way = { fetch: certificate ? showing(line, certificate) : line, key: digestOf(sign_in.oauth, parts) }
      return async (refused) => {
        const { access: token, scope } = await this.tokens.of(client, refused, way)
        return { ...asBearer(token), token, scope }
      }
    }
    if ('signed_token' in sign_in) {
      const make = this.tokenMaker(sign_in.signed_token, parts, {}, system)
      return async () => ({
        signed(request, _now, hide) {
          const token = make()
          hide(token)
          return withHeaders(request, { authorization: `Bearer ${token}` })
        },
        secrets: [],
        isOfMoment: true,
      })
    }
    if ('aws' in sign_in) {
      const { aws } = sign_in
      return async () => {
        const who = await this.identities.of(aws, parts, system)
        return { signed: (request, now) => signedByAws(request, who, aws, now), secrets: [who.secretAccessKey, ...(who.sessionToken === undefined ? [] : [who.sessionToken])], isOfMoment: true }
      }
    }
    if ('signed_body' in sign_in) {
      const { signed_body } = sign_in
      const key = keyOf(parts.key!, signed_body.key_is, system)
      return async () => ({ signed: (request, now) => withHeaders(request, signedBody(signed_body, key, request, now)), secrets: [], ...(/\{(time|number)\}/.test(signed_body.over) && { isOfMoment: true as const }) })
    }
    const { soap_header } = sign_in
    const password = parts.password!
    return async () => ({
      signed(request, now) {
        if (!request.soap) throw new CallFailure('not_sent', 'bad_operation', `The connection to ${system} signs in inside of a SOAP message ("soap_header"), and this call sends none. Its package has to write "soap" for it.`)
        return { ...request, body: withSignIn(request.soap, soap_header, password, { now, system }) }
      },
      secrets: [],
      isOfMoment: true,
    })
  }

  private tokenMaker(settings: SignedTokenSettings, parts: Parts, usual: Claims, system: string): () => string {
    const key = signingKey(parts, settings.certificate_as !== undefined, system)
    return () => signedToken(settings, key, { usual, now: this.now(), system })
  }
}
