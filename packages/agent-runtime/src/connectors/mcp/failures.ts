/** From what a server answered to what is known about the call. */
import { SYSTEM_AWAY, TOO_MANY_CALLS } from '../../contracts/index.ts'
import { retryAfterOf } from '../../models/failures.ts'
import { CallFailure } from '../failure.ts'
import type { Answer } from './wire.ts'

export const HEADER_MISMATCH = -32020
export const CAPABILITY_MISSING = -32021
export const VERSION_NOT_SUPPORTED = -32022
/** The older version says so when a person has to open a page first. */
const PAGE_NEEDED = -32042
/** Parse error, invalid request, unknown method, wrong parameters, resource not found: the server says that it did nothing with it. */
const REFUSALS = new Set([-32700, -32600, -32601, -32602, -32002, HEADER_MISMATCH, VERSION_NOT_SUPPORTED])

export const asksBack = (system: string, kind: 'refused' | 'unusable' = 'refused'): CallFailure => new CallFailure(kind, 'asks_back', `${system} asks something back before it answers. Here nobody can answer that, so the call ends.`)

/** What stands in the way of using this answer, or null when it holds a result. */
export function failureIn({ status, headers, result, error }: Answer, system: string, now = new Date()): CallFailure | null {
  const refused = (code: string, message: string) => new CallFailure('refused', code, message)
  if (status === 401) return refused('sign_in_needed', `${system} does not accept the sign-in of the connection any more. It has to be signed in again.`)
  if (status === 403) return refused('not_allowed', `The account of the connection may not do this at ${system}.`)
  if (status === 429) return new CallFailure('refused', TOO_MANY_CALLS, `${system} takes no more calls for now.`, true, retryAfterOf(headers, now))
  if (status === 307 || status === 308) return refused('redirected', `${system} sends the call to another address. Write the right address into the settings of the connection.`)
  // another redirect can come from a page that took the call first
  if (status >= 300 && status < 400) return new CallFailure('unusable', 'redirected', `${system} answers with another address in place of a result. Often this is a page to sign in.`)
  if (status === 502 || status === 503 || status === 504) return new CallFailure('not_known', SYSTEM_AWAY, `${system} is away (HTTP ${status}).`, true, retryAfterOf(headers, now))
  if (status >= 500 || status === 408) return new CallFailure('not_known', 'server_error', `${system} answered with a failure of its own (HTTP ${status}).`, true, retryAfterOf(headers, now))
  if (error) {
    if (error.code === CAPABILITY_MISSING || error.code === PAGE_NEEDED) return asksBack(system)
    if (REFUSALS.has(error.code) || status >= 400) return new CallFailure('refused', 'server_refused', `${system} refused the call (error ${error.code}).`, error.code === HEADER_MISMATCH)
    return new CallFailure('not_known', 'server_error', `${system} answered with a failure of its own (error ${error.code}).`, true)
  }
  if (status === 404) return refused('no_server', `There is no MCP server at the address of the connection.`)
  if (status >= 400) return refused('server_refused', `${system} refused the call (HTTP ${status}).`)
  if (!result) return new CallFailure('not_known', 'no_answer', `${system} gave no answer to the call.`, true)
  return null
}
