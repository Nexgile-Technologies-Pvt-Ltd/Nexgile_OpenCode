/** One signed call to an address outside, in the form of Standard Webhooks (https://www.standardwebhooks.com). It never answers what the other side said, only its number: the words of a stranger belong into no log. */
import type { Fetch } from '../http/index.ts'
import { type InsideRules, wayTo } from '../http/inside.ts'
import type { CallOutcome } from '../store/index.ts'
import { codeOf } from '../telemetry/post.ts'
import { signatureOf } from '../triggers/signature.ts'

/** A receiver takes the call and works afterwards. One that needs longer gets it again. */
export const ANSWER_WITHIN_MS = 20_000
const MOST_WAIT_ASKED_MS = 3_600_000

export interface SignedCall {
  /** `webhook-id`: the same for each try, so that the receiver knows a second one. */
  id: string
  url: URL
  body: string
  /** The newest first. While the receiver changes to a new secret, one signature for each. */
  keys: readonly Uint8Array[]
  /** What the receiver has asked for beside. None of them takes the place of one of ours. */
  headers?: Record<string, string>
}

export interface Answered extends CallOutcome {
  /** Any number from 200 to 299. */
  isTaken: boolean
  /** 410: nobody is there any more, and nobody will be. */
  isGone: boolean
  /** How long the receiver asks to wait. */
  waitMs: number | null
}

export interface SendDeps {
  fetch: Fetch
  inside: InsideRules
  now(): Date
  withinMs?: number
}

export async function sendSigned(deps: SendDeps, { id, url, body, keys, headers }: SignedCall, signal?: AbortSignal): Promise<Answered> {
  const bytes = new TextEncoder().encode(body)
  const timestamp = String(Math.floor(deps.now().getTime() / 1000))
  const signature = keys.map((key) => signatureOf(key, { id, timestamp, body: bytes })).join(' ')
  return await sendOutside(deps, { url, body: bytes, headers: { ...headers, 'webhook-id': id, 'webhook-timestamp': timestamp, 'webhook-signature': signature } }, signal)
}

/** One call with a body as JSON to an address that somebody typed. Whoever has the address may call it, as with the chat programs, so nothing is signed. */
export async function sendOutside({ fetch, inside, withinMs = ANSWER_WITHIN_MS }: Omit<SendDeps, 'now'>, { url, body, headers: more }: { url: URL; body: string | Uint8Array<ArrayBuffer>; headers?: Record<string, string> }, signal?: AbortSignal): Promise<Answered> {
  const began = performance.now()
  const failed = (code: string, status: number | null = null): Answered => ({ status, code, tookMs: Math.round(performance.now() - began), isTaken: false, isGone: status === 410, waitMs: null })
  const way = await wayTo(url, inside)
  if (way.kind === 'closed') return failed(way.why === 'unknown' ? 'no_such_host' : way.why === 'inside' ? 'host_inside' : 'host_never')
  const time = AbortSignal.timeout(withinMs)
  let response: Response
  try {
    response = await fetch(way.url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...more, ...way.init.headers, 'user-agent': 'nexgile-agent-runtime' },
      body,
      // the other end could name a system inside
      redirect: 'manual',
      signal: signal ? AbortSignal.any([signal, time]) : time,
      ...(way.init.tls && { tls: way.init.tls }), ...(way.init.proxy === false && { proxy: false }),
    } as RequestInit)
  } catch (err) {
    signal?.throwIfAborted()
    return failed(time.aborted ? 'timeout' : codeOf(err))
  }
  await response.body?.cancel().catch(() => {})
  const { status, headers } = response
  if (status >= 200 && status < 300) return { ...failed('', status), code: null, isTaken: true }
  const seconds = Number(headers.get('retry-after') ?? Number.NaN)
  return { ...failed(status >= 300 && status < 400 ? 'redirect' : 'answer', status), waitMs: (status === 429 || status === 503) && seconds > 0 ? Math.min(seconds * 1000, MOST_WAIT_ASKED_MS) : null }
}
