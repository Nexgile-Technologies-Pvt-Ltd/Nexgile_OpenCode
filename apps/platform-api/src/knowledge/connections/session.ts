/**
 * SRC-2 (#893): a signed-in connection, and every call it makes.
 *
 * `openSession` gives a connector (SRC-3, SRC-4) and the check one way to call: `request` signs the call, names our app
 * and its version and nothing about the customer in `User-Agent`, and goes through `safeFetch` with the hosts of the
 * connection's kind (`mayCall`), so a document system cannot send us to another place, a private address included.
 *
 * - SharePoint: the client credentials flow of Entra ID, with the app's secret or with an assertion signed by its
 *   certificate's key. The access token is kept in the session only, renewed five minutes before it ends, and once more
 *   when Graph refuses it.
 * - Confluence Cloud: the service account's token, at `api.atlassian.com/ex/confluence/<cloudId>`, the only address where
 *   a token with scopes works. The site's id is read from the site once.
 * - Confluence Data Center: a personal access token, at the base address.
 *
 * What goes wrong is a `ConnectionProblem`: a word and our own sentence, never the answer's text, which can hold names.
 * The credential is in no message, and nothing here logs.
 */
import { createHash, createPrivateKey, X509Certificate, type KeyObject } from 'node:crypto'
import type { KnowledgeConnectionKind } from '@nexgile/platform-client'
import { importPKCS8, SignJWT } from 'jose'
import { safeDownload, safeFetch, SafeFetchError, type SafeDownload, type SafeFetchOptions, type SafeResponse } from '../../http/safe-fetch.ts'
import { ATLASSIAN_API_HOST, ConnectionProblem, GRAPH_HOST, GRAPH_SCOPE, mayCall, MICROSOFT_LOGIN_HOST, type ConnectionConfig, type ConnectionCredential } from './kinds.ts'

/** How calls leave: tests and the local stack send the made-up hosts to a fake. */
export type FetchRules = Pick<SafeFetchOptions, 'resolve' | 'fetch' | 'timeoutMs'>

export interface SessionOptions {
  /** The service's version, for `User-Agent`. */
  version: string
  now(): number
  signal?: AbortSignal
  rules?: FetchRules
}

export type SessionRequest = Pick<SafeFetchOptions, 'method' | 'headers' | 'body' | 'timeoutMs' | 'maxBytes' | 'readBody' | 'maxRedirects' | 'signal'> & {
  /** An address that carries its own right, such as an upload's: the token is not sent to it. */
  unsigned?: boolean
}

export interface ConnectionSession {
  readonly kind: KnowledgeConnectionKind
  readonly config: ConnectionConfig
  /** Signs in where that is a call of its own; throws the problem. `request` does it when it is needed. */
  signIn(): Promise<void>
  /**
   * SharePoint, once it signed in: the app's permissions, which Entra ID writes into the token (`roles`). Null when the
   * token does not say, and for Confluence, whose tokens do not tell.
   */
  granted(): string[] | null
  /**
   * The answer to a path below Graph's `/v1.0` or Confluence's base address, or to a full address on a host of the
   * connection. A refused sign-in, a host that cannot be reached and a server error are problems; any other status is the
   * caller's to read.
   */
  request(path: string, init?: SessionRequest): Promise<SafeResponse>
  /** The same for a file (SRC-3): its body as it comes. The caller reads it to its end or cancels it. */
  download(path: string, init?: Omit<SessionRequest, 'maxBytes' | 'readBody'>): Promise<SafeDownload>
}

const TOKEN_EARLY_MS = 5 * 60_000
const ASSERTION_SECONDS = 600

/** `ISV|<company>|<app>/<version>` is the form Microsoft asks for; it is as good for the others. */
export const userAgentOf = (version: string): string => `ISV|Nexgile|Specs/${version.replace(/[^A-Za-z0-9.+_-]/g, '').slice(0, 40) || '0'}`

