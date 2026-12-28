/** The servers of the company that check, as the settings file names them (SAF-7), and one request to one of them. */
import type { Clock } from '../contracts/index.ts'
import { codeOf } from '../telemetry/post.ts'
import type { CloudServer } from './clouds/servers.ts'

export interface CheckTarget {
  url: string
  headers: Readonly<Record<string, string>>
  tls: { ca?: string; cert?: string; key?: string }
}

export interface Server {
  id: string
  /** As people and the record call it. */
  name: string
  target: CheckTarget
  timeoutMs: number
}
/** It is asked about texts and values, over the request of `docs/agents/company-checks.md`. */
export interface HttpCheckServer extends Server {
  kind: 'http'
  /** Its requests are signed with this. */
  key: Uint8Array
}
/** An Open Policy Agent, which is asked whether something may be read or changed. */
export interface OpaServer extends Server {
  kind: 'opa'
  /** Of the rule, such as `nexgile/agents/decision`. */
  path: string
}
export type CheckServer = HttpCheckServer | OpaServer | CloudServer

export type Send = (url: string, init: RequestInit & { tls?: CheckTarget['tls'] }) => Promise<Response>

/** `code`: a word for the log and the operators, never the text of the other side. */
export class NoAnswer extends Error {
  override readonly name = 'NoAnswer'
  constructor(
    readonly code: string,
    /** What is wrong with an answer that came: where, and never what stands there. */
    readonly problem: string | null = null,
    /** So long the server wants to be left alone. */
    readonly pauseMs: number | null = null,
  ) {
    super(`The server of the company did not answer as it should: ${code}`)
  }
}

const MOST_REQUEST_BYTES = 4 * 1024 * 1024
const MOST_ANSWER_BYTES = 1024 * 1024
/** Gone in a moment: a server that starts again, a load balancer in front of two, or too many requests in one second. */
const PASSES: ReadonlySet<string> = new Set(['connection', 'http_429', 'http_502', 'http_503', 'http_504'])
const AGAIN_AFTER_MS = 100
const TOO_MANY_AFTER_MS = 1_000

export interface AskParts {
  send: Send
  clock: Pick<Clock, 'now'>
}

export interface Question {
  url: string
  body: string
  /** Asked before each try. */
  headersNow?: () => Record<string, string>
  /** What an answer with another status says about itself, for the operators: a word of the vendor, and never a text. */
  problemOf?: (answer: { headers: Headers; text: string }) => string | null
  signal: AbortSignal
}

/** The text of an answer with the status 200. Throws `NoAnswer`, or the reason of `signal`. */
export async function askServer({ send, clock }: AskParts, { target, timeoutMs }: Pick<Server, 'target' | 'timeoutMs'>, { url, body, headersNow, problemOf, signal }: Question): Promise<string> {
  signal.throwIfAborted()
  if (Buffer.byteLength(body) > MOST_REQUEST_BYTES) throw new NoAnswer('too_large')
  const over = AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)])
  const once = async (): Promise<string> => {
    try {
      const response = await send(url, {
        method: 'POST',
        // a redirect could lead a text of a case anywhere
        redirect: 'manual',
        headers: { ...target.headers, 'content-type': 'application/json', accept: 'application/json', 'user-agent': 'nexgile-agent-runtime', ...headersNow?.() },
        body,
        signal: over,
        ...(Object.keys(target.tls).length > 0 && { tls: target.tls }),
      })
      if (response.status !== 200) {
        const { headers, status } = response
        const problem = problemOf ? problemOf({ headers, text: await textOf(response).catch(() => '') }) : null
        await response.body?.cancel().catch(() => {})
        throw new NoAnswer(`http_${status}`, problem, status === 429 ? (pauseIn(headers, clock.now()) ?? TOO_MANY_AFTER_MS) : null)
      }
      return await textOf(response)
    } catch (err) {
      signal.throwIfAborted()
      if (over.aborted) throw new NoAnswer('timeout')
      throw err instanceof NoAnswer ? err : new NoAnswer(codeOf(err))
    }
  }
  const begun = performance.now()
  try {
    return await once()
  } catch (err) {
    if (!(err instanceof NoAnswer) || !PASSES.has(err.code)) throw err
    const pause = err.pauseMs ?? AGAIN_AFTER_MS
    // whoever waits for the answer waits longer than that already
    if (performance.now() - begun + pause >= timeoutMs) throw err
    await Bun.sleep(pause)
    signal.throwIfAborted()
    if (over.aborted) throw err
    return await once()
  }
}

/** https://www.rfc-editor.org/rfc/rfc9110#field.retry-after */
function pauseIn(headers: Headers, now: Date): number | null {
  const said = headers.get('retry-after')?.trim() ?? ''
  if (/^\d{1,6}$/.test(said)) return Number(said) * 1_000
  const at = Date.parse(said)
  return Number.isNaN(at) ? null : Math.max(0, at - now.getTime())
}

async function textOf(response: Response): Promise<string> {
  const decoder = new TextDecoder('utf-8', { fatal: true })
  let text = ''
  let bytes = 0
  for await (const part of response.body ?? []) {
    bytes += part.byteLength
    if (bytes > MOST_ANSWER_BYTES) throw new NoAnswer('answer_too_large')
    text += decode(() => decoder.decode(part, { stream: true }))
  }
  return text + decode(() => decoder.decode())
}

function decode(read: () => string): string {
  try {
    return read()
  } catch {
    throw new NoAnswer('wrong_answer', 'The answer is no UTF-8.')
  }
}
