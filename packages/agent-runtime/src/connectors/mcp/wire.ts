/** One message to a server and its answer, over Streamable HTTP: the same for both versions of the protocol. */
import { setTimeout } from 'node:timers/promises'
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
  /** The older version lets a server close a stream before its answer, and give the rest to whoever comes back with the name of the last event. */
  resumes?: boolean
  /** The older version lets a server ask something in the middle of its answer. */
  onRequest?(request: ServerRequest): Promise<void>
}

/** What a server of the older version wants to know from its client. */
export interface ServerRequest {
  id: string | number
  method: string
  params: JsonObject
}

const requestIn = (said: unknown): ServerRequest | null =>
  isObject(said) && typeof said.method === 'string' && (typeof said.id === 'string' || typeof said.id === 'number') ? { id: said.id, method: said.method, params: isObject(said.params) ? said.params : {} } : null

export const isObject = (value: unknown): value is JsonObject => typeof value === 'object' && value !== null && !Array.isArray(value)

/** So often one answer is fetched further, and so long a client waits before it when the server names no time. */
const MOST_RESUMES = 20
const USUAL_WAIT_MS = 1_000
const MOST_WAIT_MS = 15_000

const kindOf = ({ headers }: Response): string | undefined => headers.get('content-type')?.split(';')[0]!.trim().toLowerCase()

/** Sends one message. Rejects with a `CallFailure`, or with the reason of `signal`. */
export async function post({ fetch, url, headers, message, signal, maxBytes, system, resumes = false, onRequest }: Post): Promise<Answer> {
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
    const kind = kindOf(response)
    if (message.id === undefined || (kind !== 'application/json' && kind !== 'text/event-stream')) {
      await response.body?.cancel()
      return answer
    }
    if (kind === 'application/json') {
      let whole = ''
      for await (const part of textOf(response.body, { maxBytes, system })) whole += part
      const said = await readLargeJson(whole, new Turns())
      return { ...answer, ...answerIn(said, message.id, response.ok) }
    }
    let last: string | null = null
    let waitMs = USUAL_WAIT_MS
    let { body } = response
    for (let resumed = 0; ; resumed++) {
      try {
        for await (const { data, id, retry } of eventsOf(textOf(body, { maxBytes, system }))) {
          last = id ?? last
          waitMs = retry ?? waitMs
          if (data === '') continue
          const said = await readLargeJson(data, new Turns())
          const found = answerIn(said, message.id, response.ok)
          if (found) return { ...answer, ...found }
          const asked = requestIn(said)
          if (asked) await onRequest?.(asked)
        }
      } catch (error) {
        // a stream that broke off can still have its rest at the server
        if (!resumes || last === null || resumed === MOST_RESUMES || error instanceof CallFailure || signal.aborted) throw error
      }
      if (!resumes || last === null || resumed === MOST_RESUMES) return answer
      await setTimeout(Math.min(waitMs, MOST_WAIT_MS), undefined, { signal })
      const rest = await fetch(url, { headers: { ...headers, accept: 'text/event-stream', 'last-event-id': last }, signal, redirect: 'manual' })
      if (rest.status !== 200 || kindOf(rest) !== 'text/event-stream') {
        await rest.body?.cancel()
        return answer
      }
      ;({ body } = rest)
    }
  } catch (error) {
    if (error instanceof CallFailure) throw error
    signal.throwIfAborted()
    throw networkFailure(error, system)
  }
}

/**
 * Opens the stream on which a server of the older version says what belongs to no call. Null: it has none. The promise settles when the stream
 * is open; what comes on it goes to `onRequest` until `signal` ends it, or the server does (`ended`).
 */
export async function listen({ fetch, url, headers, signal, maxBytes, system, onRequest }: Omit<Post, 'message' | 'resumes' | 'onRequest'> & { onRequest(request: ServerRequest): Promise<void> }): Promise<{ ended: Promise<void> } | null> {
  const response = await fetch(url, { headers: { ...headers, accept: 'text/event-stream' }, signal, redirect: 'manual' })
  if (response.status !== 200 || kindOf(response) !== 'text/event-stream') {
    await response.body?.cancel()
    return null
  }
  const hear = async (): Promise<void> => {
    for await (const { data } of eventsOf(textOf(response.body, { maxBytes, system }))) {
      const asked = data === '' ? null : requestIn(await readLargeJson(data, new Turns()))
      if (asked) await onRequest(asked)
    }
  }
  return { ended: hear().catch(() => {}) }
}

/** The answer to this message, or null. An error without an id belongs to it when the server refused the whole request. */
function answerIn(said: unknown, id: number, isOk: boolean): Pick<Answer, 'result' | 'error'> | null {
  if (!isObject(said) || 'method' in said) return null
  if (said.id === id && isObject(said.result)) return { result: said.result, error: null }
  if (!isObject(said.error) || !(said.id === id || (!isOk && (said.id === null || said.id === undefined)))) return null
  return { result: null, error: { code: typeof said.error.code === 'number' ? said.error.code : 0, data: said.error.data ?? null } }
}

export interface StreamEvent {
  data: string
  /** With it, the rest of a stream can be asked for. */
  id?: string
  /** How long to wait before that, in milliseconds. */
  retry?: number
}

/** Each event of a stream. A stream that ends in the middle of an event has not sent it. */
export async function* eventsOf(text: AsyncIterable<string>): AsyncGenerator<StreamEvent> {
  // a large answer is one line in a thousand parts, so only what is new is looked at
  let begun = ''
  let held = ''
  let data: string[] = []
  let more: Omit<StreamEvent, 'data'> = {}
  for await (const part of text) {
    const all = held + part
    // a carriage return at the end may be the first half of a line break
    held = all.endsWith('\r') ? '\r' : ''
    const lines = (held === '' ? all : all.slice(0, -1)).split(/\r\n|\n|\r/)
    lines[0] = begun + lines[0]!
    begun = lines.pop()!
    for (const line of lines) {
      if (line === '') {
        if (data.length > 0 || more.id !== undefined || more.retry !== undefined) yield { ...more, data: data.join('\n') }
        data = []
        more = {}
      } else if (line.startsWith('data:')) data.push(line.slice(line[5] === ' ' ? 6 : 5))
      else if (line.startsWith('id:')) more.id = line.slice(3).trim()
      else if (/^retry: ?\d{1,9}$/.test(line)) more.retry = Number(line.slice(6))
    }
  }
}
