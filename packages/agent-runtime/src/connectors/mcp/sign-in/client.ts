/**
 * How this program is known at a service that signs in to an MCP server, in the order of the protocol: a client that an administrator has
 * made there; the document of this program at its own address; and, where nothing else is possible, a client that it makes there itself.
 *
 * https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization/client-registration
 */
import { createECDH, createHash, createPrivateKey, hkdfSync, type KeyObject, randomUUID, sign } from 'node:crypto'
import type { JsonObject } from '../../../contracts/index.ts'
import { currentFirst, type RuntimeKeys } from '../../../record/case-keys.ts'
import type { Fetch } from '../../../http/index.ts'
import { isHeaderValue } from '../../access.ts'
import { CallFailure, networkFailure } from '../../failure.ts'
import { readJson, textOf } from '../../json.ts'
import type { Signer } from '../../token-service.ts'
import { isObject } from '../wire.ts'
import { hostOf, type ProofWay, type SignInService } from './discover.ts'

/** How this program calls itself on the page of a service. */
export const CLIENT_NAME = 'Nexgile Agent Runtime'
/** What the program does with its client: a person agrees on a page, or it signs in for itself. */
export type SignInFor = 'person' | 'program'

/** The key with which the program shows that a client is its own, and its public half for others. */
export interface ProgramKey {
  id: string
  private: KeyObject
  public: JsonObject
}

/** The number of points on P-256. A private key is a number below it. */
const ORDER = 0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551n

/**
 * The key comes out of a secret that every copy of the program has already, so all of them show the same one and nobody has to keep another
 * file. HKDF gives nothing away about the secret (RFC 5869).
 */
export function programKey(secret: Uint8Array): ProgramKey {
  // 48 bytes make every number below the order as likely as any other one (FIPS 186-5, A.2.1)
  const number = (BigInt(`0x${Buffer.from(hkdfSync('sha256', secret, new Uint8Array(), 'nexgile-agent-runtime/oauth-client/v1', 48)).toString('hex')}`) % (ORDER - 1n)) + 1n
  const d = Buffer.from(number.toString(16).padStart(64, '0'), 'hex')
  const curve = createECDH('prime256v1')
  curve.setPrivateKey(d)
  // SEC 1: one byte that says "not compressed", and both coordinates
  const point = curve.getPublicKey()
  const { kty, crv, x, y } = { kty: 'EC', crv: 'P-256', x: point.subarray(1, 33).toString('base64url'), y: point.subarray(33).toString('base64url') }
  const key = createPrivateKey({ key: { kty, crv, x, y, d: d.toString('base64url') }, format: 'jwk' })
  // RFC 7638: the fields in this order
  const id = createHash('sha256').update(JSON.stringify({ crv, kty, x, y })).digest('base64url')
  return { id, private: key, public: { kty, crv, x, y, kid: id, alg: 'ES256', use: 'sig' } }
}

/** The keys that belong to the keys of the installation, the current one first. */
export const programKeysOf = (runtime: RuntimeKeys): ProgramKey[] => currentFirst(runtime).map((name) => programKey(runtime.keys.get(name)!))

/** Signs with the key that belongs to the one that encrypts at that moment. Each is worked out once, when it is needed. */
export function programSigner(runtime: RuntimeKeys, now: () => Date): Signer {
  const known = new Map<string, ProgramKey>()
  return ({ clientId, issuer }) => {
    const { current } = runtime
    const key = known.get(current) ?? programKey(runtime.keys.get(current)!)
    known.set(current, key)
    return assertionFor({ clientId, issuer, key, now: now() })
  }
}

/** A statement of the program about itself for this service alone, which holds for a few minutes and once (RFC 7523). */
export function assertionFor({ clientId, issuer, key, now }: { clientId: string; issuer: string; key: ProgramKey; now: Date }): string {
  const at = Math.floor(now.getTime() / 1000)
  const part = (value: JsonObject): string => Buffer.from(JSON.stringify(value)).toString('base64url')
  const text = `${part({ alg: 'ES256', typ: 'JWT', kid: key.id })}.${part({ iss: clientId, sub: clientId, aud: issuer, jti: randomUUID(), iat: at, nbf: at - 30, exp: at + 300 })}`
  return `${text}.${sign('sha256', Buffer.from(text), { key: key.private, dsaEncoding: 'ieee-p1363' }).toString('base64url')}`
}

/** What stands at the address of the program, by which services know it. `address` is that of the document itself. */
export const clientDocument = ({ address, home, redirectUri, keys }: { address: string; home: string; redirectUri: string; keys: readonly ProgramKey[] }): JsonObject => ({
  client_id: address,
  client_name: CLIENT_NAME,
  client_uri: home,
  redirect_uris: [redirectUri],
  grant_types: ['authorization_code', 'refresh_token', 'client_credentials'],
  response_types: ['code'],
  token_endpoint_auth_method: 'private_key_jwt',
  token_endpoint_auth_signing_alg: 'ES256',
  // also those from before a change of the key, for a service that has not read this again yet
  jwks: { keys: keys.map((key) => key.public) },
})

/** Where the client and its proof stand in a question for a token (`client_in` of the settings). */
export type ClientIn = 'header' | 'body' | 'none' | 'signed'

export interface KnownClient {
  clientId: string
  clientIn: ClientIn
  /** What a service gave for a client that the program made itself. */
  secret: string | null
}

