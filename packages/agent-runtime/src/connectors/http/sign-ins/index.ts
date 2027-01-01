/** How a request over HTTP signs in, for each way that the settings can name. (docs/agents/sign-ins.md) */
import { valueAt } from '@nexgile/agent-connectors/calls'
import { partsFor } from '@nexgile/agent-connectors/secrets'
import type { Json, ToolCall } from '../../../contracts/index.ts'
import type { Fetch } from '../../../http/index.ts'
import { checkWay, readable, usableSecret } from '../../access.ts'
import { CallFailure, SIGN_IN_NEEDED } from '../../failure.ts'
import type { ConsentSignIn } from '../../settings.ts'
import { type Client, wrongOfReady } from '../../token-service.ts'
import { ifUsable, WhichFirst } from '../../which-first.ts'
import type { HttpRequest } from '../request.ts'
import type { HttpSettings } from '../settings.ts'
import { withSession } from '../soap.ts'
import { digestOf, Tokens } from '../tokens.ts'
import { AwsIdentities, signedByAws } from './aws.ts'
import { keyOf, signedBody } from './body.ts'
import { checkHolds, showing, type Trust, trusting } from './certificate.ts'
import type { Certificate } from '../../../secrets/keys.ts'
import type { OldSecret } from '../../../secrets/index.ts'
import { clientCertificate, type Parts, partsIn, signingKey } from './secret.ts'
import { signedStatement } from './saml.ts'
import { sharedKey, tokenOver } from './shared-key.ts'
import type { InOwnHeader, KeyInAddress, KeyInHeader, OfInstalledApp, OfProgram, OfStatement, SignedTokenSettings, StatementSettings } from './settings.ts'
import { withSignIn } from './soap-header.ts'
import { type Claims, signedToken } from './token.ts'

/** The settings of every kind of connection over HTTP. `area`: an administrator has agreed once for the whole area. */
export type SignInSettings = Trust & Pick<HttpSettings, 'client_certificate'> & { sign_in: HttpSettings['sign_in'] | { area: ConsentSignIn } | { oauth: InOwnHeader | OfProgram } | { oauth: OfInstalledApp } | { oauth: OfStatement } | KeyInHeader | KeyInAddress }

/** Takes what must stand in no message and no answer. */
export type Hide = (secret: string) => void

/** What a request signs in with, for one try of it. */
export interface Access {
  /** The request as it leaves to its address at this moment. What is used once, such as a number or a time, is made anew. `hide` as below. */
  signed(request: HttpRequest, now: Date, hide: Hide): HttpRequest
  /** What of it is told to nobody. */
  secrets: readonly string[]
  /** After the system did not accept a token: the same with another one. Once for a request. */
  renewed?(): Promise<Access | null>
  /** After the system did not accept the secret: the same with the other one of two. Once for a request. */
  other?(): Promise<Access | null>
  scope?: string | null
  /** Shown on the line. */
  certificate?: Certificate
  /** `signed` needs the digest of what is sent. A body with a file is read once for it before. */
  readsBody?: true
  /** It holds only for a moment, so a wrong clock is a reason for a no. */
  isOfMoment?: true
}
/** For one request. Null: nothing is needed. */
export type SignIn = () => Promise<Access | null>

export interface SigningConnection<S extends SignInSettings> {
  settings: S
  secret: string | null
  /** Where somebody has agreed and the line needs a certificate too: the secret of the connection itself. */
  own?: string | null
  /** The one before `secret`, or before `own`, which goes on for a while. */
  old?: OldSecret | null
  renew?(): Promise<string>
  tokenFor?(scope: string, refused: string | null): Promise<string>
  scope?: string | null
}

type Asked = Pick<ToolCall, 'connection' | 'forPerson'>

/** Somebody has agreed, so what a request shows came of that and not of the secret of the connection. */
export const isByConsent = ({ sign_in: signIn }: SignInSettings): boolean => typeof signIn === 'object' && ('person' in signIn || 'area' in signIn)

const withHeaders = (request: HttpRequest, named: Record<string, string>): HttpRequest => {
  const headers = new Headers(request.headers)
  for (const [name, value] of Object.entries(named)) headers.set(name, value)
  return { ...request, headers }
}

