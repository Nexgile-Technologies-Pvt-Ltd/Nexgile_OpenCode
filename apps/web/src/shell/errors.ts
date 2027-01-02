/**
 * Reading the platform client's errors on the shell's pages (WEB-03): a page branches on `code`
 * and `details.reason`, never on the English `message` (PLT-01), and names the `requestId` so a
 * person who reports a problem gives the id that finds the platform-api log line.
 */
import type { PlatformApiError } from '@nexgile/platform-client'
import { isPageRefused } from './address-refusals'
import { isPageLocked } from './key-refusals'

type ErrorLike = Partial<Pick<PlatformApiError, 'status' | 'code' | 'details' | 'requestId' | 'retryAfterSeconds' | 'method' | 'isMaybeOwn'>>

function asError(error: unknown): ErrorLike {
  return error && typeof error === 'object' ? (error as ErrorLike) : {}
}

export function codeOf(error: unknown): string | undefined {
  const code = asError(error).code
  return typeof code === 'string' ? code : undefined
}

export function statusOf(error: unknown): number | undefined {
  const status = asError(error).status
  return typeof status === 'number' ? status : undefined
}

/** `details.reason` (PLT-04 puts the refusal's reason there), or undefined. */
export function reasonOf(error: unknown): string | undefined {
  const reason = (asError(error).details as { reason?: unknown } | undefined)?.reason
  return typeof reason === 'string' ? reason : undefined
}

