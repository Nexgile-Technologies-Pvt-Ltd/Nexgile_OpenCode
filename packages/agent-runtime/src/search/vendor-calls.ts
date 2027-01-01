/**
 * One request to a model of a vendor over the network of the Runtime, for those that write no text: they make vectors (`vendor-models.ts`), say how
 * well texts answer a question (`vendor-sorting.ts`) or make pictures (`../pictures/vendors.ts`). Whatever goes wrong is a `VectorProblem`, whose
 * words never hold a text or a key.
 */
import { signedForAws } from '../http/aws.ts'
import { whyHeldBack } from '../http/broken.ts'
import type { Fetch } from '../http/index.ts'
import type { ConnectionSettings, ModelChoice } from '../models/settings.ts'
import { GoogleAccessProblem, type GoogleAccess } from '../models/google-access.ts'
import type { AzureTokens } from '../models/azure.ts'
import { addressOf } from '../models/kinds.ts'
import type { RepairOf } from '../models/repair.ts'
import { retryAfterOf } from '../models/failures.ts'
import { SecretMissing, type SecretSource } from '../secrets/local.ts'
import { awsMachine, type AwsIdentity } from '../secrets/aws.ts'
import { SecretUnreadable } from '../secrets/unreadable.ts'
import { VectorProblem, type VectorProblemCode } from './vectors.ts'

export type VendorConnection = Exclude<ConnectionSettings, { kind: 'on-this-machine' | 'anthropic' | 'google-gemini' }>

export interface VendorTools {
  fetch: Fetch
  secrets: SecretSource
  google: GoogleAccess
  azure: AzureTokens
  now(): Date
}

export interface VendorRequest {
  address: string
  headers: Record<string, string>
  /** JSON. */
  body: string
  /** In place of the usual way, for one that signs in by itself. */
  send?: Fetch
  repair?: RepairOf
  /** Whether the vendor says no to what was asked for, by its own rules. Then `refused` is the problem. */
  isRefusal?(status: number, text: string): boolean
}
interface Answered {
  status: number
  headers: Headers
  text: string
}

/** 100 vectors of 3,072 numbers, each written with 25 signs. */
const MOST_ANSWER_BYTES = 40_000_000

export const nameOf = ({ model, knownAs }: Pick<ModelChoice, 'model' | 'knownAs'>): string => (knownAs ?? model).toLowerCase()
export const placeOf = (connection: string, { model }: Pick<ModelChoice, 'model'>): string => `the model "${model}" of the connection "${connection}"`

/** Two servers can have different models under the same name. A vendor has not. */
export function whose(connection: VendorConnection): string {
  return connection.kind === 'openai-compatible' || connection.kind === 'azure-openai' ? new URL(connection.address).host : connection.kind
}

interface Asking {
  /** For the words of a problem. */
  place: string
  tools: VendorTools
  outer: AbortSignal
  withinMs: number
  request(signal: AbortSignal): Promise<VendorRequest>
}

export async function askVendor({ place, tools, outer, withinMs, request }: Asking): Promise<{ answer: unknown; headers: Headers }> {
  const signal = AbortSignal.any([outer, AbortSignal.timeout(withinMs)])
  let answered: Answered
  let asked: VendorRequest
  try {
    asked = await request(signal)
    answered = await sent(asked, asked.send ?? tools.fetch, signal)
  } catch (err) {
    outer.throwIfAborted()
    if (err instanceof VectorProblem) throw err
    if (err instanceof SecretMissing) throw new VectorProblem('not_allowed', err.message)
    if (err instanceof SecretUnreadable) throw new VectorProblem(err.code === 'away' ? 'away' : 'not_allowed', err.message)
    if (err instanceof GoogleAccessProblem) throw new VectorProblem(err.status === null || err.status >= 500 ? 'away' : 'not_allowed', err.message)
    // what the error says can have the address with it, and nothing that anybody could do about it
    throw new VectorProblem('away', whyHeldBack(err, place) ?? `There is no connection to ${place}.`)
  }
  if (answered.status < 200 || answered.status > 299) {
    if (asked.isRefusal?.(answered.status, answered.text)) throw new VectorProblem('refused', `${place[0]!.toUpperCase()}${place.slice(1)} refused the request by its own rules.`)
    const repair = asked.repair?.(answered.status, answered.text) ?? null
    if (repair?.code === 'not_allowed' || repair?.code === 'model_gone' || repair?.code === 'bad_request') throw new VectorProblem(repair.code, repair.message)
    throw refusal(answered, place, tools.now())
  }
  return { answer: parsed(answered.text), headers: answered.headers }
}