/** The key is a part of each address below that of the system. What stands in none of them leaves the address where it is, so that nobody can lead it elsewhere. */
function inAddress(address: string, before: string, key: string, system: string): SignIn {
  if (!/^[\w:.~-]+$/.test(key)) throw new CallFailure('not_sent', 'bad_secret', `The secret of the connection to ${system} has a sign in it that cannot stand in an address.`)
  const base = address.replace(/\/+$/, '')
  const front = `${base}${before}${key}`
  return async () => ({
    signed(request) {
      if (request.url.startsWith(`${front}/`)) return request
      if (!request.url.startsWith(`${base}/`)) throw new CallFailure('not_sent', 'bad_operation', `Only the address ${base} takes the key of ${system}.`)
      return { ...request, url: front + request.url.slice(base.length) }
    },
    secrets: [key],
  })
}

/** Below some addresses the key stands behind the "?", and nowhere else. A call that names it there itself gets ours all the same. */
function behindAddress({ name, below }: NonNullable<KeyInHeader['in_address']>, key: string, system: string, elsewhere: SignIn): SignIn {
  if (!/^[\w:.~-]+$/.test(key)) throw new CallFailure('not_sent', 'bad_secret', `The secret of the connection to ${system} has a sign in it that cannot stand in an address.`)
  return async () => {
    const access = (await elsewhere())!
    return {
      ...access,
      signed(request, ...rest) {
        if (!below.some((one) => request.url.startsWith(`${one}/`))) return access.signed(request, ...rest)
        const url = new URL(request.url)
        url.searchParams.set(name, key)
        return { ...request, url: url.href }
      },
    }
  }
}

/** At this one address the system tells about the key that stands behind it, and it is this key and no other. */
function aboutItself({ at }: NonNullable<KeyInHeader['asks_itself']>, key: string, system: string, elsewhere: SignIn): SignIn {
  if (!/^[\w:.~-]+$/.test(key)) throw new CallFailure('not_sent', 'bad_secret', `The secret of the connection to ${system} has a sign in it that cannot stand in an address.`)
  return async () => {
    const access = (await elsewhere())!
    return { ...access, signed: (request, ...rest) => access.signed(request.url === at ? { ...request, url: `${at}/${key}` } : request, ...rest) }
  }
}

/** Below some addresses a token that a second word of the secret has signed stands in the place of the key. Without that word nothing goes there. */
function signingBelow({ below }: NonNullable<KeyInHeader['signs']>, words: string | undefined, system: string, elsewhere: SignIn): SignIn {
  const isThere = ({ url }: HttpRequest): boolean => below.some((one) => url.startsWith(`${one}/`))
  if (words !== undefined) sharedKey(words, system)
  return async () => {
    const access = (await elsewhere())!
    return {
      ...access,
      signed(request, now, hide) {
        if (!isThere(request)) return access.signed(request, now, hide)
        const token = tokenOver(request, sharedKey(words, system), now)
        hide(token)
        return withHeaders(request, { authorization: `Bearer ${token}` })
      },
      // they are sent to nobody, but whoever made them over there could write them into an answer
      secrets: [...access.secrets, ...(words === undefined ? [] : [words])],
      readsBody: true,
    }
  }
}

/** At another interface of the vendor, whose token is asked for with the first call there. */
function elsewhere(connection: string, tokenFor: (refused: string | null) => Promise<string>, asBearer: (token: string) => Pick<Access, 'signed' | 'secrets'>): SignIn {
  // requests that run at the same time ask once
  let asking: Promise<string> | null = null
  const ask = (refused: string | null): Promise<string> => {
    const mine = readable(connection, tokenFor(refused))
    asking = mine
    // whoever comes next asks again
    mine.catch(() => { if (asking === mine) asking = null })
    return mine
  }
  return async () => {
    const held = asking ?? ask(null)
    const token = await held
    return { ...asBearer(token), scope: null, renewed: async () => ({ ...asBearer(await (asking === held ? ask(token) : (asking ?? ask(token)))), scope: null }) }
  }
}

export class SignIns {
  private readonly tokens: Tokens
  private readonly identities: AwsIdentities
  private readonly whichFirst: WhichFirst

  constructor(
    private readonly fetch: Fetch,
    private readonly now: () => Date,
  ) {
    this.tokens = new Tokens(fetch, now)
    this.identities = new AwsIdentities(fetch, now)
    this.whichFirst = new WhichFirst(now)
  }

  /** Rejects when the secret is missing or cannot be used, before anything leaves. */
  of<S extends SignInSettings>(connection: SigningConnection<S>, call: Asked, system: string, hide: Hide): SignIn {
    const { settings, secret, own, old } = connection
    checkWay(typeof settings.sign_in === 'object' && 'person' in settings.sign_in, call.forPerson, system)
    const newest = this.withOne(connection, call, system, hide)
    if (!old) return newest
    const before = ifUsable(() => this.withOne({ ...connection, ...(isByConsent(settings) ? { own: old.value } : { secret: old.value }) }, call, system, hide))
    return before === null ? newest : this.either(newest, before, WhichFirst.keyOf(call.connection, isByConsent(settings) ? (own ?? null) : secret, old), old, settings.client_certificate === true)
  }