/** A number in `details` (`max` of `quota_exceeded`), or undefined. */
export function detailNumber(error: unknown, key: string): number | undefined {
  const value = (asError(error).details as Record<string, unknown> | undefined)?.[key]
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

/** A string in `details` (`limit` of `quota_exceeded`), or undefined. */
export function detailString(error: unknown, key: string): string | undefined {
  const value = (asError(error).details as Record<string, unknown> | undefined)?.[key]
  return typeof value === 'string' ? value : undefined
}

/** The texts of a list in the details, such as `waitingFor`; none when it is not a list. */
export function detailStrings(error: unknown, key: string): string[] {
  const value = (asError(error).details as Record<string, unknown> | undefined)?.[key]
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string' && v !== '') : []
}

/** All of the details, as the server sent them; none when there are none. */
export function detailsOf(error: unknown): Record<string, unknown> {
  const details = asError(error).details
  return details && typeof details === 'object' ? (details as Record<string, unknown>) : {}
}

export function requestIdOf(error: unknown): string | undefined {
  const id = asError(error).requestId
  return typeof id === 'string' && id ? id : undefined
}

/**
 * A page asked for something to show, and no server of ours was there to say anything: it restarts, as at each release, or the network
 * is away. What the server itself refuses carries its request id. A reading that took too long is not among them: it may be the slow one.
 */
export function isUnanswered(error: unknown): boolean {
  const { method, code } = asError(error)
  return method === 'GET' && (code === 'unavailable' || code === 'network') && requestIdOf(error) === undefined
}

/** A reading was given up because its answer did not come in time. */
export const tookTooLong = (error: unknown): boolean => asError(error).method === 'GET' && asError(error).code === 'timeout'

/**
 * The service answered that it cannot say it now: its database is busy or away for a moment, or the person's pages asked too often. What is
 * switched off or not set up says a reason, and waiting changes nothing about it.
 */
export function isBusyNow(error: unknown): boolean {
  const { method, code } = asError(error)
  return method === 'GET' && (code === 'rate_limited' || (code === 'unavailable' && requestIdOf(error) !== undefined && reasonOf(error) === undefined))
}

/** Nobody answered a press so that it could be read: the line broke, or the platform restarts. What was asked for may have been done all the same. */
export function wasMaybeDone(error: unknown): boolean {
  const { code, status } = asError(error)
  return code === 'network' || code === 'timeout' || code === 'invalid_response' || (status !== undefined && [502, 503, 504].includes(status) && requestIdOf(error) === undefined)
}

/** What is said to have changed meanwhile may be what the person's own last press did, which nobody answered: no word about somebody else then. */
export const isMaybeOwn = (error: unknown): boolean => asError(error).isMaybeOwn === true
export const MAYBE_OWN = 'web.common.changedMaybeByYou'

/** Why the service itself changes nothing now, whatever was asked (`details.reason` of 503 `unavailable`): its disk is full, or its database can only be read. */
const SERVICE_KEYS: Readonly<Record<string, string>> = { disk_full: 'web.common.noRoom', no_changes: 'web.common.noChanges' }

/** The sentence for that; null for every other refusal. Asked before a page says of its own 503 what it means there, such as a Git host that does not answer. */
export function serviceWords(error: unknown): { key: string } | null {
  const reason = reasonOf(error)
  return codeOf(error) === 'unavailable' && reason && Object.hasOwn(SERVICE_KEYS, reason) ? { key: SERVICE_KEYS[reason]! } : null
}

/** The same, and that the service is busy or starts again: it answered, so nobody has to look at their own connection. */
export const busyWords = (error: unknown): { key: string } | null => serviceWords(error) ?? (codeOf(error) === 'unavailable' ? { key: 'cloud.errors.unavailable' } : null)

/**
 * The service did what was asked, and this page cannot read what it answered (`invalid_response`), mostly because the page was opened before an update
 * (`newer-app.ts`). So nobody may read that it did not work, and do it again.
 */
export function wasDoneUnread(error: unknown): boolean {
  const { code, method, status } = asError(error)
  return code === 'invalid_response' && method !== undefined && method !== 'GET' && status !== undefined && status < 300
}

/**
 * What somebody adds may stand on the list although the page does not show it: nobody answered, or it was refused because it is there already (`taken`,
 * the reason). The list is read again then, so that whoever reads "already on the list" finds it there.
 */
export const mayStandThere = (error: unknown, taken: string): boolean => wasMaybeDone(error) || reasonOf(error) === taken

/** The words for an answer that this page cannot read; null for every other fault. Another try gives the same answer: only a page of today reads it. */
export const unreadWords = (error: unknown): { key: string } | null =>
  (codeOf(error) === 'invalid_response' ? { key: wasDoneUnread(error) ? 'web.common.unexpectedAnswerDone' : 'web.common.unexpectedAnswer' } : null)

/**
 * What is left when a page has no words of its own for a refusal: nobody answered, there were too many at once, the part was turned off while the page was
 * open, or nobody expected this, and support asks for the id.
 */
export function lastWords(error: unknown): { key: string; values?: Record<string, string | number> } {
  const known = serviceWords(error) ?? unreadWords(error)
  if (known) return known
  const code = codeOf(error)
  if (code === 'network' || code === 'timeout') return { key: 'cloud.common.offline' }
  if (code === 'rate_limited' || statusOf(error) === 429) return { key: 'web.common.rateLimited', values: { seconds: retryAfterOf(error) } }
  if (code === 'feature_disabled') return { key: 'web.flags.disabled' }
  const requestId = requestIdOf(error)
  return requestId ? { key: 'web.common.unexpectedWithId', values: { requestId } } : { key: 'web.common.unexpected' }
}

/** A fault that a form has no words of its own for: `words` is what it says then. */
export type Unexpected = { kind: 'unexpected'; words: ReturnType<typeof lastWords> }
export const unexpected = (error: unknown): Unexpected => ({ kind: 'unexpected', words: lastWords(error) })

const canceled = new WeakSet<object>()

/** TRC-9: the person was asked what this refusal asks and chose Cancel (`restricted-ask.ts`): nothing more is said about it. */
export function askedAndCanceled(error: unknown): void {
  if (error && typeof error === 'object') canceled.add(error)
}
export const wasCanceled = (error: unknown): boolean => error !== null && typeof error === 'object' && canceled.has(error)

/** Seconds of `Retry-After` on a 429, at least 1. */
export function retryAfterOf(error: unknown, fallback = 30): number {
  const seconds = asError(error).retryAfterSeconds
  return typeof seconds === 'number' && Number.isFinite(seconds) ? Math.max(1, Math.ceil(seconds)) : fallback
}

/**
 * The fields a `validation_failed` names (`body.slug` → `slug`), from the server's 400 or from the
 * client, which checks every body against the route schema before sending it.
 */
export function invalidFields(error: unknown): string[] {
  return invalidPaths(error).map(path => path.split('.')[0]!)
}

/**
 * The most characters a text may have, when `validation_failed` says that one is too long; undefined for any other fault.
 * Only the schema's own words hold the number: zod's for `.max()`, ours for a limit counted in whole characters.
 */
export function tooLongLimit(error: unknown): number | undefined {
  const limits = issuesOf(error).flatMap(issue => {
    const message = issue && typeof issue === 'object' ? (issue as { message?: unknown }).message : undefined
    const found = typeof message === 'string' ? /(?:to have <=|at most )(\d+) characters/.exec(message) : null
    return found ? [Number(found[1])] : []
  })
  return limits.length > 0 ? Math.min(...limits) : undefined
}

/** What a `validation_failed` says is wrong: a plain list, or `errors` beside the `item` that a change of many items was refused for. */
function issuesOf(error: unknown): unknown[] {
  if (codeOf(error) !== 'validation_failed') return []
  const { details } = asError(error)
  if (Array.isArray(details)) return details
  const { errors } = detailsOf(error)
  return Array.isArray(errors) ? errors : []
}

/** The whole paths of those fields, without `body.`: a change of many items names `set.assigneeId`. */
export function invalidPaths(error: unknown): string[] {
  return issuesOf(error)
    .map(issue => (issue && typeof issue === 'object' ? (issue as { path?: unknown }).path : undefined))
    .filter((path): path is string => typeof path === 'string')
    .map(path => path.replace(/^body\./, ''))
}

/** Why the fields were refused, where the answer names a reason for one. */
export const invalidReasons = (error: unknown): string[] =>
  issuesOf(error).flatMap((issue) => {
    const reason = issue && typeof issue === 'object' ? (issue as { reason?: unknown }).reason : undefined
    return typeof reason === 'string' ? [reason] : []
  })

/**
 * An error the session already handles: a 401 (the tab signs out or signs in again), a 403
 * `org_suspended` (the session is read again and the suspension page shows, OPS-13), a 403
 * `sso_required` (the tab signs in through the organisation's provider, PLT-18), or a 403
 * `legal_not_accepted` (the acceptance screen shows, OPS-14), so the page shows no message of its own. A 403 `address_refused`
 * and a 403 `own_key_refused` too, where the page of the organisation has given way to the one that says so (CTL-4, CTL-9). Also a question that
 * the person has just answered with Cancel (`askedAndCanceled`).
 */
export function isHandledBySession(error: unknown): boolean {
  if (wasCanceled(error)) return true
  const code = codeOf(error)
  if (code === 'address_refused') return isPageRefused()
  if (code === 'own_key_refused') return isPageLocked()
  return code === 'unauthenticated' || code === 'reauth_required' || code === 'org_suspended' || code === 'sso_required' || code === 'legal_not_accepted'
}
