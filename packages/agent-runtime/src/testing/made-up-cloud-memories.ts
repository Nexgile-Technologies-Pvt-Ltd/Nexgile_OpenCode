/**
 * The made-up memory services of three clouds (REM-1), as strict as the real ones: what their documents forbid is refused with the status and the word
 * of the vendor. Read on 30 December 2026:
 * - Amazon Bedrock AgentCore Memory: https://docs.aws.amazon.com/bedrock-agentcore/latest/APIReference
 * - Azure AI Foundry, memory stores (preview): https://learn.microsoft.com/azure/foundry/agents/how-to/memory-usage
 * - Vertex AI Memory Bank: https://aiplatform.googleapis.com/$discovery/rest?version=v1
 *
 * They can do what such a service may do one day: show entries late, change their texts, join them, keep what they were told to delete, or have no
 * room left. Each one signs in whoever asks as its cloud does it, with a role of the machine and with a key.
 */
import { createPublicKey, createVerify, generateKeyPairSync } from 'node:crypto'
import { signedForAws } from '../http/aws.ts'
import type { Fetch } from '../http/index.ts'
import { type Asked, MadeUpService } from './key-services.ts'
import { madeUpSessions, type MadeUpSessions, Refused, refuseUnless } from './made-up-sessions.ts'
import { madeUpMeaning } from './made-up-vectors.ts'

type Json = Record<string, unknown>
const isObject = (value: unknown): value is Json => typeof value === 'object' && value !== null && !Array.isArray(value)


/** What a service does otherwise than somebody would wish. */
export interface MadeUpFaults {
  /** So long nobody sees a new entry. It counts from when the entry came, so 0 shows those that were hidden. */
  showsLateMs: number
  /** So long a new entry opens by its id alone, and is in no list and in nothing that is found. */
  listsLateMs: number
  /** So long it still shows the text of before a correction. */
  changesLateMs: number
  /** So long it still shows what was deleted. Infinity: it only says that it has deleted it. */
  deletesLateMs: number
  /** So long what was deleted stands in its lists, although no id opens it any more. */
  listsDeletedMs: number
  /** It writes this in place of a text. */
  changes: ((text: string) => string) | null
  /** An entry at the same place takes the new one in, and no new one is made. */
  joins: boolean
  /** It answers each question with an empty list. */
  findsNothing: boolean
  /** Its quota is used up: it takes no new entry. */
  isFull: boolean
  /** What a text means to it, as numbers. */
  meaning: (text: string) => Float32Array
  /** The next so many requests are answered with this. */
  next: Array<{ status: number; headers?: Record<string, string> }>
}
export const noFaults = (): MadeUpFaults => ({ showsLateMs: 0, listsLateMs: 0, changesLateMs: 0, deletesLateMs: 0, listsDeletedMs: 0, changes: null, joins: false, findsNothing: false, isFull: false, meaning: madeUpMeaning, next: [] })

export interface KeptThere {
  id: string
  text: string
  /** Its namespace, or its scope. */
  place: string
  metadata: Json
  at: number
  /** From then on nobody sees it any more. */
  endsAt: number | null
  goneAt: number | null
  before: { text: string; until: number } | null
}

/** What stands in one service, and how late it shows it. */
class Kept {
  readonly all = new Map<string, KeptThere>()
  constructor(readonly does: MadeUpFaults, private readonly now: () => number) {}

  add(id: string, { text, place, metadata, endsAt = null }: Pick<KeptThere, 'text' | 'place' | 'metadata'> & { endsAt?: number | null }): KeptThere {
    const { does, now } = this
    const other = does.joins ? [...this.all.values()].find((one) => one.place === place && this.isShown(one)) : undefined
    if (other) {
      other.text = `${other.text} ${text}`
      return other
    }
    const one: KeptThere = { id, text: does.changes?.(text) ?? text, place, metadata, at: now(), endsAt, goneAt: null, before: null }
    this.all.set(id, one)
    return one
  }
  change(one: KeptThere, text: string): void {
    if (this.does.changesLateMs > 0) one.before = { text: this.textOf(one), until: this.now() + this.does.changesLateMs }
    one.text = this.does.changes?.(text) ?? text
  }
  remove(one: KeptThere): void {
    // whoever asks once more changes nothing
    one.goneAt ??= this.now() + this.does.deletesLateMs
    if (one.goneAt + this.does.listsDeletedMs <= this.now()) this.all.delete(one.id)
  }
  /** Null: there is none with this id, or nobody sees it. */
  one(id: string): KeptThere | null {
    const one = this.all.get(id)
    return one && this.isShown(one) ? one : null
  }
  /** The newest first. */
  listed(is: (one: KeptThere) => boolean): KeptThere[] {
    const { does, now } = this
    return [...this.all.values()].filter((one) => (this.isShown(one) || (one.goneAt !== null && one.goneAt + does.listsDeletedMs > now())) && one.at + does.listsLateMs <= now() && is(one)).toSorted((one, other) => other.at - one.at || (one.id < other.id ? 1 : -1))
  }
  /** With how much each one says the same as the question, up to 1. */
  near(is: (one: KeptThere) => boolean, question: string): Array<{ one: KeptThere; likeness: number }> {
    if (this.does.findsNothing) return []
    const { meaning } = this.does
    const asked = meaning(question)
    return this.listed(is).map((one) => ({ one, likeness: meaning(this.textOf(one)).reduce((sum, value, index) => sum + value * asked[index]!, 0) })).toSorted((one, other) => other.likeness - one.likeness)
  }
  textOf = ({ text, before }: KeptThere): string => (before && before.until > this.now() ? before.text : text)
  isShown = ({ at, goneAt, endsAt }: KeptThere): boolean => at + this.does.showsLateMs <= this.now() && (goneAt === null || goneAt > this.now()) && (endsAt === null || endsAt > this.now())
}