  /** `shows`: a certificate goes over the line to the service that gives tokens too. When that service does not take it, the line breaks. */
  private either(newest: SignIn, before: SignIn, key: string, old: OldSecret, shows: boolean): SignIn {
    const isRefused = (error: unknown): boolean => error instanceof CallFailure && (error.code === SIGN_IN_NEEDED || (shows && error.code === 'sign_in_not_possible'))
    return async () => {
      const isOldFirst = this.whichFirst.isOld(key)
      const other = (): Promise<Access | null> => {
        this.whichFirst.refused(key, isOldFirst ? 'old' : 'new', old)
        return isOldFirst ? newest() : before()
      }
      const orOther = async (access: () => Promise<Access | null>): Promise<Access | null> => {
        try {
          const given = await access()
          return given && { ...given, other, ...(given.renewed && { renewed: () => orOther(given.renewed!) }) }
        } catch (error) {
          if (!isRefused(error)) throw error
          return other()
        }
      }
      return orOther(isOldFirst ? before : newest)
    }
  }

  private withOne<S extends SignInSettings>(connection: SigningConnection<S>, call: Asked, system: string, hide: Hide): SignIn {
    const { settings, secret, own } = connection
    const byConsent = isByConsent(settings)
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
    const onLine = async (signingIn: SignIn): Promise<Access> => {
      checkHolds(certificate, this.now(), system)
      const access = await signingIn()
      return { signed: (request) => request, secrets: [], ...access, ...(access?.renewed && { renewed: () => onLine(access.renewed!) }), certificate }
    }
    return () => onLine(signIn)
  }

