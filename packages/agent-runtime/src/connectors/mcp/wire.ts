/** One message to a server and its answer, over Streamable HTTP: the same for both versions of the protocol. */
import { Turns } from '../../clock/index.ts'
import type { Json, JsonObject } from '../../contracts/index.ts'
import type { Fetch } from '../../http/index.ts'
import { CallFailure, networkFailure } from '../failure.ts'
import { readLargeJson, textOf } from '../json.ts'

export interface Message {
  method: string
  params?: JsonObject
  /** Left out for a notification, which has no answer. */
  id?: number
}

export interface RpcError {
  code: number
  data: Json
}

export interface Answer {
  status: number
  headers: Headers
  result: JsonObject | null
  error: RpcError | null
}

export interface Post {
  fetch: Fetch
  url: string
  headers: Record<string, string>
  message: Message
  signal: AbortSignal
  maxBytes: number
  /** How the server is called in a message for a person. */
  system: string
  /** The older version lets a server ask something in the middle of its answer. */
  onRequest?(request: { id: string | number; method: string }): Promise<void>
}

const isObject = (value: unknown): value is JsonObject => typeof value === 'object' && value !== null && !Array.isArray(value)

/** Sends one message. Rejects with a `CallFailure`, or with the reason of `signal`. */
export async function post({ fetch, url, headers, message, signal, maxBytes, system, onRequest }: Post): Promise<Answer> {
  signal.throwIfAborted()
  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: { ...headers, 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
      body: JSON.stringify({ jsonrpc: '2.0', ...message }),
      signal,
      // the secret of the connection is only for this address
      redirect: 'manual',
    })
    const answer: Answer = { status: response.status, headers: response.headers, result: null, error: null }
    const kind = response.headers.get('content-type')?.split(';')[0]!.trim().toLowerCase()
    if (message.id === undefined || (kind !== 'application/json' && kind !== 'text/event-stream')) {
      await response.body?.cancel()
      return answer
    }
    const text = textOf(response.body, { maxBytes, system })
    if (kind === 'application/json') {
      let whole = ''
      for await (const part of text) whole += part
      const said = await readLargeJson(whole, new Turns())
      return { ...answer, ...answerIn(said, message.id, response.ok) }
    }
    for await (const event of eventsOf(text)) {
      const said = await readLargeJson(event, new Turns())
      const found = answerIn(said, message.id, response.ok)
      if (found) return { ...answer, ...found }
      if (isObject(said) && typeof said.method === 'string' && (typeof said.id === 'string' || typeof said.id === 'number')) await onRequest?.({ id: said.id, method: said.method })
    }
    return answer
  } catch (error) {
    if (error instanceof CallFailure) throw error
    signal.throwIfAborted()
    throw networkFailure(error, system)
  }
}

/** The answer to this message, or null. An error without an id belongs to it when the server refused the whole request. */
function answerIn(said: unknown, id: number, isOk: boolean): Pick<Answer, 'result' | 'error'> | null {
  if (!isObject(said) || 'method' in said) return null
  if (said.id === id && isObject(said.result)) return { result: said.result, error: null }
  if (!isObject(said.error) || !(said.id === id || (!isOk && (said.id === null || said.id === undefined)))) return null
  return { result: null, error: { code: typeof said.error.code === 'number' ? said.error.code : 0, data: said.error.data ?? null } }
}

/** The data of each event of a stream. A stream that ends in the middle of an event has not sent it. */
export async function* eventsOf(text: AsyncIterable<string>): AsyncGenerator<string> {
  // a large answer is one line in a thousand parts, so only what is new is looked at
  let begun = ''
  let held = ''
  let data: string[] = []
  for await (const part of text) {
    const all = held + part
    // a carriage return at the end may be the first half of a line break
    held = all.endsWith('\r') ? '\r' : ''
    const lines = (held === '' ? all : all.slice(0, -1)).split(/\r\n|\n|\r/)
    lines[0] = begun + lines[0]!
    begun = lines.pop()!
    for (const line of lines) {
      if (line === '') {
        if (data.length > 0) yield data.join('\n')
        data = []
      } else if (line.startsWith('data:')) data.push(line.slice(line[5] === ' ' ? 6 : 5))
    }
  }
}
