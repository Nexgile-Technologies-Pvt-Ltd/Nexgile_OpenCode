/**
 * What the made-up services of Google Cloud have in common: who may ask, how it says no, work that goes on after its answer, and how often somebody
 * may ask in a minute. It follows, as read on 30 December 2026:
 *
 *   https://developers.google.com/identity/protocols/oauth2/service-account     the key of a service account, and "sub" for a person
 *   https://google.aip.dev/auth/4117                                             workload identity federation, and acting as a service account
 *   https://docs.cloud.google.com/compute/docs/metadata/overview                 the role of a machine at Google
 *   https://cloud.google.com/apis/design/errors                                  errors
 *   https://google.aip.dev/151                                                   operations
 */
import { createPublicKey, generateKeyPairSync, type KeyObject, randomUUID, verify } from 'node:crypto'
import { type Call, type HttpFake, type Reply, startHttp } from '../fake-warehouses/core.ts'
import { type Fields, isObject, otherThan } from './shelf.ts'

export const PROJECT = 'example-knowledge'
export type Role = 'viewer' | 'editor' | 'owner' | 'none'

/** Who a token speaks for. */
export interface Who {
  account: string
  /** The person in whose name the account asks. */
  as: string | null
  role: Role
}
export interface AskedGoogle {
  method: string
  /** `v1`, `v1beta` or `v1alpha`. */
  version: string
  isUpload: boolean
  /** The rest of the way, cut at each stroke and read. */
  steps: string[]
  /** What stands behind the last ":", such as `search`. */
  verb: string | null
  query: URLSearchParams
  /** As JSON. Null: there is none, or it is something else. */
  body: any
  call: Call
  who: Who
}

const REASONS: Readonly<Record<number, string>> = { 400: 'INVALID_ARGUMENT', 401: 'UNAUTHENTICATED', 403: 'PERMISSION_DENIED', 404: 'NOT_FOUND', 409: 'ALREADY_EXISTS', 412: 'FAILED_PRECONDITION', 429: 'RESOURCE_EXHAUSTED', 500: 'INTERNAL', 503: 'UNAVAILABLE' }
const saysNo = (code: number, message: string, reason?: string): Reply => ({
  status: code, body: { error: { code, message, status: REASONS[code] ?? 'UNKNOWN', ...(reason !== undefined && { details: [{ '@type': 'type.googleapis.com/google.rpc.ErrorInfo', reason, domain: 'googleapis.com' }] }) } },
})
export class GoogleNo extends Error {
  readonly reply: Reply
  constructor(code: number, message: string, reason?: string) {
    super(message)
    this.reply = saysNo(code, message, reason)
  }
}
export const invalid = (message: string): GoogleNo => new GoogleNo(400, message)
/** Only the fields that the documents know, in this and in everything below it that `known` names. */
export function only(value: unknown, known: Readonly<Record<string, unknown>>, at = ''): Fields {
  if (value === undefined || value === null) return {}
  if (!isObject(value)) throw invalid(`Invalid value at '${at || 'the body'}': it has to be an object.`)
  const other = otherThan(value, Object.keys(known))
  if (other !== undefined) throw invalid(`Invalid JSON payload received. Unknown name "${other}"${at === '' ? '' : ` at '${at}'`}: Cannot find field.`)
  for (const [name, inner] of Object.entries(known)) if (isObject(inner) && value[name] !== undefined) for (const one of Array.isArray(value[name]) ? value[name] : [value[name]]) only(one, inner, at === '' ? name : `${at}.${name}`)
  return value
}

export interface KeyFile { type: 'service_account'; project_id: string; private_key_id: string; private_key: string; client_email: string; token_uri: string }
export interface GoogleFake extends HttpFake {
  /** The key file of a service account. Another role: that account has it from now on. */
  keyFile(account?: string, role?: Role): string
  /** For whoever fills it: what a request has to bring. */
  signedIn(account?: string): Record<string, string>
  /** The keys of this account end, and so do its tokens. */
  take(account?: string): void
  /** The file for a machine outside of Google whose own token lies in `tokenFile`, or at an address. With an account, it acts as this one. */
  machineFile(source: { file: string } | { url: string; headers?: Record<string, string>; format?: object }, account?: string): string
  /** What the machine shows for a token. */
  readonly machineToken: string
  /** An administrator of the company allows the account to ask in the name of people, and these are there. */
  allowPeople(...emails: string[]): void
  /** The API is turned on in the project. */
  isTurnedOn: boolean
  /** So many calls of a kind in a minute. */
  quota: Partial<Record<string, number>>
  /** Everybody has to sign in anew. */
  signOut(): void
  /** So many times an operation says that it still goes on. */
  operationsTake: number
}