  private wayOf<S extends SignInSettings>({ settings, secret, renew, tokenFor, scope }: SigningConnection<S>, { connection }: Asked, parts: Parts, certificate: Certificate | null, system: string): SignIn {
    const { sign_in } = settings
    const fixed = (name: string, secret: string, before = '', after = ''): SignIn => async () => ({ signed: (request) => withHeaders(request, { [name]: before + secret + after }), secrets: [secret] })
    /** One that stands in a header. */
    const word = (part: string | undefined) => usableSecret(part ?? null, system)
    const asBearer = (token: string): Pick<Access, 'signed' | 'secrets'> => ({ signed: (request) => (request.soap?.session ? { ...request, body: withSession(request.soap, token) } : withHeaders(request, { authorization: `Bearer ${token}` })), secrets: [token] })

    if (sign_in === 'none') return async () => null
    if (sign_in === 'bearer') return fixed('authorization', word(parts.token), 'Bearer ')
    if (sign_in === 'key_as_user') {
      const key = word(parts.key)
      if (key.includes(':')) throw new CallFailure('not_sent', 'bad_secret', `The secret of the connection to ${system} has a ":" in it, which cannot be sent in the place of a name.`)
      return fixed('authorization', Buffer.from(`${key}:X`, 'utf8').toString('base64'), 'Basic ')
    }
    if ('header' in sign_in) {
      const [key, [before, after]] = [word(parts.key), 'around' in sign_in ? sign_in.around : ['', '']]
      // it would end the text around it, and what follows would be read as something else
      if (before.endsWith('"') && key.includes('"')) throw new CallFailure('not_sent', 'bad_secret', `The secret of the connection to ${system} has a quotation mark in it, which cannot stand in its header.`)
      const inHeader = fixed(sign_in.header, key, before, after)
      const orBehind = 'in_address' in sign_in && sign_in.in_address ? behindAddress(sign_in.in_address, key, system, inHeader) : inHeader
      const orItself = 'asks_itself' in sign_in && sign_in.asks_itself ? aboutItself(sign_in.asks_itself, key, system, orBehind) : orBehind
      return 'signs' in sign_in && sign_in.signs ? signingBelow(sign_in.signs, parts.signing_key, system, orItself) : orItself
    }
    if ('path' in sign_in) return inAddress(settings.url, sign_in.path, word(parts.key), system)
    if ('basic' in sign_in) return fixed('authorization', Buffer.from(`${sign_in.basic.user}:${word(parts.password)}`, 'utf8').toString('base64'), 'Basic ')
    if ('person' in sign_in || 'area' in sign_in) {
      const { forScope } = ('person' in sign_in ? sign_in.person : sign_in.area) as ConsentSignIn
      if (forScope !== undefined) return elsewhere(connection, (refused) => {
        if (!tokenFor) throw new CallFailure('not_sent', 'sign_in_not_possible', `The connection to ${system} has no token for this interface (${forScope}).`)
        return tokenFor(forScope, refused)
      }, asBearer)
      let token = usableSecret(secret, system)
      let renewing: Promise<void> | null = null
      const withToken = (): Access => ({ ...asBearer(token), scope })
      return async () => {
        const held = token
        if (renew === undefined) return withToken()
        return {
          ...withToken(),
          async renewed() {
            // requests that run at the same time meet the end of the token together
            if (held === token) await (renewing ??= readable(connection, renew()).then((other) => { token = other }))
            return withToken()
          },
        }
      }
    }
    if ('oauth' in sign_in) {
      const { signed, ...service } = sign_in.oauth
      const asToken: typeof asBearer = (token) => {
        if ('in_header' in service) return { signed: (request) => withHeaders(request, { [service.in_header]: token }), secrets: [token] }
        if (!('as_user' in service) || service.as_user === undefined) return asBearer(token)
        const pair = Buffer.from(`${service.as_user}:${token}`, 'utf8').toString('base64')
        return { signed: (request) => withHeaders(request, { authorization: `Basic ${pair}` }), secrets: [token, pair] }
      }
      const make = signed && (signed.as === 'saml' ? this.statementMaker(signed, service.token_url, parts, system) : this.tokenMaker(signed, parts, { issuer: service.client_id, ...(signed.as === 'client' && { subject: service.client_id }), ...(signed.as !== 'bearer' && { audience: service.token_url }) }, system))
      const hasSecret = signed ? service.client_in === 'header' || service.client_in === 'body' : service.client_in !== 'certificate'
      const client: Client = { settings: service, secret: hasSecret ? word(parts.secret) : null, system, ...(make && { proof: signed.as === 'bearer' ? { as: 'bearer', make, answer: { token: (answer) => valueAt(answer as Json, signed.answer.token), endsAt: (answer) => valueAt(answer as Json, signed.answer.ends_at) } } : signed.as === 'saml' ? { as: 'saml', make, beside: signed.beside } : { as: signed.as, make } }), ...('app' in settings && { isWrong: wrongOfReady(signed?.subject !== undefined) }) }
      const line = trusting(this.fetch, settings)
      const way = { fetch: certificate ? showing(line, certificate) : line, key: digestOf(sign_in.oauth, parts) }
      return async () => {
        const { access: token, scope } = await this.tokens.of(client, null, way)
        return {
          ...asToken(token),
          scope,
          renewed: async () => {
            const { access: another, scope } = await this.tokens.of(client, token, way)
            return { ...asToken(another), scope }
          },
        }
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
        return { signed: (request, now) => signedByAws(request, who, aws, now), readsBody: true, secrets: [who.secretAccessKey, ...(who.sessionToken === undefined ? [] : [who.sessionToken])], isOfMoment: true }
      }
    }
    if ('signed_body' in sign_in) {
      const { signed_body } = sign_in
      const key = keyOf(parts.key!, signed_body.key_is, system)
      return async () => ({ signed: (request, now) => withHeaders(request, signedBody(signed_body, key, request, now)), readsBody: true, secrets: [], ...(/\{(time|number)\}/.test(signed_body.over) && { isOfMoment: true as const }) })
    }
    const { soap_header } = sign_in
    const password = parts.password!
    return async () => ({
      signed(request, now) {
        if (!request.soap) throw new CallFailure('not_sent', 'bad_operation', `The connection to ${system} signs in inside of a SOAP message ("soap_header"), and this call sends none. Its package has to write "soap" for it.`)
        const text = withSignIn(request.soap, soap_header, password, { now, system })
        return { ...request, body: request.withFiles?.(text) ?? text }
      },
      secrets: [],
      isOfMoment: true,
    })
  }

  private statementMaker(settings: StatementSettings, recipient: string, parts: Parts, system: string): () => string {
    const key = signingKey(parts, settings.certificate_as !== undefined, system)
    return () => signedStatement(settings, key, { recipient, now: this.now(), system })
  }

  private tokenMaker(settings: SignedTokenSettings, parts: Parts, usual: Claims, system: string): () => string {
    const key = signingKey(parts, settings.certificate_as !== undefined, system)
    return () => signedToken(settings, key, { usual, now: this.now(), system })
  }
}
