/**
 * Who signs in to an MCP server: the server names its service (RFC 9728), and the service says where it gives tokens (RFC 8414, OpenID Connect
 * Discovery). Both are asked by an administrator who looks at a server, and what they say is written into the settings of the connection. A
 * call asks nobody again, so a server cannot send the client of a connection to another service.
 *
 * https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization/authorization-server-discovery
 */
import type { JsonObject } from '../../../contracts/index.ts'
import type { Fetch } from '../../../http/index.ts'
import { CallFailure, networkFailure } from '../../failure.ts'
import { readJson, textOf } from '../../json.ts'
import { encryptionProblem } from '../../settings.ts'
import { isObject } from '../wire.ts'
import { type Challenge, scopesOf } from './challenge.ts'

/** How a client shows at a token service that it is the one it says. */
export type ProofWay = 'none' | 'client_secret_basic' | 'client_secret_post' | 'private_key_jwt'
const PROOF_WAYS: readonly string[] = ['none', 'client_secret_basic', 'client_secret_post', 'private_key_jwt'] satisfies ProofWay[]

export interface SignInService {
  /** For whom the tokens are: the server, as it names itself. */
  resource: string
  /** The service. A client and its tokens belong to it and to no other one. */
  issuer: string
  /** The page on which a person agrees, or null. */
  authorizeUrl: string | null
  tokenUrl: string
  /** Where a program can make itself known, or null. The protocol has deprecated it. */
  registrationUrl: string | null
  /** The rights that the server wants for the beginning. Null: it names none. */
  scopes: string[] | null
  proofs: ProofWay[]
  /** Whether a program can sign in for itself. Null: the service does not say it. */
  isForPrograms: boolean | null
  /** Whether the service knows a client by a document at an address of the client. */
  takesDocument: boolean
  /** The service writes its own name into each answer to a page (RFC 9207), so one without it is refused. */
  tellsIssuer: boolean
  /** A right to renew the access, which has to be asked for. */
  hasOfflineAccess: boolean
}

const WITHIN_MS = 15_000
const MOST_BYTES = 1_000_000
const MOST_SERVICES = 5

const wrong = (message: string, mayPass = false): CallFailure => new CallFailure('not_sent', 'sign_in_not_found', message, mayPass)

export interface DiscoverOptions {
  fetch: Fetch
  /** The address of the server. */
  url: string
  /** What the server said to a request without a sign-in. */
  challenge: Challenge
  signal?: AbortSignal
}

/** Rejects with a `CallFailure` that says to a person what the server or its service does not say. */
export async function findSignIn({ fetch, url, challenge, signal }: DiscoverOptions): Promise<SignInService> {
  const get = (address: string, what: string): Promise<JsonObject | null> => documentAt(fetch, address, what, signal)
  const server = await resourceOf(url, challenge, get)
  let first: unknown
  for (const issuer of server.issuers.slice(0, MOST_SERVICES)) {
    try {
      const { authorizeUrl, tokenUrl, registrationUrl, said } = await serviceOf(url, issuer, get)
      const ways = said.token_endpoint_auth_methods_supported === undefined ? ['client_secret_basic'] : textsOf(said.token_endpoint_auth_methods_supported)
      const grants = said.grant_types_supported === undefined ? null : textsOf(said.grant_types_supported)
      return {
        resource: server.resource,
        issuer,
        authorizeUrl,
        tokenUrl,
        registrationUrl,
        scopes: challenge.scopes.length > 0 ? challenge.scopes : server.scopes,
        proofs: ways.filter((way): way is ProofWay => PROOF_WAYS.includes(way)),
        isForPrograms: grants && grants.includes('client_credentials'),
        takesDocument: said.client_id_metadata_document_supported === true,
        tellsIssuer: said.authorization_response_iss_parameter_supported === true,
        hasOfflineAccess: textsOf(said.scopes_supported).includes('offline_access'),
      }
    } catch (error) {
      first ??= error
    }
  }
  throw first
}

type Get = (address: string, what: string) => Promise<JsonObject | null>

async function resourceOf(url: string, { metadata }: Challenge, get: Get): Promise<{ resource: string; issuers: string[]; scopes: string[] | null }> {
  const { origin, pathname } = new URL(url)
  const path = pathname.replace(/\/+$/, '')
  const places = metadata === null ? [...new Set([`${origin}/.well-known/oauth-protected-resource${path}`, `${origin}/.well-known/oauth-protected-resource`])] : [metadata]
  for (const place of places) {
    checkAddress(place, url, 'The page on which the server says who signs in to it')
    const said = await get(place, 'the page on which the server says who signs in to it')
    if (said === null) continue
    const { resource } = said
    // a page of another server could send its people here, and their tokens there
    if (typeof resource !== 'string' || !isFor(resource, url)) throw wrong(`The server says that its sign-in is for another address${typeof resource === 'string' ? ` (${hostOf(resource)})` : ''}. So nothing is sent there.`)
    const issuers = textsOf(said.authorization_servers)
    if (issuers.length === 0) throw wrong('The server does not say which service signs in to it.')
    return { resource, issuers, scopes: said.scopes_supported === undefined ? null : textsOf(said.scopes_supported) }
  }
  if (metadata !== null) throw wrong('The server names a page that says who signs in to it, and there is none.')
  // the first servers with a sign-in had no such page, and were their own service
  return { resource: path === '' ? origin : url, issuers: [origin], scopes: null }
}