export interface MadeUpCloudMemory {
  service: MadeUpService
  does: MadeUpFaults
  kept: Map<string, KeptThere>
  /** What it shows to whoever has the right, as an administrator sees it in the pages of the cloud. */
  shown(space?: string): KeptThere[]
  /** The setting with which an area uses it: with the key, and with the role of the machine. `isDirect`: with the address of this machine, for a program that reaches no cloud. */
  setting(options?: { isMachine?: boolean; isDirect?: boolean }): Json & { place: Json }
  /** The key that belongs to `setting()`. */
  key: string
  /** As the Runtime reaches the outside: every address of the cloud leads here, and every other one is refused. */
  fetch: Fetch
  /** What a machine of the cloud has in its environment. */
  env: Record<string, string>
  /** The tokens of now are taken back, so everybody has to sign in again. */
  takeBack(): void
  /** Its part for conversations. Not each one has it. */
  talks?: MadeUpSessions
}

const page = <T>(all: readonly T[], from: number, size: number): { some: T[]; next: number | null } => ({ some: all.slice(from, from + size), next: from + size < all.length ? from + size : null })
const onlyWith = (body: Json, ...names: string[]): void => {
  const other = Object.keys(body).find((name) => !names.includes(name))
  refuseUnless(other === undefined, 400, 'ValidationException', `Unknown field ${other}`)
}

/** Answers with JSON, and with what it refuses in the way of the cloud. */
function serve(does: MadeUpFaults, answer: (asked: Asked, url: URL, body: Json) => unknown, asError: (refused: { status: number; word: string; message: string }) => { body: unknown; headers?: Record<string, string> }): MadeUpService {
  return new MadeUpService((asked) => {
    const url = new URL(asked.path, 'http://made-up')
    const isSignIn = /token$/.test(url.pathname)
    const fault = isSignIn ? undefined : does.next.shift()
    if (fault) return { ...fault, ...asError({ status: fault.status, word: 'MadeUp', message: 'Made up' }) }
    try {
      const isForm = asked.headers['content-type']?.startsWith('application/x-www-form-urlencoded') ?? false
      const body: unknown = isForm ? Object.fromEntries(new URLSearchParams(asked.body)) : asked.body === '' ? {} : JSON.parse(asked.body)
      refuseUnless(isObject(body), 400, 'ValidationException', 'Not an object')
      return { status: 200, body: answer(asked, url, body as Json) }
    } catch (error) {
      if (error instanceof Refused) return { status: error.status, ...asError({ status: error.status, word: error.word, message: error.message }) }
      throw error
    }
  })
}

const CLOUD_HOSTS = /(\.amazonaws\.com|\.googleapis\.com|\.services\.ai\.azure\.com|^login\.microsoftonline\.com|^metadata\.google\.internal|^169\.254\.169\.254)$/
/** The name that somebody has asked for stands in a header, because a signature of AWS holds it. */
const leadsTo = (service: MadeUpService): Fetch => (input, init = {}) => {
  const url = new URL(input instanceof Request ? input.url : String(input))
  if (url.origin === service.url) return fetch(url, init)
  if (!CLOUD_HOSTS.test(url.hostname)) return Promise.reject(new TypeError(`Nobody leads to ${url.hostname}`))
  const headers = new Headers(init.headers)
  headers.delete('host')
  headers.set('x-made-up-host', url.host)
  return fetch(`${service.url}${url.pathname}${url.search}`, { ...init, headers })
}

// ---------------------------------------------------------------------------------------------------------------------------------- Amazon

