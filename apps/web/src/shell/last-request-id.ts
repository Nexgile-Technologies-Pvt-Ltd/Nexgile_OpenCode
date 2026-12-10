/**
 * The last request id the tab got with an error (OPS-09 step 6), for the Help menu's "Report a problem"
 * (`report-problem.ts`). PLT-01 gives every platform-api answer a request id (`X-Request-Id`, and `requestId` in an
 * error's body); support finds the answer's log line with it. Two places keep it:
 *
 * - the platform client's error handler (`platform.ts`), for every answer of 400 or more except a 401 (the session
 *   handles a 401: the tab signs out or signs in again, so nothing went wrong on the page);
 * - WEB-01's `ErrorScreen`, with the id it shows.
 *
 * Kept for the tab: in memory, and in the tab's `sessionStorage` when there is one, so a person who reloads after an
 * error still reports that error's id. Closing the tab forgets it. Only the id: never the address, the answer's body or
 * anything the person typed. A value that is not a string, is blank or is longer than 128 characters is not kept
 * (PLT-01's ids are at most 64). The id is kept as it came: `report-problem.ts` encodes it.
 */

/** The `sessionStorage` key. */
export const LAST_REQUEST_ID_KEY = 'nexgile.web.lastRequestId'
/** Longer values are not request ids. */
export const MAX_REQUEST_ID_LENGTH = 128

let last: string | null = null

function storage(): Storage | null {
  try {
    return typeof sessionStorage === 'undefined' ? null : sessionStorage
  } catch {
    // A browser that refuses storage (a sandboxed frame) throws on access
    return null
  }
}

function usable(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const id = value.trim()
  return id && id.length <= MAX_REQUEST_ID_LENGTH ? id : null
}

/** Keeps `id` as the tab's last request id, when it is one. */
export function rememberRequestId(id: unknown): void {
  const value = usable(id)
  if (!value) return
  last = value
  try {
    storage()?.setItem(LAST_REQUEST_ID_KEY, value)
  } catch {
    // Full or refused: the tab still has it in memory
  }
}

/** The tab's last request id, or null. */
export function lastRequestId(): string | null {
  if (last) return last
  try {
    return usable(storage()?.getItem(LAST_REQUEST_ID_KEY))
  } catch {
    return null
  }
}

/** Forgets it (tests). */
export function forgetRequestId(): void {
  last = null
  try {
    storage()?.removeItem(LAST_REQUEST_ID_KEY)
  } catch {
    // Nothing kept
  }
}