/** A failed call as the problem it is. */
export function problemOf(err: unknown): ConnectionProblem {
  if (err instanceof ConnectionProblem) return err
  if (err instanceof SafeFetchError) {
    if (err.reason === 'address_blocked') return new ConnectionProblem('address_private', `The address leads to a network we may not call (${err.detail}).`, err.detail)
    if (err.reason === 'dns_failed') return new ConnectionProblem('address_unknown', 'The address does not exist.')
    if (err.reason === 'scheme' || err.reason === 'userinfo' || err.reason === 'invalid_url' || err.reason === 'host_not_allowed') return new ConnectionProblem('address_invalid', 'The address may not be called.')
    if (err.reason === 'redirect') return new ConnectionProblem('address_invalid', 'The address sends us on to another one. Give the address it leads to.')
    return new ConnectionProblem('unreachable', err.reason === 'timeout' ? 'The document system did not answer in time.' : 'The document system could not be reached.')
  }
  throw err
}

type Answered = Pick<SafeResponse, 'status' | 'headers'>

/** The body of a download that nobody will read. */
const letGo = async (res: Answered & { body?: unknown }): Promise<void> => {
  if (res.body instanceof ReadableStream) await res.body.cancel().catch(() => undefined)
}

const jsonOf = (res: SafeResponse): Record<string, unknown> => {
  try {
    const value = res.json()
    return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {}
  } catch {
    return {}
  }
}

// ── certificates ─────────────────────────────────────────────────────────────

export interface ReadCertificate {
  thumbprint: string
  key: KeyObject
  expiresAt: Date
}

/** The certificate and its key, checked before anything is stored: both readable, RSA (the only kind Entra ID takes for an app), and a pair. */
export function readCertificate(credential: { certificate: string; privateKey: string }): ReadCertificate {
  let certificate: X509Certificate
  try {
    certificate = new X509Certificate(credential.certificate)
  } catch {
    throw new ConnectionProblem('certificate_invalid', 'The certificate cannot be read. Give it as text that starts with -----BEGIN CERTIFICATE-----.')
  }
  let key: KeyObject
  try {
    key = createPrivateKey(credential.privateKey)
  } catch {
    throw new ConnectionProblem('key_invalid', /ENCRYPTED/.test(credential.privateKey) ? 'The private key has a password. Give it without one.' : 'The private key cannot be read. Give it as text that starts with -----BEGIN PRIVATE KEY-----.')
  }
  if (key.asymmetricKeyType !== 'rsa') throw new ConnectionProblem('key_invalid', 'The private key is not an RSA key.')
  if (!certificate.checkPrivateKey(key)) throw new ConnectionProblem('key_mismatch', 'The private key does not belong to the certificate.')
  return { thumbprint: createHash('sha256').update(certificate.raw).digest('base64url'), key, expiresAt: new Date(certificate.validTo) }
}

/** The signed statement that stands in for a secret, as Microsoft describes it (PS256, `x5t#S256`). */
async function assertionOf(credential: { certificate: string; privateKey: string }, clientId: string, audience: string, now: number): Promise<string> {
  const { thumbprint, key } = readCertificate(credential)
  const at = Math.floor(now / 1000)
  return new SignJWT({})
    .setProtectedHeader({ alg: 'PS256', typ: 'JWT', 'x5t#S256': thumbprint })
    .setAudience(audience)
    .setIssuer(clientId)
    .setSubject(clientId)
    .setJti(crypto.randomUUID())
    .setIssuedAt(at)
    .setNotBefore(at)
    .setExpirationTime(at + ASSERTION_SECONDS)
    .sign(await importPKCS8(key.export({ type: 'pkcs8', format: 'pem' }) as string, 'PS256'))
}

// ── the sign-in of Entra ID ──────────────────────────────────────────────────

