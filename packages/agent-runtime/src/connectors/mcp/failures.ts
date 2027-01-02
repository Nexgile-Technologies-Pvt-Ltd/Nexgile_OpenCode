/** From what a server answered to what is known about the call. */
import { type AskedBack, ASKS_BACK, SYSTEM_AWAY, TOO_MANY_CALLS } from '../../contracts/index.ts'
import { numberThere, saidNumberThere } from '../../http/number-there.ts'
import { retryAfterOf } from '../../models/failures.ts'
import { CallFailure } from '../failure.ts'
import { type Challenge, challengeOf } from './sign-in/challenge.ts'
import type { Answer } from './wire.ts'

export const HEADER_MISMATCH = -32020
export const CAPABILITY_MISSING = -32021
export const VERSION_NOT_SUPPORTED = -32022
/** The older version says so when a person has to open a page first. */
const PAGE_NEEDED = -32042
/** Parse error, invalid request, unknown method, wrong parameters, resource not found: the server says that it did nothing with it. */
const REFUSALS = new Set([-32700, -32600, -32601, -32602, -32002, HEADER_MISMATCH, VERSION_NOT_SUPPORTED])

export const asksBack = (system: string, kind: 'refused' | 'unusable' = 'refused'): CallFailure => new CallFailure(kind, ASKS_BACK, `${system} asks something back before it answers. Here nobody can answer that, so the call ends.`)

/** The server asks something that a person can answer. The same call is sent once more, with the answers. */
export class AsksBack extends CallFailure {
  constructor(
    system: string,
    readonly asked: AskedBack,
    kind: 'refused' | 'unusable',
  ) {
    super(kind, ASKS_BACK, `${system} asks something back before it answers.`)
  }
}

/** The server wants a sign-in, or another one. `challenge`: where it says who signs in to it. */
export class SignInNeeded extends CallFailure {
  constructor(
    system: string,
    readonly challenge: Challenge,
  ) {
    super('refused', 'sign_in_needed', `${system} does not accept the sign-in of the connection any more. It has to be signed in again.`)
  }
}

/** The account may not do this with the rights that its token has. `wanted`: those that the server names. */
export class RightsMissing extends CallFailure {
  constructor(
    system: string,
    readonly wanted: string[],
    readonly challenge: Challenge,
  ) {
    super('refused', 'not_allowed', `The account of the connection may not do this at ${system}.${wanted.length > 0 ? ` The server wants the right ${wanted.map((one) => `"${one}"`).join(', ')}: an administrator can add it to the connection.` : ''}`)
  }
}

/** The protocol lets a server use the model of whoever calls it, and look into their folders. Neither is given to anybody. */
export const wantsModel = (system: string): CallFailure => new CallFailure('refused', 'wants_model', `${system} wants to use a model or the folders of whoever calls it. Nobody gets that here, so the call ends.`)

/** An error of the protocol that says no to the call. */
export class ServerRefused extends CallFailure {
  constructor(system: string, readonly errorCode: number, mayPass: boolean) {
    super('refused', 'server_refused', `${system} refused the call (error ${errorCode}).`, mayPass)
  }
}
/** Nothing stands at an address: the code of the newer version, and the one that the older versions have for it alone. */
const NOTHING_THERE = new Set([-32602, -32002])
export const nothingThere = (system: string): CallFailure => new CallFailure('refused', 'not_there', `${system} has nothing at this address.`)
export const saysNothingThere = (error: unknown): boolean => error instanceof ServerRefused && NOTHING_THERE.has(error.errorCode)

/** What stands in the way of using this answer, or null when it holds a result. */
export function failureIn({ status, headers, result, error }: Answer, system: string, now = new Date()): CallFailure | null {
  const refused = (code: string, message: string) => new CallFailure('refused', code, message)
  const number = saidNumberThere(numberThere(headers), '')
  if (status === 401) return new SignInNeeded(system, challengeOf(headers))
  if (status === 403) {
    const challenge = challengeOf(headers)
    return new RightsMissing(system, challenge.error === 'insufficient_scope' ? challenge.scopes : [], challenge)
  }
  if (status === 429) return new CallFailure('refused', TOO_MANY_CALLS, `${system} takes no more calls for now.`, true, retryAfterOf(headers, now))
  if (status === 307 || status === 308) return refused('redirected', `${system} sends the call to another address. Write the right address into the settings of the connection.`)
  // another redirect can come from a page that took the call first
  if (status >= 300 && status < 400) return new CallFailure('unusable', 'redirected', `${system} answers with another address in place of a result. Often this is a page to sign in.`)
  if (status === 502 || status === 503 || status === 504) return new CallFailure('not_known', SYSTEM_AWAY, `${system} is away (HTTP ${status}).${number}`, true, retryAfterOf(headers, now))
  if (status >= 500 || status === 408) return new CallFailure('not_known', 'server_error', `${system} answered with a failure of its own (HTTP ${status}).${number}`, true, retryAfterOf(headers, now))
  if (error) {
    if (error.code === CAPABILITY_MISSING && /"(sampling|roots)"/.test(JSON.stringify(error.data))) return wantsModel(system)
    if (error.code === CAPABILITY_MISSING || error.code === PAGE_NEEDED) return asksBack(system)
    if (REFUSALS.has(error.code) || status >= 400) return new ServerRefused(system, error.code, error.code === HEADER_MISMATCH)
    return new CallFailure('not_known', 'server_error', `${system} answered with a failure of its own (error ${error.code}).${number}`, true)
  }
  if (status === 404) return refused('no_server', `There is no MCP server at the address of the connection.`)
  if (status >= 400) return refused('server_refused', `${system} refused the call (HTTP ${status}).${number}`)
  if (!result) return new CallFailure('not_known', 'no_answer', `${system} gave no answer to the call.`, true)
  return null
}
