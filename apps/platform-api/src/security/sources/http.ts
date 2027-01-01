/** One way to ask a scanner over HTTPS (SCN-3): through `safeFetch`, with its key in a header only, and every refusal as a `SourceTrouble` that says what a person can do. */
import { retryAfterSecondsOf } from '../../modules/git/host-pace.ts'
import { safeFetch, SafeFetchError, type SafeFetchOptions } from '../../http/safe-fetch.ts'
import { SourceTrouble } from './scanner.ts'

/** Rules for the network, and the clock: the ones that a self-managed Git server is called with. */
export interface CallRules {
  fetch: Omit<SafeFetchOptions, 'headers' | 'method' | 'body' | 'out'>
  now: () => number
}

/** Asked to wait without a word for how long. */
const WAIT_SECONDS = 60
const MOST_WAIT_SECONDS = 6 * 3600
export const ANSWER_BYTES = 20 * 1024 * 1024
const TIMEOUT_MS = 30_000

export interface Asked {
  op: string
  url: URL
  headers: Record<string, string>
  method?: 'GET' | 'POST' | 'DELETE'
  /** Sent as JSON, or as the fields of a form. */
  json?: unknown
  jsonType?: string
  form?: Record<string, string>
  /** Statuses whose answer the caller reads itself. */
  takes?: readonly number[]
}

export interface Answered {
  status: number
  headers: Headers
  /** Null for an empty answer. */
  json: unknown
}

export function waitUntil(headers: Headers, now: number): number {
  const seconds = retryAfterSecondsOf(headers.get('retry-after'), now)
  return now + Math.min(MOST_WAIT_SECONDS, Math.max(1, seconds ?? WAIT_SECONDS)) * 1_000
}

export async function ask(rules: CallRules, { op, url, headers, method = 'GET', json, jsonType = 'application/json', form, takes = [] }: Asked): Promise<Answered> {
  const body = form ? new URLSearchParams(form).toString() : json === undefined ? undefined : JSON.stringify(json)
  let res
  try {
    res = await safeFetch(url, {
      out: 'sources',
      timeoutMs: TIMEOUT_MS, maxBytes: ANSWER_BYTES, ...rules.fetch, method,
      headers: { accept: 'application/json', 'user-agent': 'nexgile-platform', ...headers, ...(body === undefined ? {} : { 'content-type': form ? 'application/x-www-form-urlencoded' : jsonType }) },
      ...(body === undefined ? {} : { body }),
    })
  } catch (error) {
    if (!(error instanceof SafeFetchError)) throw error
    if (error.reason === 'timeout' || error.reason === 'network') throw new SourceTrouble('away', op)
    throw new SourceTrouble(error.reason === 'too_large' ? 'odd_answer' : 'address_refused', op)
  }
  const { status } = res
  if (takes.includes(status) || (status >= 200 && status < 300)) {
    const said = res.text()
    if (said.trim() === '') return { status, headers: res.headers, json: null }
    try {
      return { status, headers: res.headers, json: JSON.parse(said) as unknown }
    } catch {
      throw new SourceTrouble('odd_answer', op, null, status)
    }
  }
  if (status === 429) throw new SourceTrouble('wait', op, waitUntil(res.headers, rules.now()), status)
  if (status === 401) throw new SourceTrouble('key_refused', op, null, status)
  if (status === 403) throw new SourceTrouble('no_right', op, null, status)
  if (status === 404 || status === 410) throw new SourceTrouble('not_there', op, null, status)
  if (status === 503 && res.headers.has('retry-after')) throw new SourceTrouble('wait', op, waitUntil(res.headers, rules.now()), status)
  throw new SourceTrouble(status >= 500 ? 'away' : 'odd_answer', op, null, status)
}
