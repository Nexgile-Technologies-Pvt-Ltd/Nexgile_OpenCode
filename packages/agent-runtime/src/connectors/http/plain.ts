/**
 * One request as a schedule of the area says it (STP-6, #2174): the method, the path, the headers and the body come whole, and nothing is made of the answer
 * but whether it is the expected one. It goes over the same connection as every other call, with its sign-in, its line and its address: nothing else is ever
 * reached. Each call is one request. Whether another one goes out, the tries of the schedule decide. docs/agents/schedules.md
 */
import { z } from 'zod'
import { type Heard, isHeaderValue, type JsonObject, type ToolCall, type ToolOutcome } from '../../contracts/index.ts'
import { withoutSecrets } from '../../secrets/without.ts'
import { LOOKED_AT_BYTES } from '../../schedules/call.ts'
import { CallFailure, notLetOut } from '../failure.ts'
import { charsetOf, failureOf } from './answer.ts'
import { beginningOf } from './beginning.ts'
import { charactersIn } from './characters.ts'
import { checked, type HttpRequest } from './request.ts'
import type { HttpSettings } from './settings.ts'
import type { OpenSystem, Take } from './way.ts'

/** The operation of such a call. No file of a package can say it. */
export interface PlainCall {
  /** Seconds. */
  within: number
}
const OperationSchema = z.strictObject({ plain: z.strictObject({ within: z.int().min(1).max(300) }), key_sent_as: z.union([z.literal('none'), z.strictObject({ header: z.string() })]).optional() })
const InputSchema = z.object({
  method: z.enum(['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE']), path: z.string(), headers: z.array(z.object({ name: z.string(), value: z.string() })), body: z.string().nullish(), good_from: z.int(), good_to: z.int(), contains: z.string().nullish(),
})
type Input = z.infer<typeof InputSchema>

export const isPlain = (operation: JsonObject): boolean => Object.hasOwn(operation, 'plain')
/** How long the schedule lets it take. Null: this is no such call. */
export const plainWithinMs = (operation: JsonObject): number | null => (isPlain(operation) ? OperationSchema.parse(operation).plain.within * 1000 : null)

const EVERY_STATUS = Array.from({ length: 400 }, (_, at) => at + 200)