/** Entra ID's error numbers (https://learn.microsoft.com/en-us/entra/identity-platform/reference-error-codes); any other is a refused credential. */
function signInProblem(res: SafeResponse): ConnectionProblem {
  if (res.status === 429) return new ConnectionProblem('too_many_requests', 'Microsoft asks us to wait before we sign in again.')
  if (res.status >= 500) return new ConnectionProblem('unreachable', 'Microsoft could not answer the sign-in.')
  const numbers = new Set(Array.isArray(jsonOf(res).error_codes) ? (jsonOf(res).error_codes as unknown[]) : [])
  const any = (...codes: number[]) => codes.some((c) => numbers.has(c))
  if (any(90002)) return new ConnectionProblem('tenant_unknown', 'Microsoft knows no tenant with this id or name.')
  if (any(700016, 7000112, 7000229)) return new ConnectionProblem('app_unknown', 'This tenant has no app with this id, nobody has given the app its permission there yet, or the app is turned off.')
  if (any(7000222)) return new ConnectionProblem('credential_expired', "The app's secret has expired.")
  if (any(700027, 700030)) return new ConnectionProblem('certificate_unknown', 'The certificate is not the one that was uploaded to the app.')
  return new ConnectionProblem('credential_refused', "Microsoft refused the app's credential.")
}

