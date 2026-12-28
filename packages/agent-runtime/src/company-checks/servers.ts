/** The servers of the company that check, as the settings file names them (SAF-7), and one request to one of them. */
import type { Clock } from '../contracts/index.ts'
import { codeOf } from '../telemetry/post.ts'

export interface CheckTarget {
  url: string
  headers: Readonly<Record<string, string>>
  tls: { ca?: string; cert?: string; key?: string }
}

interface Server {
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
export type CheckServer = HttpCheckServer | OpaServer

export type Send = (url: string, init: RequestInit & { tls?: CheckTarget['tls'] }) => Promise<Response>

/** `code`: a word for the log and the operators, never the text of the other side. */
export class NoAnswer extends Error {
  override readonly name = 'NoAnswer'
  constructor(
    readonly code: string,
    /** What is wrong with an answer that came: where, and never what stands there. */
    readonly problem: string | null = null,
  ) {
    super(`The server of the company did not answer as it should: ${code}`)
  }
}

const MOST_REQUEST_BYTES = 4 * 1024 * 1024
const MOST_ANSWER_BYTES = 1024 * 1024
/** Gone in a moment: a server that starts again, or a load balancer in front of two. */
const PASSES: ReadonlySet<string> = new Set(['connection', 'http_502', 'http_503', 'http_504'])
const AGAIN_AFTER_MS = 100

export interface AskParts {
  send: Send
  clock: Pick<Clock, 'now'>
}

/** The text of an answer with the status 200. Throws `NoAnswer`, or the reason of `signal`. `headersNow` is asked before each try. */
export async function askServer({ send }: Pick<AskParts, 'send'>, { target, timeoutMs }: Pick<Server, 'target' | 'timeoutMs'>, { url, body, headersNow, signal }: { url: string; body: string; headersNow?: () => Record<string, string>; signal: AbortSignal }): Promise<string> {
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
        await response.body?.cancel().catch(() => {})
        throw new NoAnswer(`http_${response.status}`)
      }
      return await textOf(response)
    } catch (err) {
      signal.throwIfAborted()
      if (over.aborted) throw new NoAnswer('timeout')
      throw err instanceof NoAnswer ? err : new NoAnswer(codeOf(err))
    }
  }
  try {
    return await once()
  } catch (err) {
    if (!(err instanceof NoAnswer) || !PASSES.has(err.code)) throw err
    await Bun.sleep(AGAIN_AFTER_MS)
    signal.throwIfAborted()
    if (over.aborted) throw err
    return await once()
  }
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