let pair: { privateKey: string; publicKey: KeyObject } | null = null
/** One key for all of them: it takes a moment to make. */
function keys(): { privateKey: string; publicKey: KeyObject } {
  if (!pair) {
    const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs8', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } })
    pair = { privateKey, publicKey: createPublicKey(privateKey) }
  }
  return pair
}
const USUAL_ACCOUNT = `runtime@${PROJECT}.iam.gserviceaccount.com`
const SCOPE = 'https://www.googleapis.com/auth/cloud-platform'
const AUDIENCE = '//iam.googleapis.com/projects/123456789/locations/global/workloadIdentityPools/company/providers/cluster'

/** What each role has of the rights that somebody can ask for here. `editor`: the one of the service itself, and `owner`: the one of the whole project. */
const RIGHTS: Record<Role, readonly string[]> = {
  none: [], viewer: [],
  get editor() {
    return ['discoveryengine.dataStores.delete', 'discoveryengine.documents.delete', 'discoveryengine.documents.import', 'aiplatform.ragCorpora.delete', 'aiplatform.ragFiles.delete', 'aiplatform.ragFiles.upload']
  },
  get owner() {
    return [...this.editor, 'resourcemanager.projects.setIamPolicy', 'iam.serviceAccountKeys.create', 'compute.instances.create', 'storage.buckets.delete']
  },
}
/** An account asks what it may do in the project itself. */
function heldBy(role: Role, body: unknown): { permissions?: string[] } {
  const { permissions = [], ...others } = (body ?? {}) as { permissions?: string[] }
  if (Object.keys(others).length > 0 || !Array.isArray(permissions) || permissions.length > 100) throw new GoogleNo(400, 'Invalid JSON payload received.')
  for (const one of permissions) if (!RIGHTS.owner.includes(one)) throw new GoogleNo(400, `Permission ${one} is not valid for this resource.`)
  const held = permissions.filter((one) => RIGHTS[role].includes(one))
  return held.length === 0 ? {} : { permissions: held }
}

interface Operation { left: number; end(): Record<string, unknown>; metadata: object; result?: Record<string, unknown> }
const DONE_AFTER_MS = 20

export type Began = (what: () => Reply | Record<string, unknown>) => Reply

/**
 * `answer`: a reply, or a `GoogleNo` that it throws. `began`: work that goes on: its answer is an operation, and somebody has to ask for its end.
 * `kindOf`: what a call counts for in the quota. Null: it counts for nothing.
 */