async function sent({ address, headers, body }: VendorRequest, send: Fetch, signal: AbortSignal): Promise<Answered> {
  const response = await send(address, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json', 'user-agent': 'nexgile-agent-runtime', ...headers }, body, signal, redirect: 'manual' })
  return { status: response.status, headers: response.headers, text: await textOf(response) }
}

/** The key of a server that speaks like OpenAI, when it has one. */
export async function bearerOf({ key }: Extract<VendorConnection, { kind: 'openai-compatible' }>, tools: VendorTools): Promise<Record<string, string>> {
  return key === 'none' ? {} : { authorization: `Bearer ${await tools.secrets.read(key)}` }
}

/** Makes the requests to one model of Bedrock (`InvokeModel`). */
export function toBedrock(name: string, connection: Extract<VendorConnection, { kind: 'amazon-bedrock' }>, model: string, tools: VendorTools): (value: Record<string, unknown>) => Promise<VendorRequest> {
  const { access, region } = connection
  const address = `${addressOf(connection)}/model/${encodeURIComponent(model)}/invoke`
  const { host, pathname } = new URL(address)
  const machine = access === 'machine' ? awsMachine(region, tools.fetch, `models.connections.${name}.access`) : null
  const keys = async ({ accessKeyId, secretAccessKey, sessionToken }: Exclude<typeof access, 'machine' | { key: unknown }>): Promise<AwsIdentity> => ({
    accessKeyId: await tools.secrets.read(accessKeyId), secretAccessKey: await tools.secrets.read(secretAccessKey), ...(sessionToken && { sessionToken: await tools.secrets.read(sessionToken) }),
  })
  // a key of Bedrock goes into the header; an access key or the role of the machine signs the request
  return async (value) => {
    const body = JSON.stringify(value)
    if (access !== 'machine' && 'key' in access) return { address, body, headers: { authorization: `Bearer ${await tools.secrets.read(access.key)}` } }
    const { host: _, ...headers } = signedForAws({ method: 'POST', host, path: pathname, headers: { 'content-type': 'application/json' }, body }, machine ? await machine() : await keys(access as Parameters<typeof keys>[0]), { service: 'bedrock', region, now: tools.now() })
    return { address, body, headers }
  }
}

async function textOf(response: Response): Promise<string> {
  const pieces: Uint8Array[] = []
  let bytes = 0
  for await (const piece of (response.body ?? []) as unknown as AsyncIterable<Uint8Array>) {
    bytes += piece.byteLength
    if (bytes > MOST_ANSWER_BYTES) throw new VectorProblem('bad_answer', 'The answer is far longer than it should be.')
    pieces.push(piece)
  }
  return Buffer.concat(pieces).toString('utf8')
}

function refusal({ status, headers, text }: Answered, place: string, now: Date): VectorProblem {
  const codes: Array<[boolean, VectorProblemCode, string]> = [
    [status === 401 || status === 403 || status === 407, 'not_allowed', `${place} does not take the key, or the key may not use it.`],
    [status === 404, 'model_gone', `${place} is not there.`],
    [status === 429, 'too_many', `${place} takes no more requests for now.`],
    [status >= 500 || status === 408 || status === 409, 'away', `${place} cannot answer now.`],
  ]
  // only the word that the vendor has for it: its sentence can repeat the text that was sent
  const said = /"(?:code|type|status|__type)"\s*:\s*"([\w.#-]{1,80})"/.exec(text)?.[1]
  const [, code, words] = codes.find(([is]) => is) ?? [true, 'bad_request' as const, `${place} refused the request.`]
  return new VectorProblem(code, `${words[0]!.toUpperCase()}${words.slice(1)} It answered ${status}${said === undefined ? '' : ` (${said})`}.`, retryAfterOf(headers, now))
}

const parsed = (text: string): unknown => {
  try {
    return JSON.parse(text)
  } catch {
    throw new VectorProblem('bad_answer', 'The answer is no JSON.')
  }
}
type Loose = Record<string, unknown>
export const loose = (value: unknown): Loose => (typeof value === 'object' && value !== null ? (value as Loose) : {})
export const listOf = (value: unknown): unknown[] => (Array.isArray(value) ? value : [])
export const countOf = (value: unknown): number | null => (typeof value === 'number' && Number.isInteger(value) && value >= 0 && value < 1e9 ? value : null)