async function serviceOf(url: string, issuer: string, get: Get): Promise<{ authorizeUrl: string | null; tokenUrl: string; registrationUrl: string | null; said: JsonObject }> {
  checkAddress(issuer, url, 'The service that signs in')
  const { origin, pathname, search } = new URL(issuer)
  if (search !== '') throw wrong('The address of the service that signs in has a question mark in it.')
  const path = pathname.replace(/\/+$/, '')
  const places = [`${origin}/.well-known/oauth-authorization-server${path}`, `${origin}/.well-known/openid-configuration${path}`, ...(path === '' ? [] : [`${origin}${path}/.well-known/openid-configuration`])]
  for (const place of places) {
    const said = await get(place, `the service ${hostOf(issuer)} that signs in`)
    if (said === null) continue
    // not even another way to write it: a page of somebody else could stand at this address
    if (said.issuer !== issuer) throw wrong(`The page of the service ${hostOf(issuer)} belongs to another service, so nothing is sent there.`)
    const endpoint = (name: string): string | null => {
      const value = said[name]
      if (typeof value !== 'string') return null
      checkAddress(value, url, `An address of the service ${hostOf(issuer)}`)
      return value
    }
    const [authorizeUrl, tokenUrl, registrationUrl] = [endpoint('authorization_endpoint'), endpoint('token_endpoint'), endpoint('registration_endpoint')]
    if (tokenUrl === null) throw wrong(`The service ${hostOf(issuer)} does not say where it gives a token.`)
    // without it, somebody who reads the answer of the page on its way could use it
    const hasPkce = textsOf(said.code_challenge_methods_supported).includes('S256')
    return { authorizeUrl: hasPkce ? authorizeUrl : null, tokenUrl, registrationUrl, said }
  }
  throw wrong(`The service ${hostOf(issuer)} has no page that says how it signs in.`)
}

/** One JSON document. Null: there is none at this address. Nobody follows it to another one. */
async function documentAt(fetch: Fetch, address: string, what: string, signal: AbortSignal | undefined): Promise<JsonObject | null> {
  const within = AbortSignal.timeout(WITHIN_MS)
  try {
    const response = await fetch(address, { headers: { accept: 'application/json' }, redirect: 'manual', signal: signal ? AbortSignal.any([signal, within]) : within })
    if (response.status !== 200) {
      await response.body?.cancel()
      if (response.status >= 500 || response.status === 429) throw wrong(`${what} has a problem now (HTTP ${response.status}).`, true)
      return null
    }
    let text = ''
    for await (const part of textOf(response.body, { maxBytes: MOST_BYTES, system: what })) text += part
    const said = readJson(text)
    return isObject(said) ? said : null
  } catch (error) {
    signal?.throwIfAborted()
    const failure = error instanceof CallFailure ? error : networkFailure(error, what)
    throw failure.kind === 'not_sent' ? failure : wrong(failure.message, failure.mayPass)
  }
}

/** The server chooses these addresses. So a server on the internet cannot send this program to one without encryption, such as one of the machine itself. */
function checkAddress(address: string, server: string, what: string): void {
  if (!URL.canParse(address)) throw wrong(`${what} has an address that is none.`)
  const { protocol, username, password, hash } = new URL(address)
  if ((protocol !== 'https:' && protocol !== 'http:') || username !== '' || password !== '' || hash !== '') throw wrong(`${what} has an address that cannot be used (${hostOf(address)}).`)
  const isLocal = new URL(server).protocol === 'http:' && encryptionProblem(server, undefined) === null
  if (protocol === 'http:' && !(isLocal && encryptionProblem(address, undefined) === null)) throw wrong(`${what} has an address without encryption (${hostOf(address)}).`)
}

/** Whether a token for `resource` is one for the server at `url`: the same machine, and the same path or one above it. */
export function isFor(resource: string, url: string): boolean {
  if (!URL.canParse(resource)) return false
  const [named, asked] = [new URL(resource), new URL(url)]
  if (named.origin !== asked.origin || named.hash !== '') return false
  const below = (path: string) => (path.endsWith('/') ? path : `${path}/`)
  return below(asked.pathname).startsWith(below(named.pathname))
}

const textsOf = (value: unknown): string[] => (Array.isArray(value) ? value.filter((one): one is string => typeof one === 'string') : [])

/** For a message: only the name of the machine, because the rest can hold anything. */
export const hostOf = (address: string): string => (URL.canParse(address) ? new URL(address).host : 'an address that is none')

/**
 * The rights to ask for: those that the server wants for the beginning, together with those that were asked for before. Null: none is named,
 * and the service gives what it gives. `toRenew` also asks for the right to renew the access, where the service has one.
 */
export function scopeFor(service: Pick<SignInService, 'scopes' | 'hasOfflineAccess'>, { before = [], toRenew }: { before?: readonly string[]; toRenew: boolean }): string | null {
  const wanted = scopesOf([...before, ...(service.scopes ?? [])].join(' '))
  if (toRenew && service.hasOfflineAccess && !wanted.includes('offline_access')) wanted.push('offline_access')
  return wanted.length === 0 ? null : wanted.join(' ')
}