export function openSession(kind: KnowledgeConnectionKind, config: ConnectionConfig, credential: ConnectionCredential, opts: SessionOptions): ConnectionSession {
  const allowHost = (host: string) => mayCall(kind, config, host)
  const agent = userAgentOf(opts.version)
  /** One call as it leaves, signed by `authorization` unless that is null. */
  const leaving = (init: SessionRequest, authorization: string | null): SafeFetchOptions => {
    const signals = [opts.signal, init.signal].filter((s): s is AbortSignal => s !== undefined)
    return {
      ...opts.rules,
      ...init,
      headers: { accept: 'application/json', ...init.headers, 'user-agent': agent, ...(authorization ? { authorization } : {}) },
      allowHost,
      ...(signals.length > 0 ? { signal: AbortSignal.any(signals) } : {}),
    }
  }
  const send = async (address: string, init: SessionRequest, authorization: string | null): Promise<SafeResponse> => {
    try {
      return await safeFetch(address, leaving(init, authorization))
    } catch (err) {
      throw problemOf(err)
    }
  }

  let token: { value: string; until: number } | null = null
  const tokenSays = (): string[] | null => {
    try {
      const { roles } = JSON.parse(Buffer.from(token!.value.split('.')[1]!, 'base64url').toString()) as { roles?: unknown }
      return roles === undefined ? [] : Array.isArray(roles) ? roles.filter((r): r is string => typeof r === 'string' && /^[\w.:-]{1,100}$/.test(r)).slice(0, 50) : null
    } catch {
      return null
    }
  }
  /** Confluence Cloud: where the site's API is. */
  let gateway: string | null = config.cloudId ? `https://${ATLASSIAN_API_HOST}/ex/confluence/${config.cloudId}/wiki` : null

  async function microsoftToken(again: boolean): Promise<string> {
    if (token && !again && token.until > opts.now()) return token.value
    const address = `https://${MICROSOFT_LOGIN_HOST}/${encodeURIComponent(config.tenant!)}/oauth2/v2.0/token`
    const form = new URLSearchParams({ client_id: config.clientId!, scope: GRAPH_SCOPE, grant_type: 'client_credentials' })
    if ('secret' in credential) form.set('client_secret', credential.secret)
    else if ('certificate' in credential) {
      form.set('client_assertion_type', 'urn:ietf:params:oauth:client-assertion-type:jwt-bearer')
      form.set('client_assertion', await assertionOf(credential, config.clientId!, address, opts.now()))
    } else throw new ConnectionProblem('credential_refused', 'This is not a credential of an app.')
    const res = await send(address, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: form.toString() }, null)
    const answer = jsonOf(res)
    if (res.status !== 200 || typeof answer.access_token !== 'string') throw signInProblem(res)
    const seconds = typeof answer.expires_in === 'number' ? answer.expires_in : 3600
    token = { value: answer.access_token, until: opts.now() + Math.max(60_000, seconds * 1000 - TOKEN_EARLY_MS) }
    return token.value
  }

  /** The id of a Confluence Cloud site, which anybody may ask the site for. */
  async function findGateway(): Promise<string> {
    if (gateway) return gateway
    const res = await send(`${new URL(config.address!).origin}/_edge/tenant_info`, {}, null)
    if (res.status === 429 || res.status >= 500) throw statusProblem(res)
    const { cloudId } = jsonOf(res)
    if (res.status !== 200 || typeof cloudId !== 'string' || !/^[0-9a-f-]{36}$/i.test(cloudId)) throw new ConnectionProblem('not_confluence', 'There is no Confluence Cloud site at this address.')
    config.cloudId = cloudId.toLowerCase()
    gateway = `https://${ATLASSIAN_API_HOST}/ex/confluence/${config.cloudId}/wiki`
    return gateway
  }

  /** A wait that is asked for: 429, and a 503 that says until when (Microsoft: "Retry-After … on 429 and 503"). */
  const asksToWait = (res: Answered): boolean => res.status === 429 || (res.status === 503 && res.headers.has('retry-after'))
  const statusProblem = (res: Answered): ConnectionProblem =>
    asksToWait(res) ? new ConnectionProblem('too_many_requests', 'The document system asks us to wait.', res.headers.get('retry-after')?.slice(0, 40)) : new ConnectionProblem('unreachable', `The document system answered with an error (${res.status}).`)

  const confluenceHeader = (): string => {
    if (!('token' in credential)) throw new ConnectionProblem('credential_refused', 'This is not a token of Confluence.')
    return credential.email ? `Basic ${Buffer.from(`${credential.email}:${credential.token}`).toString('base64')}` : `Bearer ${credential.token}`
  }

  /** What Confluence's 401 means: Cloud says it also when the token is good and has not the scope. */
  const confluenceRefused = (res: SafeResponse): ConnectionProblem =>
    kind === 'confluence_cloud' && /scope does not match/i.test(res.text().slice(0, 2000)) ? new ConnectionProblem('rights_missing', 'The token lacks a right that is needed.') : new ConnectionProblem('credential_refused', 'Confluence refused the token.')

  /** A call on a path or an address of the connection, signed, and once more with a new token when Graph refuses the old one. */
  async function signed<R extends Answered>(path: string, unsigned: boolean, call: (address: string, authorization: string | null) => Promise<R>, refused: (res: R) => ConnectionProblem | Promise<ConnectionProblem>): Promise<R> {
    const base = kind === 'sharepoint' ? `https://${GRAPH_HOST}/v1.0` : kind === 'confluence_cloud' ? await findGateway() : config.address!
    const address = path.startsWith('/') ? `${base}${path}` : path
    let res = await call(address, unsigned ? null : kind === 'sharepoint' ? `Bearer ${await microsoftToken(false)}` : confluenceHeader())
    // a token can end before its time: when the secret is changed, or the app's rights
    if (kind === 'sharepoint' && !unsigned && res.status === 401) {
      await letGo(res)
      res = await call(address, `Bearer ${await microsoftToken(true)}`)
    }
    if (res.status === 401 && !unsigned) throw kind === 'sharepoint' ? new ConnectionProblem('credential_refused', "Microsoft Graph refused the app's sign-in.") : await refused(res)
    if (res.status === 429 || res.status >= 500) {
      await letGo(res)
      throw statusProblem(res)
    }
    return res
  }

  return {
    kind,
    config,
    async signIn() {
      if (kind === 'sharepoint') await microsoftToken(true)
      else if (kind === 'confluence_cloud') await findGateway()
    },
    granted: tokenSays,
    request: (path, { unsigned = false, ...init } = {}) => signed(path, unsigned, (address, authorization) => send(address, init, authorization), confluenceRefused),
    async download(path, { unsigned = false, ...init } = {}) {
      const fetched = async (address: string, authorization: string | null) => {
        try {
          return await safeDownload(address, leaving(init, authorization))
        } catch (err) {
          throw problemOf(err)
        }
      }
      return signed(path, unsigned, fetched, async (res) => {
        await letGo(res)
        return new ConnectionProblem('credential_refused', 'Confluence refused the token.')
      })
    },
  }
}