export async function startGoogle({ port = 0, answer, kindOf = () => null, now = Date.now }: { port?: number; answer(asked: AskedGoogle, began: (place: string, what: () => Record<string, unknown>, metadata?: object) => Reply): Reply | Promise<Reply>; kindOf?(asked: AskedGoogle): string | null; now?(): number }): Promise<GoogleFake> {
  const roles = new Map<string, Role>([[USUAL_ACCOUNT, 'editor']])
  const gone = new Set<string>()
  const people = new Set<string>()
  const tokens = new Map<string, Who & { endsAt: number }>()
  const federated = new Set<string>()
  const operations = new Map<string, Operation>()
  let counted = { minute: 0, kinds: new Map<string, number>() }
  const give = (account: string, as: string | null = null): { access_token: string; expires_in: number; token_type: 'Bearer' } => {
    const token = `ya29.made-up-${randomUUID()}`
    tokens.set(token, { account, as, role: roles.get(account) ?? 'none', endsAt: now() + 3_600_000 })
    return { access_token: token, expires_in: 3_599, token_type: 'Bearer' }
  }
  const refused = (error: string, error_description: string): Reply => ({ status: 400, body: { error, error_description } })

  function signIn(call: Call): Reply | null {
    const form = new URLSearchParams(call.text)
    if (call.method === 'POST' && call.path === '/token') {
      if (form.get('grant_type') !== 'urn:ietf:params:oauth:grant-type:jwt-bearer') return refused('unsupported_grant_type', 'Invalid grant_type')
      const [head = '', body = '', signature = ''] = (form.get('assertion') ?? '').split('.')
      let said: Record<string, unknown>
      try {
        said = JSON.parse(Buffer.from(body, 'base64url').toString()) as Record<string, unknown>
      } catch {
        return refused('invalid_grant', 'Bad Request')
      }
      const { iss, sub, aud, scope, exp } = said
      if (gone.has(String(iss)) || !roles.has(String(iss)) || !verify('RSA-SHA256', Buffer.from(`${head}.${body}`), keys().publicKey, Buffer.from(signature, 'base64url'))) return refused('invalid_grant', 'Invalid JWT Signature.')
      if (aud !== `${fake.url}/token` || Number(exp) * 1_000 < now()) return refused('invalid_grant', 'Invalid JWT: Token must be a short-lived token (60 minutes) and in a reasonable timeframe.')
      if (scope !== SCOPE) return refused('invalid_scope', 'Invalid OAuth scope or ID token audience provided.')
      if (sub === undefined) return { status: 200, body: give(String(iss)) }
      return people.has(String(sub)) ? { status: 200, body: give(String(iss), String(sub)) } : { status: 401, body: { error: 'unauthorized_client', error_description: 'Client is unauthorized to retrieve access tokens using this method, or client not authorized for any of the scopes requested.' } }
    }
    if (call.method === 'POST' && call.path === '/v1/token') {
      const isRight = form.get('grant_type') === 'urn:ietf:params:oauth:grant-type:token-exchange' && form.get('audience') === AUDIENCE && form.get('scope') === SCOPE && form.get('subject_token') === MACHINE_TOKEN && form.get('requested_token_type') === 'urn:ietf:params:oauth:token-type:access_token' && form.get('subject_token_type') === 'urn:ietf:params:oauth:token-type:jwt'
      if (!isRight) return refused('invalid_grant', 'The token is not from the issuer of this pool.')
      const token = give(FEDERATED)
      federated.add(token.access_token)
      return { status: 200, body: { ...token, issued_token_type: 'urn:ietf:params:oauth:token-type:access_token' } }
    }
    const acts = /^\/v1\/projects\/-\/serviceAccounts\/([^/]+):generateAccessToken$/.exec(call.path)
    if (call.method === 'POST' && acts) {
      if (!federated.has((call.headers.authorization ?? '').replace(/^Bearer /, ''))) return saysNo(401, 'Request had invalid authentication credentials.')
      const account = decodeURIComponent(acts[1]!)
      if (!roles.has(account)) return saysNo(403, "Permission 'iam.serviceAccounts.getAccessToken' denied on resource (or it may not exist).", 'IAM_PERMISSION_DENIED')
      return { status: 200, body: { accessToken: give(account).access_token, expireTime: new Date(now() + 3_600_000).toISOString() } }
    }
    if (call.path === '/computeMetadata/v1/instance/service-accounts/default/token') return call.headers['metadata-flavor'] === 'Google' ? { status: 200, body: give(USUAL_ACCOUNT) } : { status: 403, body: 'Missing Metadata-Flavor:Google header.' }
    return null
  }

  function isTooMuch(kind: string | null): boolean {
    const most = kind === null ? undefined : fake.quota[kind]
    if (kind === null || most === undefined) return false
    const minute = Math.floor(now() / 60_000)
    if (counted.minute !== minute) counted = { minute, kinds: new Map() }
    const count = (counted.kinds.get(kind) ?? 0) + 1
    counted.kinds.set(kind, count)
    return count > most
  }

  const http = await startHttp({
    port,
    faultBody: (fault) => (fault === 'token_over' ? saysNo(401, 'Request had invalid authentication credentials. Expected OAuth 2 access token, login cookie or other valid authentication credential.', 'ACCESS_TOKEN_EXPIRED') : saysNo(fault === 'too_many' ? 429 : fault === 'broken' ? 500 : 503, 'ordered')),
    async answer(call) {
      const signed = signIn(call)
      if (signed) return signed
      const who = tokens.get((call.headers.authorization ?? '').replace(/^Bearer /, ''))
      if (!who || who.endsAt < now() || gone.has(who.account)) return saysNo(401, 'Request had invalid authentication credentials. Expected OAuth 2 access token, login cookie or other valid authentication credential.', 'ACCESS_TOKEN_EXPIRED')
      // a file is sent to the same way with one more word before it
      const [, isUpload, version = '', way = ''] = /^\/(upload\/)?([^/]*)\/?(.*)$/.exec(call.path)!
      const rest = way.split('/').map(decodeURIComponent)
      const [last = '', verb = null] = (rest.at(-1) ?? '').split(/:(?=[a-zA-Z]+$)/) as [string, string?]
      let body: unknown = null
      if (/^application\/json/.test(call.headers['content-type'] ?? '') && call.text !== '') {
        try {
          body = JSON.parse(call.text)
        } catch {
          return saysNo(400, 'Invalid JSON payload received.')
        }
      }
      const asked: AskedGoogle = { method: call.method, version, isUpload: isUpload !== undefined, steps: [...rest.slice(0, -1), last], verb, query: call.query, body, call, who }
      try {
        const [projects, project] = asked.steps
        if (projects !== 'projects' || project !== PROJECT || who.role === 'none') throw new GoogleNo(403, `Permission denied on resource project ${project} (or it may not exist).`, 'IAM_PERMISSION_DENIED')
        if (asked.version === 'v3' && asked.steps.length === 2 && verb === 'testIamPermissions') return { status: 200, body: heldBy(who.role, body) }
        if (!fake.isTurnedOn) throw new GoogleNo(403, `The API has not been used in project ${project} before or it is disabled.`, 'SERVICE_DISABLED')
        if (isTooMuch(kindOf(asked))) throw new GoogleNo(429, 'Quota exceeded for quota metric and limit of service.', 'RATE_LIMIT_EXCEEDED')
        const running = asked.steps.indexOf('operations')
        if (running > 0 && call.method === 'GET') {
          const name = asked.steps.join('/')
          const one = operations.get(name)
          if (!one) throw new GoogleNo(404, `Operation ${name} not found.`)
          if (one.left-- > 0) return { status: 200, body: { name, metadata: one.metadata } }
          one.result ??= one.end()
          return { status: 200, body: { name, metadata: one.metadata, done: true, ...one.result } }
        }
        return await answer(asked, (place, what, metadata = {}) => {
          const name = `${place}/operations/op-${randomUUID()}`
          const one: Operation = { left: fake.operationsTake, metadata, end: () => {
            try {
              return { response: what() }
            } catch (error) {
              if (error instanceof GoogleNo) return { error: { code: 3, message: error.message } }
              throw error
            }
          } }
          operations.set(name, one)
          // it goes on whether somebody asks for its end or not
          setTimeout(() => (one.result ??= one.end()), DONE_AFTER_MS * fake.operationsTake)
          return { status: 200, body: { name, metadata } }
        })
      } catch (error) {
        if (error instanceof GoogleNo) return error.reply
        throw error
      }
    },
  })
  const fake: GoogleFake = {
    ...http, isTurnedOn: true, quota: {}, operationsTake: 1, machineToken: MACHINE_TOKEN,
    keyFile(account = USUAL_ACCOUNT, role) {
      if (role !== undefined || !roles.has(account)) roles.set(account, role ?? 'viewer')
      gone.delete(account)
      return JSON.stringify({ type: 'service_account', project_id: PROJECT, private_key_id: 'made-up', private_key: keys().privateKey, client_email: account, token_uri: `${http.url}/token` } satisfies KeyFile)
    },
    signedIn: (account = USUAL_ACCOUNT) => ({ authorization: `Bearer ${give(account).access_token}` }),
    take: (account = USUAL_ACCOUNT) => void gone.add(account),
    machineFile(source, account) {
      roles.set(FEDERATED, 'editor')
      return JSON.stringify({
        type: 'external_account', audience: AUDIENCE, subject_token_type: 'urn:ietf:params:oauth:token-type:jwt', token_url: `${http.url}/v1/token`, credential_source: source,
        ...(account !== undefined && { service_account_impersonation_url: `${http.url}/v1/projects/-/serviceAccounts/${encodeURIComponent(account)}:generateAccessToken` }),
      })
    },
    allowPeople: (...emails) => void emails.forEach((one) => people.add(one)),
    signOut: () => tokens.clear(),
  }
  return fake
}
const MACHINE_TOKEN = 'made-up-token-of-the-cluster'
const FEDERATED = 'principal://iam.googleapis.com/projects/123456789/locations/global/workloadIdentityPools/company/subject/runtime'
