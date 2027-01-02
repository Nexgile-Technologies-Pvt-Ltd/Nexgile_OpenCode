/** What a route answers when it cannot do what was asked: `{ "error": { "code", "message" } }`, or a page for whoever has opened the address in a browser (error-page.ts). */
import type { BudgetStopTold, OwnBudget } from '@nexgile/agent-runtime/budgets'
import { CheckAway, MeaningsAway } from '@nexgile/agent-runtime/content-checks'
import { asStoreError } from '@nexgile/agent-runtime/engine'
import { LinkedRefused, NotNow } from '@nexgile/agent-runtime/contracts'
import { FileElsewhereOnly, FileLost, FileNotGiven } from '@nexgile/agent-runtime/files'
import { keyNotHere } from '@nexgile/agent-runtime/keys'
import { isLostValue } from '@nexgile/agent-runtime/record'
import { StoreError } from '@nexgile/agent-runtime/store'

/** The status of each code. A program reads the code; the message is for a person. */
export const HTTP_ERRORS = {
  bad_request: 400,
  not_signed_in: 401,
  forbidden: 403,
  not_found: 404,
  method_not_allowed: 405,
  conflict: 409,
  gone: 410,
  too_large: 413,
  wrong_type: 415,
  unprocessable: 422,
  too_many: 429,
  internal: 500,
  unavailable: 503,
} as const
export type HttpErrorCode = keyof typeof HTTP_ERRORS

export class HttpError extends Error {
  override readonly name = 'HttpError'
  constructor(
    readonly code: HttpErrorCode,
    message: string,
    /**
     * `fields`: what is wrong with a request, by the name of its field, for some routes with a word for programs. `reason`: a word for programs that says more than the code, such as `unknown_key`.
     * `budget`: which budget of the area holds it back, with the reason `budget_over`. `say`: for whoever wrote a text that did not get in because it can hurt people.
     */
    readonly more: { fields?: Array<{ field: string; message: string; code?: string }>; headers?: Record<string, string>; reason?: string; budget?: BudgetStopTold; say?: string } = {},
  ) {
    super(message)
  }
}

/**
 * The headers that programs know from other interfaces, about the own budget of whoever asks. The draft of the IETF for "RateLimit" and "RateLimit-Policy" still changes the names in them
 * from version to version (https://datatracker.ietf.org/doc/draft-ietf-httpapi-ratelimit-headers/), so these are the three that libraries read since long.
 */
export const limitHeaders = ({ limit, left, seconds }: Pick<OwnBudget, 'limit' | 'left'> & { seconds: number }): Record<string, string> => ({ 'ratelimit-limit': String(limit), 'ratelimit-remaining': String(left), 'ratelimit-reset': String(seconds) })

/** Time does not open a budget of zero, so nobody has to ask often. */
const CLOSED_SECONDS = 3600
/** What an answer says beside its words when a budget of the area holds something back. A part that is set aside for runs at work can be free again soon. */
export function overBudget(budget: BudgetStopTold): Pick<HttpError['more'], 'budget' | 'headers'> {
  const { own, isHeld, isClosed, seconds, until } = budget
  const wait = isClosed ? CLOSED_SECONDS : isHeld ? 60 : seconds
  return { budget, headers: { 'retry-after': wait === undefined ? new Date(until).toUTCString() : String(wait), ...(own && limitHeaders({ ...own, seconds: wait! })) } }
}

/**
 * Writes down that somebody has used a session or a key. A database that takes no changes for a while, or whose disk is full, can still be read: then the use
 * is not written down, and the request goes on.
 */
export async function noteUse(write: () => Promise<unknown>): Promise<void> {
  try {
    await write()
  } catch (thrown) {
    const err = asStoreError(thrown)
    if (!(err instanceof StoreError && (err.takesNoChanges || err.code === 'full'))) throw thrown
  }
}

/** The reason of an error: bytes of the object store are gone, or are other ones. */
export const VALUE_LOST = 'value_lost'