const NAMESPACE = /^[a-zA-Z0-9/*][a-zA-Z0-9-_/*]*(?::[a-zA-Z0-9-_/*]+)*[a-zA-Z0-9-_/*]*$/
const METADATA = /^[a-zA-Z0-9\s._:/=+@-]*$/
const AWS_REGION = 'eu-central-1'
const AWS_MEMORY = 'agents-MadeUp0001'

export function madeUpAgentCore({ now = () => Date.now() }: { now?: () => number } = {}): MadeUpCloudMemory {
  const does = noFaults()
  const kept = new Kept(does, now)
  const keys = new Map([['MADEUPKEY', { secretAccessKey: 'made-up/secret+key', sessionToken: undefined as string | undefined }], ['MADEUPROLE', { secretAccessKey: 'made-up-of-the-role', sessionToken: 'made-up-session' }]])
  let last = 0
  const invalid = (is: boolean, message: string): void => refuseUnless(is, 400, 'ValidationException', message)

  /** https://docs.aws.amazon.com/IAM/latest/UserGuide/reference_sigv-create-signed-request.html */
  function whoAsks({ method, headers, body }: Asked, url: URL): void {
    const [, id, region, service, names] = /^AWS4-HMAC-SHA256 Credential=([^/]+)\/\d{8}\/([^/]+)\/([^/]+)\/aws4_request,\s*SignedHeaders=([^,]+),\s*Signature=[0-9a-f]{64}$/.exec(headers.authorization ?? '') ?? []
    refuseUnless(id !== undefined, 403, 'MissingAuthenticationTokenException', 'Missing Authentication Token')
    const known = keys.get(id!)
    refuseUnless(known !== undefined && headers['x-amz-security-token'] === known.sessionToken, 403, 'UnrecognizedClientException', 'The security token included in the request is invalid.')
    refuseUnless(service === 'bedrock-agentcore' && region === AWS_REGION, 403, 'InvalidSignatureException', 'Credential should be scoped to a valid region and service.')
    const time = /^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)Z$/.exec(headers['x-amz-date'] ?? '')
    refuseUnless(time !== null, 403, 'InvalidSignatureException', 'x-amz-date')
    const at = new Date(Date.UTC(+time![1]!, +time![2]! - 1, +time![3]!, +time![4]!, +time![5]!, +time![6]!))
    const own = Object.fromEntries(names!.split(';').filter((name) => !['host', 'x-amz-date', 'x-amz-security-token'].includes(name)).map((name) => [name, headers[name]!]))
    const right = signedForAws({ method, host: headers['x-made-up-host'] ?? headers.host!, path: url.pathname, query: [...url.searchParams], headers: own, body }, { accessKeyId: id!, secretAccessKey: known!.secretAccessKey, ...(known!.sessionToken !== undefined && { sessionToken: known!.sessionToken }) }, { service: service!, region: region!, now: at })
    refuseUnless(right.authorization!.replaceAll(', ', ',') === headers.authorization!.replaceAll(', ', ','), 403, 'InvalidSignatureException', 'The request signature we calculated does not match the signature you provided.')
  }

  function metadataIn(value: unknown): Json {
    if (value === undefined) return {}
    invalid(isObject(value) && Object.keys(value).length <= 20, 'metadata')
    for (const [name, one] of Object.entries(value as Json)) {
      invalid(name.length >= 1 && name.length <= 128 && METADATA.test(name) && isObject(one) && Object.keys(one).length === 1, `metadata.${name}`)
      const { stringValue } = one as Json
      invalid(stringValue === undefined || (typeof stringValue === 'string' && stringValue.length <= 256 && METADATA.test(stringValue)), `metadata.${name}.stringValue`)
    }
    return value as Json
  }
  function textIn(content: unknown): string {
    const text = isObject(content) ? content.text : undefined
    invalid(typeof text === 'string' && text.length >= 1 && text.length <= 16_000, 'content.text must have 1 to 16000 characters')
    return text as string
  }
  function placeIn(namespaces: unknown): string {
    invalid(Array.isArray(namespaces) && namespaces.length === 1, 'namespaces must have at most 1 item')
    return namespaceIn((namespaces as unknown[])[0])
  }
  function namespaceIn(value: unknown): string {
    invalid(typeof value === 'string' && value.length >= 1 && value.length <= 1024 && NAMESPACE.test(value), 'namespace')
    return value as string
  }
  function recordsIn(body: Json): Json[] {
    const { records } = body
    invalid(Array.isArray(records) && records.length >= 1 && records.length <= 100 && records.every(isObject), 'records must have 1 to 100 items')
    return records as Json[]
  }
  function endIn({ recordExpirySpecification: given }: Json): number | null {
    if (given === undefined) return null
    const days = isObject(given) ? given.recordExpiryDurationDays : undefined
    invalid(Number.isInteger(days) && (days as number) >= 31, 'recordExpiryDurationDays must be at least 31')
    // expired records are still shown until a process in the background deletes them, some days later
    return now() + ((days as number) + 3) * 86_400_000
  }
  const shape = (one: KeptThere, score?: number): Json => ({ memoryRecordId: one.id, content: { text: kept.textOf(one) }, memoryStrategyId: 'none', namespaces: [one.place], createdAt: one.at / 1000, timestamp: one.at / 1000, metadata: one.metadata, ...(score !== undefined && { score }) })
  function chosen(body: Json): (one: KeptThere) => boolean {
    const { namespace, namespacePath } = body
    invalid((namespace === undefined) !== (namespacePath === undefined), 'Either namespace or namespacePath is required')
    if (namespace !== undefined) return ({ place }) => place === namespaceIn(namespace)
    const path = namespaceIn(namespacePath).replace(/\/*$/, '/')
    return ({ place }) => `${place}/`.startsWith(path)
  }
  function pageOf<T>(all: readonly T[], { maxResults = 20, nextToken }: Json): { some: T[]; more: Json } {
    invalid(Number.isInteger(maxResults) && (maxResults as number) >= 1 && (maxResults as number) <= 100, 'maxResults')
    invalid(nextToken === undefined || (typeof nextToken === 'string' && /^t-\d+$/.test(nextToken)), 'nextToken')
    const { some, next } = page(all, nextToken === undefined ? 0 : Number((nextToken as string).slice(2)), maxResults as number)
    return { some, more: next === null ? {} : { nextToken: `t-${next}` } }
  }

  const service = serve(does, (asked, url, body) => {
    // the role of a container: https://docs.aws.amazon.com/sdkref/latest/guide/feature-container-credentials.html
    if (url.pathname === '/role') return { AccessKeyId: 'MADEUPROLE', SecretAccessKey: keys.get('MADEUPROLE')!.secretAccessKey, Token: 'made-up-session', Expiration: new Date(Date.now() + 3_600_000).toISOString() }
    whoAsks(asked, url)
    const [, id, path] = /^\/memories\/([^/]+)(\/.*)$/.exec(url.pathname) ?? []
    refuseUnless(id !== undefined, 404, 'UnknownOperationException', 'Unknown operation')
    refuseUnless(decodeURIComponent(id!).replace(/^arn:.*memory\//, '') === AWS_MEMORY, 404, 'ResourceNotFoundException', 'Memory not found')
    const at = `${asked.method} ${path}`
    if (at === 'POST /memoryRecords/batchCreate') {
      onlyWith(body, 'records', 'clientToken', 'recordExpirySpecification')
      const endsAt = endIn(body)
      refuseUnless(!does.isFull, 402, 'ServiceQuotaExceededException', 'You have reached the quota for memory records.')
      const all = recordsIn(body).map((record) => {
        onlyWith(record, 'content', 'namespaces', 'requestIdentifier', 'timestamp', 'memoryStrategyId', 'metadata')
        invalid(typeof record.requestIdentifier === 'string' && /^[a-zA-Z0-9_-]{1,80}$/.test(record.requestIdentifier), 'requestIdentifier')
        invalid(typeof record.timestamp === 'number', 'timestamp')
        const one = kept.add(`mem-${crypto.randomUUID()}-${String(++last).padStart(4, '0')}`.slice(0, 50), { text: textIn(record.content), place: placeIn(record.namespaces), metadata: metadataIn(record.metadata), endsAt })
        return { memoryRecordId: one.id, status: 'SUCCEEDED', requestIdentifier: record.requestIdentifier }
      })
      return { successfulRecords: all, failedRecords: [] }
    }
    if (at === 'POST /memoryRecords/batchUpdate' || at === 'POST /memoryRecords/batchDelete') {
      const isUpdate = path!.endsWith('batchUpdate')
      onlyWith(body, 'records', ...(isUpdate ? ['clientToken', 'recordExpirySpecification'] : []))
      const endsAt = isUpdate ? endIn(body) : null
      const [good, bad]: [Json[], Json[]] = [[], []]
      for (const record of recordsIn(body)) {
        onlyWith(record, 'memoryRecordId', ...(isUpdate ? ['content', 'metadata', 'namespaces', 'sourceNamespaces', 'timestamp', 'memoryStrategyId'] : ['namespace']))
        const { memoryRecordId } = record
        invalid(typeof memoryRecordId === 'string' && /^mem-[a-zA-Z0-9-_]*$/.test(memoryRecordId) && memoryRecordId.length >= 40 && memoryRecordId.length <= 50, 'memoryRecordId')
        const one = kept.one(memoryRecordId as string)
        if (!one) {
          bad.push({ memoryRecordId, status: 'FAILED', errorCode: 404, errorMessage: 'Memory record not found' })
          continue
        }
        if (isUpdate) {
          invalid(typeof record.timestamp === 'number', 'timestamp')
          if (record.content !== undefined) kept.change(one, textIn(record.content))
          if (record.metadata !== undefined) one.metadata = metadataIn(record.metadata)
          if (record.namespaces !== undefined) one.place = placeIn(record.namespaces)
          if (endsAt !== null) one.endsAt = endsAt
        } else kept.remove(one)
        good.push({ memoryRecordId, status: 'SUCCEEDED' })
      }
      return { successfulRecords: good, failedRecords: bad }
    }
    if (at === 'POST /memoryRecords') {
      onlyWith(body, 'maxResults', 'memoryStrategyId', 'metadataFilters', 'namespace', 'namespacePath', 'nextToken')
      const { some, more } = pageOf(kept.listed(chosen(body)), body)
      return { memoryRecordSummaries: some.map((one) => shape(one)), ...more }
    }
    if (at === 'POST /retrieve') {
      onlyWith(body, 'maxResults', 'namespace', 'namespacePath', 'nextToken', 'searchCriteria')
      const { searchCriteria: criteria } = body
      invalid(isObject(criteria), 'searchCriteria')
      const { searchQuery, topK = 10 } = criteria as Json
      invalid(typeof searchQuery === 'string' && searchQuery.length >= 1 && searchQuery.length <= 10_000, 'searchQuery')
      invalid(Number.isInteger(topK) && (topK as number) >= 1 && (topK as number) <= 100, 'topK')
      const { some, more } = pageOf(kept.near(chosen(body), searchQuery as string).slice(0, topK as number), body)
      return { memoryRecordSummaries: some.map(({ one, likeness }) => shape(one, Math.max(0, likeness))), ...more }
    }
    const one = asked.method === 'GET' && path!.startsWith('/memoryRecord/') ? kept.one(decodeURIComponent(path!.slice('/memoryRecord/'.length))) : null
    refuseUnless(one !== null, 404, 'ResourceNotFoundException', 'Resource not found')
    return { memoryRecord: shape(one!) }
  }, ({ word, message }) => ({ body: { message }, headers: { 'x-amzn-errortype': `${word}:http://internal.amazon.com/coral/` } }))

  return {
    service, does, kept: kept.all, key: 'MADEUPKEY:made-up/secret+key', fetch: leadsTo(service),
    shown: (space) => [...kept.all.values()].filter((one) => kept.isShown(one) && (space === undefined || one.place.startsWith(`/${space}/`))).map((one) => ({ ...one, text: kept.textOf(one) })),
    setting: ({ isMachine = false, isDirect = false } = {}) => ({ ...(isDirect && { address: service.url }), place: { region: AWS_REGION, memory: AWS_MEMORY }, signIn: isMachine ? 'machine' : 'key', textsLeaveTheNetwork: true }),
    get env() {
      return { AWS_CONTAINER_CREDENTIALS_FULL_URI: `${service.url}/role`, AWS_EC2_METADATA_DISABLED: 'true' }
    },
    takeBack: () => void keys.set('MADEUPROLE', { secretAccessKey: `made-up-${++last}`, sessionToken: `made-up-session-${last}` }),
  }
}

// -------------------------------------------------------------------------------------------------------------------------------- Microsoft

const AZURE_STORE = 'agents'
const AZURE_CLIENT = { tenant: 'made-up.example', client: '00000000-0000-4000-8000-000000000001', secret: 'made-up-client-secret', podToken: 'made-up-pod-token' }
const AZURE_AUDIENCE = 'https://ai.azure.com'

export function madeUpFoundry({ now = () => Date.now(), scopes: mostScopes = 100, ttlSeconds = 0 }: { now?: () => number; /** So many a store takes. */ scopes?: number; ttlSeconds?: number } = {}): MadeUpCloudMemory {
  const does = noFaults()
  const kept = new Kept(does, now)
  const tokens = new Set<string>()
  /** Those that have ever had an entry, and were not deleted themselves. */
  const scopes = new Set<string>()
  let last = 0
  const invalid = (is: boolean, message: string): void => refuseUnless(is, 400, 'invalid_payload', message)
  const newToken = (isRight: boolean): Json => {
    refuseUnless(isRight, 401, 'invalid_client', 'AADSTS7000215: Invalid client secret')
    const token = `made-up-azure-${++last}`
    tokens.add(token)
    return { access_token: token, expires_in: 3599, expires_on: String(Math.floor(Date.now() / 1000) + 3599), token_type: 'Bearer' }
  }
  const item = (one: KeptThere): Json => ({ memory_id: one.id, updated_at: Math.floor(one.at / 1000), scope: one.place, content: kept.textOf(one), kind: one.metadata.kind })
  const contentIn = (value: unknown): string => {
    invalid(typeof value === 'string' && value !== '', 'content')
    return value as string
  }
  const scopeIn = (value: unknown): string => {
    invalid(typeof value === 'string' && value !== '', 'scope')
    return value as string
  }

  const service = serve(does, ({ method, headers }, url, body) => {
    const audience = url.searchParams.get('resource') ?? ''
    if (url.pathname === '/metadata/identity/oauth2/token') return newToken(headers.metadata === 'true' && audience === AZURE_AUDIENCE && url.searchParams.get('api-version') === '2018-02-01')
    if (url.pathname === '/app/identity/token') return newToken(headers['x-identity-header'] === 'made-up-proof' && audience === AZURE_AUDIENCE)
    if (url.pathname === `/${AZURE_CLIENT.tenant}/oauth2/v2.0/token`) {
      const isPod = body.client_assertion_type === 'urn:ietf:params:oauth:client-assertion-type:jwt-bearer' && body.client_assertion === AZURE_CLIENT.podToken
      return newToken(method === 'POST' && body.client_id === AZURE_CLIENT.client && body.scope === `${AZURE_AUDIENCE}/.default` && (isPod || body.client_secret === AZURE_CLIENT.secret))
    }
    refuseUnless(tokens.has((headers.authorization ?? '').replace(/^Bearer /, '')), 401, 'unauthorized', 'The token is not valid for this resource.')
    refuseUnless(headers['foundry-features'] === 'MemoryStores=V1Preview', 403, 'preview_feature_required', 'This operation requires the following opt-in preview feature: MemoryStores=V1Preview')
    invalid(url.searchParams.get('api-version') === '2025-11-15-preview', 'api-version')
    const [, store, path] = /^\/api\/projects\/agents\/memory_stores\/([^/:]+)([/:].*)?$/.exec(url.pathname) ?? []
    refuseUnless(store === AZURE_STORE, 404, 'not_found', 'Memory store not found')
    const at = `${method} ${path ?? ''}`
    if (at === 'GET ') {
      return { object: 'memory_store', id: 'memstore_made_up', name: store, created_at: 0, updated_at: 0, definition: { kind: 'default', chat_model: 'made-up-chat', embedding_model: 'made-up-vectors', options: { user_profile_enabled: true, chat_summary_enabled: true, default_ttl_seconds: ttlSeconds } } }
    }
    if (at === 'POST /items') {
      onlyWith(body, 'scope', 'content', 'kind')
      invalid(['user_profile', 'chat_summary', 'procedural'].includes(String(body.kind)), 'kind')
      const [scope, content] = [scopeIn(body.scope), contentIn(body.content)]
      refuseUnless(!does.isFull && (scopes.has(scope) || scopes.size < mostScopes), 429, 'quota_exceeded', 'The memory store has reached its quota.')
      scopes.add(scope)
      return item(kept.add(`mem_${crypto.randomUUID().replaceAll('-', '')}`, { text: content, place: scope, metadata: { kind: body.kind } }))
    }
    if (at === 'POST /items:list') {
      onlyWith(body, 'scope')
      const [limit, order, after] = [Number(url.searchParams.get('limit') ?? 20), url.searchParams.get('order') ?? 'desc', url.searchParams.get('after')]
      invalid(Number.isInteger(limit) && limit >= 1 && limit <= 100 && ['asc', 'desc'].includes(order), 'limit or order')
      const scope = scopeIn(body.scope)
      const newest = kept.listed(({ place }) => place === scope)
      const all = order === 'asc' ? newest.toReversed() : newest
      const from = after === null ? 0 : all.findIndex(({ id }) => id === after) + 1
      invalid(after === null || from > 0, 'after')
      const { some, next } = page(all, from, limit)
      return { object: 'list', data: some.map(item), first_id: some[0]?.id, last_id: some.at(-1)?.id, has_more: next !== null }
    }
    if (at === 'POST :search_memories') {
      onlyWith(body, 'scope', 'items', 'previous_search_id', 'options')
      const { items, options = {} } = body
      invalid(Array.isArray(items) && items.length > 0 && isObject(options), 'items or options')
      const text = (items as Json[]).flatMap(({ content }) => (typeof content === 'string' ? [content] : Array.isArray(content) ? content.map((part: Json) => String(part.text)) : [])).join('\n')
      const most = Number((options as Json).max_memories ?? 10)
      invalid(Number.isInteger(most) && most >= 1 && text !== '', 'options.max_memories')
      const scope = scopeIn(body.scope)
      return { search_id: `memsrch_${++last}`, memories: kept.near(({ place }) => place === scope, text).slice(0, most).map(({ one }) => ({ memory_item: item(one) })), usage: { total_tokens: 1 } }
    }
    if (at === 'POST :delete_scope') {
      const scope = scopeIn(body.scope)
      for (const one of kept.all.values()) if (one.place === scope) kept.remove(one)
      scopes.delete(scope)
      return { object: 'memory_store.scope.deleted', name: store, scope, deleted: true }
    }
    const [, id] = /^\/items\/([^/:]+)$/.exec(path ?? '') ?? []
    refuseUnless(id !== undefined, 404, 'not_found', 'Not found')
    const one = kept.one(decodeURIComponent(id!))
    refuseUnless(one !== null, 404, 'not_found', 'Memory item not found')
    if (method === 'GET') return item(one!)
    if (method === 'DELETE') {
      kept.remove(one!)
      return { object: 'memory_store.item.deleted', memory_id: id, deleted: true }
    }
    refuseUnless(method === 'POST', 405, 'method_not_allowed', 'Method not allowed')
    onlyWith(body, 'content')
    kept.change(one!, contentIn(body.content))
    return item(one!)
  }, ({ word, message }) => ({ body: word === 'invalid_client' ? { error: word, error_description: message } : { error: { code: word, message } } }))

  return {
    service, does, kept: kept.all, key: AZURE_CLIENT.secret, fetch: leadsTo(service),
    shown: (space) => [...kept.all.values()].filter((one) => kept.isShown(one) && (space === undefined || one.place.startsWith(`${space}-`))).map((one) => ({ ...one, text: kept.textOf(one).replace(/\n\[nexgile:[^\]]+\]$/, '') })),
    setting: ({ isMachine = false, isDirect = false } = {}) => ({
      address: `${isDirect ? service.url : 'https://acme.services.ai.azure.com'}/api/projects/agents`, place: { store: AZURE_STORE, ...(!isMachine && { tenant: AZURE_CLIENT.tenant, client: AZURE_CLIENT.client }) },
      signIn: isMachine ? 'machine' : 'key', ...(isDirect && !isMachine && { signInAddress: service.url }), textsLeaveTheNetwork: true,
    }),
    get env() {
      return { IDENTITY_ENDPOINT: `${service.url}/app/identity/token`, IDENTITY_HEADER: 'made-up-proof' }
    },
    takeBack: () => tokens.clear(),
  }
}
export { AZURE_CLIENT as MADE_UP_FOUNDRY_CLIENT }

