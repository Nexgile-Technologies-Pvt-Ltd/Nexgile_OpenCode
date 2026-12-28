/** From what a system answered over HTTP to what is known about the call. */
import { Turns } from '../../clock/index.ts'
import { type Json, SYSTEM_AWAY, TOO_MANY_CALLS } from '../../contracts/index.ts'
import { LARGE_BYTES, roomForLarge } from '../../engine/large.ts'
import { retryAfterOf } from '../../models/failures.ts'
import { withoutSecrets } from '../../secrets/without.ts'
import { CallFailure, proxyRefused, VERSION_CHANGED } from '../failure.ts'
import { readJson, readLargeJson, textOf } from '../json.ts'

const MOST_BYTES = 10_000_000
/** Of a failure, only its first words are for a person. */
const MOST_FAILURE_BYTES = 100_000
const MOST_WORDS = 300

/** What stands in the way of using this answer, or null when the system says that it did it. */
export async function failureIn(response: Response, system: string, now: Date, secrets: readonly string[]): Promise<CallFailure | null> {
  const { status, headers } = response
  if (status >= 200 && status < 300) return null
  // the person would look for a right in the system, while the company's proxy does not know the address
  const words = (await wordsOf(response, system, secrets)) || (/html/i.test(headers.get('content-type') ?? '') ? ' The answer is a page: a proxy or a firewall on the way may have sent it.' : '')
  return failureOf(status, { system, headers, now, words, said: `(HTTP ${status})` })
}

/** What a status means. `words`: what the system says about it, as `saidBy` gives it. `said`: how a person hears of the status. */
export function failureOf(status: number, { system, headers, now, words, said: http }: { system: string; headers: Headers; now: Date; words: string; said: string }): CallFailure {
  const refused = (code: string, message: string, mayPass = false, waitMs: number | null = null) => new CallFailure('refused', code, message + words, mayPass, waitMs)
  if (status < 400) {
    // these two say that the call was not done here
    if (status === 307 || status === 308) return refused('redirected', `${system} sends the call to another address ${http}. Write the right address into the settings of the connection.`)
    // another one can come from a page that took the call first
    return new CallFailure('unusable', 'redirected', `${system} answers with another address in place of a result ${http}. Often this is a page to sign in.`)
  }
  switch (status) {
    case 401: return refused('sign_in_needed', `${system} does not accept the sign-in of the connection ${http}.`)
    case 403: return refused('not_allowed', `The account of the connection may not do this in ${system} ${http}.`)
    case 404: return refused('not_found', `${system} does not have this ${http}.`)
    // it comes from the way there, not from the system
    case 407: return proxyRefused(headers, system)
    case 412: return refused(VERSION_CHANGED, `The record in ${system} has changed since it was read ${http}.`)
    case 429: return refused(TOO_MANY_CALLS, `${system} takes no more calls for now ${http}.`, true, retryAfterOf(headers, now))
    case 408:
    case 425: return new CallFailure('not_known', 'server_error', `${system} did not wait for the whole call ${http}.`, true)
  }
  if (status < 500) return refused('server_refused', `${system} refused the call ${http}.`)
  if (status === 502 || status === 503 || status === 504) return new CallFailure('not_known', SYSTEM_AWAY, `${system} is away ${http}.${words}`, true, retryAfterOf(headers, now))
  // the same read ends in the same way when a system cannot do it at all
  const mayPass = status !== 501 && status !== 505
  return new CallFailure('not_known', 'server_error', `${system} answered with a failure of its own ${http}.${words}`, mayPass, retryAfterOf(headers, now))
}

export interface Answer {
  /** Undefined: there was nothing in it. */
  value: Json | undefined
  notes: string[]
}

/** The JSON of an answer. A text that is no JSON, such as a page to sign in, is no answer. */
export async function valueIn(response: Response, system: string): Promise<Answer> {
  const { headers, body } = response
  const type = headers.get('content-type') ?? ''
  const charset = /;\s*charset\s*=\s*"?([^\s";]+)/i.exec(type)?.[1]
  let text = ''
  for await (const part of textOf(body, { maxBytes: MOST_BYTES, system, charset })) {
    text += part
    if (text.length >= LARGE_BYTES) roomForLarge()
  }
  if (text.trim() === '') return { value: undefined, notes: [] }
  const value = await readLargeJson(text, new Turns())
  if (value === undefined) throw new CallFailure('unusable', 'bad_answer', `${system} gave an answer that is no JSON${/html/i.test(type) ? ', but a page. Often this is a page to sign in' : ''}.`)
  return { value, notes: text.includes('\uFFFD') ? ['Some signs in the answer could not be read and stand as "\uFFFD".'] : [] }
}

/** What the system says about its refusal, for a person. The gateway looks at it as at everything that comes from outside. */
async function wordsOf(response: Response, system: string, secrets: readonly string[]): Promise<string> {
  let text = ''
  try {
    for await (const part of textOf(response.body, { maxBytes: MOST_FAILURE_BYTES, system })) text += part
  } catch {
    // what is known stands in the first line of the answer already
    return ''
  }
  return saidBy(readJson(text), secrets)
}

/** The words of an answer that says no, as a sentence behind our own; nothing when it has none. */
export function saidBy(value: Json | undefined, secrets: readonly string[]): string {
  // before anything is cut: half of a secret is found by nobody any more
  const said = withoutSecrets(saidIn(value), secrets).replaceAll(/[\s\p{Cc}]+/gu, ' ').trim()
  return said === '' ? '' : ` It says: "${said.length > MOST_WORDS ? `${said.slice(0, MOST_WORDS).toWellFormed()}…` : said}"`
}

/** The names that services use for it, RFC 9457 and OData included. */
function saidIn(value: Json | undefined, depth = 0): string {
  if (typeof value === 'string') return depth === 0 ? '' : value
  if (typeof value !== 'object' || value === null || depth > 3) return ''
  if (Array.isArray(value)) return saidIn(value[0], depth + 1)
  const { message, detail } = value
  // ServiceNow writes "Operation Failed" into the first one, and the reason into the second
  if (typeof message === 'string' && typeof detail === 'string' && message.trim() !== '' && detail.trim() !== '') return detail.includes(message) ? detail : `${message}: ${detail}`
  for (const name of ['message', 'detail', 'error_description', 'value', 'error', 'errors', 'title']) {
    const said = Object.hasOwn(value, name) ? saidIn(value[name], depth + 1) : ''
    if (said !== '') return said
  }
  return ''
}