/** The answer to an error that a route threw. What is not ours is `internal`, without a word of its text. */
export function httpError(thrown: unknown): HttpError {
  if (thrown instanceof HttpError) return thrown
  const err = asStoreError(thrown)
  if (err instanceof StoreError) {
    if (err.takesNoChanges) return new HttpError('unavailable', 'The database of the Runtime takes no changes now, so this was not done, or not to its end. Everything can still be read. Look at what holds, and try again in a moment.', { reason: 'no_changes', headers: { 'retry-after': '5' } })
    const which = err.objectStore === undefined ? 'database' : 'object store'
    // nobody can tell here which of the two it is: whoever waits for a connection behind others that get no answer hears the same as behind others that work
    if (err.code === 'busy') return new HttpError('unavailable', `The Runtime has too much to do now, or its ${which} does not answer. Try again in a moment.`, { headers: { 'retry-after': '5' } })
    if (err.code === 'too_slow') return new HttpError('unavailable', `The ${which} of the Runtime took too long for this. Try again in a moment.`, { headers: { 'retry-after': '5' } })
    if (err.code === 'unreachable' || err.code === 'closed') return new HttpError('unavailable', `The Runtime cannot reach its ${which} now. Try again in a moment.`, { headers: { 'retry-after': '5' } })
    if (err.code === 'login_refused' || err.code === 'certificate_refused') return new HttpError('unavailable', `The database ${err.code === 'login_refused' ? 'refuses the login of the Runtime, as after its password was changed' : 'shows a certificate that the Runtime does not trust'}. Nothing was done now. Try again when an operator has given it the new one.`, { headers: { 'retry-after': '5' } })
    // more than one thing can be written for a request, so this does not say that nothing was
    if (err.code === 'full') return new HttpError('unavailable', `The disk of the ${which} of the Runtime is full, so this was not done, or not to its end. An operator makes room there. Then look at what holds, and do it again.`, { reason: 'disk_full' })
  }
  // only its digest is left, so no second try helps
  if (isLostValue(err)) return new HttpError('internal', 'A part of what the Runtime has kept is not in its object store any more, or was changed there, so this cannot be shown or done. To try it again does not help: whoever runs the Runtime can bring it back from a copy of the object store.', { reason: VALUE_LOST })
  if (err instanceof FileElsewhereOnly) return new HttpError('conflict', `${err.message} Open it where it lies.`, { reason: 'file_elsewhere' })
  if (err instanceof FileNotGiven) return new HttpError('conflict', err.message, { reason: `file_${err.why}` })
  if (err instanceof LinkedRefused) return new HttpError('unavailable', err.message, { reason: 'link_away', headers: { 'retry-after': String(Math.max(1, Math.ceil((err.waitMs ?? 15_000) / 1000))) } })
  if (NotNow.is(err) && err.cause instanceof LinkedRefused) return httpError(err.cause)
  if (err instanceof FileLost) return new HttpError('not_found', 'This file is not there any more as it was given.', { reason: 'file_lost' })
  if (err instanceof CheckAway) return new HttpError('unavailable', `${err.message} Nothing was done. Try again in a moment.`, { headers: { 'retry-after': '15' }, reason: 'check_away' })
  if (err instanceof MeaningsAway) return new HttpError('unavailable', `${err.message} This area does not take a text that nobody has looked at, so nothing was done. Try again in a moment. If it stays so, an operator gives the Runtime more memory.`, { headers: { 'retry-after': '15' }, reason: 'names_not_possible' })
  const key = keyNotHere(err)
  if (key?.isLost) return new HttpError('conflict', `This is encrypted with the key "${key.keyId}" of the Runtime, and nobody has that any more. It cannot be read again.`, { reason: 'key_lost' })
  if (key) return new HttpError('unavailable', `This is encrypted with the key "${key.keyId}", which this program of the Runtime does not have. Nothing was changed. An operator puts the key into its settings ("encryptionKeys").`, { reason: 'key_missing' })
  return new HttpError('internal', 'Something went wrong in the Runtime. The log has the details under this number.')
}