/** Which of the three ways is possible, the best one first. */
export function waysToBeKnown(service: SignInService, what: SignInFor, { document, redirectUri }: { document: string | null; redirectUri: string }): Array<'document' | 'registration'> {
  const signs = service.proofs.includes('private_key_jwt')
  // a program that signs in for itself has to prove who it is. For a person it is enough that the answer comes back here
  const byDocument = service.takesDocument && document !== null && (signs || (what === 'person' && service.proofs.includes('none')))
  return [...(byDocument ? ['document' as const] : []), ...(service.registrationUrl !== null && (what === 'program' || URL.canParse(redirectUri)) ? ['registration' as const] : [])]
}

/** The client by its document. Nothing is sent for it: the service reads the document when it needs it. */
export const clientByDocument = (service: SignInService, document: string): KnownClient => ({ clientId: document, clientIn: service.proofs.includes('private_key_jwt') ? 'signed' : 'none', secret: null })

/** The way in which a service wants the secret of a client. RFC 8414: without a word about it, the header. */
export const clientInOf = (service: Pick<SignInService, 'proofs'>, hasSecret: boolean): ClientIn => {
  if (!hasSecret) return 'none'
  return service.proofs.includes('client_secret_basic') || !service.proofs.includes('client_secret_post') ? 'header' : 'body'
}

/** What is written into the settings of the connection (`sign_in`), so that a call asks nobody again who signs in. */
export function signInSettings(service: SignInService, { clientId, clientIn }: Pick<KnownClient, 'clientId' | 'clientIn'>, what: SignInFor, scope: string | null): JsonObject {
  const client = { token_url: service.tokenUrl, client_id: clientId, ...(scope !== null && { scope }), client_in: clientIn, issuer: service.issuer, resource: service.resource }
  if (what === 'program') return { oauth: client }
  if (service.authorizeUrl === null) throw new CallFailure('not_sent', 'sign_in_not_found', `The service ${hostOf(service.issuer)} has no page on which a person can agree safely (PKCE).`)
  return { person: { authorize_url: service.authorizeUrl, ...client, ...(service.tellsIssuer && { tells_issuer: true }) } }
}

const WITHIN_MS = 15_000
const MOST_BYTES = 1_000_000

/** Makes a client at the service (RFC 7591). The service keeps it, so this is done once for a connection. */
export async function register(service: SignInService, what: SignInFor, { fetch, redirectUri, home, scope, signal }: { fetch: Fetch; redirectUri: string; home: string; scope: string | null; signal?: AbortSignal }): Promise<KnownClient> {
  const system = `the service ${hostOf(service.issuer)} that signs in`
  const failed = (message: string, mayPass = false) => new CallFailure('not_sent', 'client_not_made', message, mayPass)
  if (service.registrationUrl === null) throw failed(`${system} takes no program that makes itself known. Somebody has to make a client there.`)
  const wanted: ProofWay[] = what === 'person' ? ['none', 'client_secret_basic', 'client_secret_post'] : ['client_secret_basic', 'client_secret_post']
  const asked: JsonObject = {
    client_name: CLIENT_NAME,
    client_uri: home,
    ...(what === 'person' ? { redirect_uris: [redirectUri], grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'] } : { grant_types: ['client_credentials'], redirect_uris: [], response_types: [] }),
    token_endpoint_auth_method: wanted.find((way) => service.proofs.includes(way)) ?? wanted[0]!,
    application_type: /^http:\/\/(localhost|127\.0\.0\.1|\[::1\])([:/]|$)/.test(redirectUri) ? 'native' : 'web',
    ...(scope !== null && { scope }),
  }
  const within = AbortSignal.timeout(WITHIN_MS)
  let status: number
  let answer: unknown
  try {
    const response = await fetch(service.registrationUrl, { method: 'POST', headers: { accept: 'application/json', 'content-type': 'application/json' }, body: JSON.stringify(asked), redirect: 'manual', signal: signal ? AbortSignal.any([signal, within]) : within })
    ;({ status } = response)
    let text = ''
    for await (const part of textOf(response.body, { maxBytes: MOST_BYTES, system })) text += part
    answer = readJson(text)
  } catch (error) {
    signal?.throwIfAborted()
    const failure = error instanceof CallFailure ? error : networkFailure(error, system)
    throw failure.kind === 'not_sent' ? failure : failed(failure.message, failure.mayPass)
  }
  const said = isObject(answer) ? answer : {}
  if (status !== 200 && status !== 201) {
    const code = typeof said.error === 'string' && /^[a-z_]{1,60}$/.test(said.error) ? `, ${said.error}` : ''
    throw failed(`${system} makes no client for this program (HTTP ${status}${code}). Somebody has to make one there and write it into the connection.`, status === 429 || status >= 500)
  }
  const { client_id: clientId, client_secret: secret, token_endpoint_auth_method: way = asked.token_endpoint_auth_method } = said
  if (typeof clientId !== 'string' || !isHeaderValue(clientId) || (secret !== undefined && secret !== null && (typeof secret !== 'string' || !isHeaderValue(secret)))) throw failed(`${system} gave a client that cannot be used.`)
  const hasSecret = typeof secret === 'string' && way !== 'none'
  if (!hasSecret && what === 'program') throw failed(`${system} gave a client without a secret, and a program needs one.`)
  return { clientId, clientIn: !hasSecret ? 'none' : way === 'client_secret_post' ? 'body' : 'header', secret: hasSecret ? secret : null }
}