// ----------------------------------------------------------------------------------------------------------------------------------- Google

const GOOGLE = { project: 'made-up-agents', region: 'europe-west4', engine: '1234567890123456789' }

export function madeUpMemoryBank({ now = () => Date.now(), privateKey }: { now?: () => number; /** That of its service account. Without it, it makes one. */ privateKey?: string } = {}): MadeUpCloudMemory & { talks: MadeUpSessions } {
  const does = noFaults()
  const kept = new Kept(does, now)
  const tokens = new Set<string>()
  const ownKey = privateKey ?? generateKeyPairSync('rsa', { modulusLength: 2048, publicKeyEncoding: { type: 'spki', format: 'pem' }, privateKeyEncoding: { type: 'pkcs8', format: 'pem' } }).privateKey
  const publicKey = createPublicKey(ownKey)
  const email = `agents@${GOOGLE.project}.iam.gserviceaccount.com`
  const parent = `projects/${GOOGLE.project}/locations/${GOOGLE.region}/reasoningEngines/${GOOGLE.engine}`
  let last = 0
  const invalid = (is: boolean, message: string): void => refuseUnless(is, 400, 'INVALID_ARGUMENT', message)
  const newToken = (): Json => {
    const token = `made-up-google-${++last}`
    tokens.add(token)
    return { access_token: token, expires_in: 3599, token_type: 'Bearer' }
  }
  const memoryOf = (one: KeptThere): Json => ({ name: `${parent}/memories/${one.id}`, fact: kept.textOf(one), scope: { area: one.place }, metadata: one.metadata, createTime: new Date(one.at).toISOString(), updateTime: new Date(one.at).toISOString(), ...(one.endsAt !== null && { expireTime: new Date(one.endsAt).toISOString() }) })
  /** Every second one is not done at once. */
  const operation = (id: string, response: Json, of = 'memories'): Json => ({ name: `${parent}/${of}/${id}/operations/${++last}`, metadata: {}, ...(last % 2 === 0 ? { done: true, response } : {}) })
  const talks = madeUpSessions({ parent, now, operation: (id, response) => operation(id, response, 'sessions') })

  function bodyIn(body: Json): { fact: string; metadata: Json; endsAt: number | null } {
    onlyWith(body, 'name', 'fact', 'scope', 'metadata', 'expireTime', 'ttl', 'disableMemoryRevisions', 'displayName', 'description', 'topics')
    const { fact, metadata = {}, expireTime } = body
    invalid(typeof fact === 'string' && fact !== '', 'fact')
    invalid(isObject(metadata) && Object.values(metadata).every((one) => isObject(one) && Object.keys(one).length === 1), 'metadata')
    const endsAt = expireTime === undefined ? null : Date.parse(String(expireTime))
    invalid(endsAt === null || endsAt > now(), 'expireTime must be in the future')
    return { fact: fact as string, metadata: metadata as Json, endsAt }
  }
  function chosen({ scope, filterGroups = [] }: Json): (one: KeptThere) => boolean {
    invalid(isObject(scope) && Object.keys(scope).length > 0 && Object.values(scope).every((one) => typeof one === 'string' && !one.includes('*')), 'scope')
    invalid(Array.isArray(filterGroups), 'filterGroups')
    const groups = (filterGroups as Json[]).map(({ filters }) => {
      invalid(Array.isArray(filters), 'filters')
      return (filters as Json[]).map(({ key, value, op = 'EQUAL' }) => {
        invalid(typeof key === 'string' && isObject(value) && typeof value.stringValue === 'string' && op === 'EQUAL', 'filters')
        return [key as string, (value as Json).stringValue] as const
      })
    })
    const isIn = (one: KeptThere): boolean => groups.length === 0 || groups.some((all) => all.every(([key, value]) => (one.metadata[key] as Json | undefined)?.stringValue === value))
    // exactly the same scope, or nothing
    const { area, ...more } = scope as Json
    return (one) => Object.keys(more).length === 0 && one.place === area && isIn(one)
  }

  const service = serve(does, ({ method, headers }, url, body) => {
    if (url.pathname === '/computeMetadata/v1/instance/service-accounts/default/token') {
      refuseUnless(headers['metadata-flavor'] === 'Google', 403, 'PERMISSION_DENIED', 'Metadata-Flavor')
      return newToken()
    }
    if (url.pathname === '/token') {
      const [head, claims, signature] = String(body.assertion).split('.')
      const isRight = body.grant_type === 'urn:ietf:params:oauth:grant-type:jwt-bearer' && createVerify('RSA-SHA256').update(`${head}.${claims}`).verify(publicKey, signature!, 'base64url')
      refuseUnless(isRight && (JSON.parse(Buffer.from(claims!, 'base64url').toString()) as Json).iss === email, 400, 'invalid_grant', 'Invalid JWT Signature.')
      return newToken()
    }
    refuseUnless(tokens.has((headers.authorization ?? '').replace(/^Bearer /, '')), 401, 'UNAUTHENTICATED', 'Request had invalid authentication credentials.')
    const path = url.pathname.replace(/^\/v1\//, '')
    const operationName = /^(.*\/operations\/\d+)(:wait)?$/.exec(path)
    if (operationName) return { name: operationName[1], done: true, response: {} }
    refuseUnless(path.startsWith(`${parent}/`), path.startsWith(`projects/${GOOGLE.project}/`) ? 404 : 403, path.startsWith(`projects/${GOOGLE.project}/`) ? 'NOT_FOUND' : 'PERMISSION_DENIED', 'The ReasoningEngine does not exist.')
    if (path.startsWith(`${parent}/sessions`)) return talks.answer(method, path.slice(parent.length), url.searchParams, body)
    const at = `${method} ${path.slice(parent.length)}`
    if (at === 'GET /memories') return { memories: kept.listed(() => true).slice(0, Number(url.searchParams.get('pageSize') ?? 100)).map(memoryOf) }
    if (at === 'POST /memories') {
      const id = url.searchParams.get('memoryId') ?? `m${++last}`
      invalid(/^[a-z]([a-z0-9-]{0,61}[a-z0-9])?$/.test(id), 'memoryId')
      const { fact, metadata, endsAt } = bodyIn(body)
      invalid(isObject(body.scope) && Object.keys(body.scope).length === 1 && typeof body.scope.area === 'string', 'scope')
      refuseUnless(!does.isFull, 429, 'RESOURCE_EXHAUSTED', 'Quota exceeded.')
      const before = kept.all.get(id)
      refuseUnless(!before || (before.goneAt !== null && before.goneAt <= now()), 409, 'ALREADY_EXISTS', 'The memory already exists.')
      const one = kept.add(id, { text: fact, place: String((body.scope as Json).area), metadata, endsAt })
      return operation(one.id, memoryOf(one))
    }
    if (at === 'POST /memories:retrieve') {
      onlyWith(body, 'scope', 'filterGroups', 'filter', 'memoryTypes', 'similaritySearchParams', 'simpleRetrievalParams')
      const is = chosen(body)
      if (isObject(body.similaritySearchParams)) {
        const { searchQuery, topK = 3 } = body.similaritySearchParams
        invalid(typeof searchQuery === 'string' && searchQuery !== '' && Number.isInteger(topK) && (topK as number) >= 1, 'similaritySearchParams')
        const found = kept.near(is, searchQuery as string).slice(0, Math.min(100, topK as number))
        return found.length === 0 ? {} : { retrievedMemories: found.map(({ one, likeness }) => ({ memory: memoryOf(one), distance: Math.sqrt(Math.max(0, 2 - 2 * likeness)) })) }
      }
      const { pageSize = 3, pageToken } = isObject(body.simpleRetrievalParams) ? body.simpleRetrievalParams : {}
      invalid(Number.isInteger(pageSize) && (pageToken === undefined || typeof pageToken === 'string'), 'simpleRetrievalParams')
      const { some, next } = page(kept.listed(is), Number(pageToken ?? 0), Math.min(100, pageSize as number))
      return some.length === 0 ? {} : { retrievedMemories: some.map((one) => ({ memory: memoryOf(one) })), ...(next !== null && { nextPageToken: String(next) }) }
    }
    const [, id] = /^\/memories\/([^/:]+)$/.exec(path.slice(parent.length)) ?? []
    refuseUnless(id !== undefined, 404, 'NOT_FOUND', 'Not found')
    const one = kept.one(decodeURIComponent(id!))
    refuseUnless(one !== null, 404, 'NOT_FOUND', 'The Memory does not exist.')
    if (method === 'GET') return memoryOf(one!)
    if (method === 'DELETE') {
      kept.remove(one!)
      return operation(one!.id, {})
    }
    refuseUnless(method === 'PATCH' && url.searchParams.get('updateMask') === 'fact,metadata,expireTime', 400, 'INVALID_ARGUMENT', 'updateMask')
    const { fact, metadata, endsAt } = bodyIn(body)
    kept.change(one!, fact)
    Object.assign(one!, { metadata, endsAt })
    return operation(one!.id, memoryOf(one!))
  }, ({ status, word, message }) => ({ body: word === 'invalid_grant' ? { error: word, error_description: message } : { error: { code: status, message, status: word } } }))

  return {
    service, does, talks, kept: kept.all, fetch: leadsTo(service),
    key: JSON.stringify({ type: 'service_account', project_id: GOOGLE.project, private_key_id: 'made-up', private_key: ownKey, client_email: email, token_uri: 'https://oauth2.googleapis.com/token' }),
    shown: (space) => [...kept.all.values()].filter((one) => kept.isShown(one) && (space === undefined || one.place === space)).map((one) => ({ ...one, text: kept.textOf(one) })),
    setting: ({ isMachine = false, isDirect = false } = {}) => ({ ...(isDirect && { address: service.url }), place: { ...GOOGLE }, signIn: isMachine ? 'machine' : 'key', textsLeaveTheNetwork: true }),
    get env() {
      return { GCE_METADATA_HOST: new URL(service.url).host }
    },
    takeBack: () => tokens.clear(),
  }
}

export const MADE_UP_CLOUD_MEMORIES = { agentcore: madeUpAgentCore, azurefoundry: madeUpFoundry, vertex: madeUpMemoryBank } as const