function requestOf(way: 'read' | 'write', { method, path, headers: given, body }: Input, { key, operation }: Pick<ToolCall, 'key' | 'operation'>, base: string): HttpRequest {
  // nothing has left. What a rule of the area has put into the place of a value can make an address that is none
  const bad = (message: string) => new CallFailure(way === 'read' ? 'refused' : 'not_sent', 'bad_input', message)
  if ((way === 'read') !== (method === 'GET' || method === 'HEAD')) throw new TypeError(`"${method}" is no ${way}.`)
  const { key_sent_as: sentAs } = OperationSchema.parse(operation)
  const headers = new Headers({ accept: '*/*', 'user-agent': 'Nexgile-Agents' })
  for (const { name, value } of given) {
    if (!isHeaderValue(value)) throw bad(`The header "${name}" has a sign in it that cannot be sent.`)
    headers.set(name, value)
  }
  if (key !== null && typeof sentAs === 'object') {
    if (!isHeaderValue(key)) throw new TypeError('The key has a sign in it that no header can hold.')
    headers.set(sentAs.header, key)
  }
  const text = body ?? null
  if (text !== null && !headers.has('content-type')) headers.set('content-type', isJson(text) ? 'application/json' : 'text/plain; charset=utf-8')
  const front = base.replace(/\/+$/, '')
  if (path === '') return { method, url: new URL(base).href, headers, body: text }
  // a server can decode "%2F" before it looks at the way, and then ".." would climb
  const [place = ''] = path.split(/[?#]/)
  if (!path.startsWith('/') || path.includes('#') || decoded(place).split(/[/\\]/).some((part) => part === '.' || part === '..') || !URL.canParse(front + path)) throw bad('The path is none that can stand behind the address of the connection.')
  return { method, url: checked(front + path, base), headers, body: text }
}

function decoded(text: string): string {
  try {
    return decodeURIComponent(text)
  } catch {
    return text
  }
}
function isJson(text: string): boolean {
  try {
    JSON.parse(text)
    return true
  } catch {
    return false
  }
}

/** `now`: of the connector, by whose clock the call takes its time. */
export async function plainCall(
  way: 'read' | 'write', call: ToolCall, now: () => Date, run: (work: (system: OpenSystem<HttpSettings>) => Promise<ToolOutcome>) => Promise<ToolOutcome>,
): Promise<ToolOutcome> {
  const input = InputSchema.parse(call.input)
  let heard: Heard | undefined
  const outcome = await run((system) => {
    const take: Take<ToolOutcome> = async (response, at, secrets) => {
      const { status } = response
      const read = await firstOf(response)
      const text = textOf(read.bytes, response, read.isCut, system.name)
      heard = { status, tookMs: Math.max(0, now().getTime() - at.getTime()), ...beginningOf(text === null ? null : withoutSecrets(text, secrets), read.isCut) }
      // an answer that never ends is none within its time
      if (read.failed) throw read.failed.error
      const problem = problemOf(response, input, text, system.name, way, now())
      if (problem) throw problem
      return { kind: 'done', output: { status, took_ms: heard.tookMs }, at: at.toISOString(), version: null, more: false, notes: [] }
    }
    return system.send(requestOf(way, input, call, system.settings.url), take, { takesStatus: EVERY_STATUS, hasKey: call.key !== null })
  })
  return { ...asSaid(outcome, call.key !== null), ...(heard && { heard }) }
}

/**
 * Whoever has made the schedule says that the service can get this call twice. So a call without a clear answer needs nobody who looks: it counts as one
 * that did not happen, and the next try goes out with the same key.
 */
function asSaid(outcome: ToolOutcome, isSameTwice: boolean): ToolOutcome {
  if (outcome.kind !== 'not_known' || !isSameTwice) return outcome
  return { kind: 'refused', code: outcome.code, message: `${outcome.message} Nobody can say whether it arrived. The service can get the same call twice, so it may go out again with the same key.` }
}

/** Why this is not the answer that the schedule expects. Its words hold nothing of the answer: only operators see that. */
function problemOf(response: Response, { good_from: from, good_to: to, contains }: Input, text: string | null, system: string, way: 'read' | 'write', now: Date): CallFailure | null {
  const { status, headers } = response
  const isGood = status >= from && status <= to
  if (isGood && (contains == null || (text ?? '').includes(contains))) return null
  // it has done something. Whether it was the right thing, a person has to see
  const unexpected = (message: string) => new CallFailure(way === 'read' ? 'refused' : 'not_known', 'unexpected_answer', message)
  if (isGood) return unexpected(`The answer of ${system} does not have the words that this schedule expects (HTTP ${status}).`)
  if (status < 300) return unexpected(`${system} answered with the status ${status}, and ${from === to ? from : `${from} to ${to}`} is expected.`)
  return notLetOut(response, system) ?? failureOf(status, { system, headers, now, words: '', said: `(HTTP ${status})` })
}

interface First {
  bytes: Uint8Array
  /** The answer goes on, or it broke off. */
  isCut: boolean
  failed?: { error: unknown }
}
/** As much of the answer as is looked at. The rest is not fetched, however large it is. */
async function firstOf({ body }: Response): Promise<First> {
  const chunks: Uint8Array[] = []
  const all = (): Uint8Array => Buffer.concat(chunks).subarray(0, LOOKED_AT_BYTES)
  let bytes = 0
  try {
    if (body !== null) for await (const chunk of body) {
      chunks.push(chunk)
      bytes += chunk.length
      if (bytes > LOOKED_AT_BYTES) return { bytes: all(), isCut: true }
    }
  } catch (error) {
    return { bytes: all(), isCut: true, failed: { error } }
  }
  return { bytes: all(), isCut: false }
}

/** Null: there is nothing in it, or it is no text. */
function textOf(bytes: Uint8Array, { headers }: Response, isPart: boolean, system: string): string | null {
  if (bytes.length === 0) return null
  try {
    const { text } = charactersIn(bytes, { said: charsetOf(headers.get('content-type')), system, isPart })
    return /[\0-\x08\x0e-\x1a]/.test(text) ? null : text
  } catch {
    // a set of signs that nobody here can read
    return null
  }
}
