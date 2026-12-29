/**
 * What the page says after somebody signed in again for an action (WEB-03 step 4): the action was refused and is not
 * done by itself, so without a word they would think that it was. The page they were on waits in `sessionStorage` while
 * they sign in; back on it, `ReauthNotice` says that they have to ask again. Going back in the browser without
 * signing in says nothing. As soon as the same request goes well, the action is done, and the notice goes away by itself (#2087).
 */
import { refusedRequest } from './refused-request'
import { normalisePath } from './router'

export const REAUTH_BACK_KEY = 'nexgile.web.reauth-back'
/** A person who comes back later than this did something else in between. */
export const REAUTH_BACK_MAX_AGE_MS = 15 * 60_000

type StorageLike = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

function storage(): StorageLike | null {
  try {
    return window.sessionStorage
  } catch {
    return null
  }
}

/** Keeps the page the refused action was asked on (`page`: its path and query), and which request it was. */
export function rememberReauth(page: string, store: StorageLike | null = storage(), now = Date.now()): void {
  try {
    store?.setItem(REAUTH_BACK_KEY, JSON.stringify({ path: normalisePath(page), at: now, ...(refusedRequest.last !== null && { refused: refusedRequest.last }) }))
  } catch {
    // Storage refused (a private window's quota): the page says nothing afterwards
  }
}

/** Whether `path` is the page such a sign-in came back to. What is kept goes when it was that page, is broken or too old. */
export function cameBackFromReauth(path: string, store: StorageLike | null = storage(), now = Date.now()): boolean {
  try {
    const raw = store?.getItem(REAUTH_BACK_KEY)
    if (!raw) return false
    const kept = JSON.parse(raw) as { path?: unknown; at?: unknown; refused?: unknown }
    const fresh = typeof kept.at === 'number' && now >= kept.at && now - kept.at <= REAUTH_BACK_MAX_AGE_MS
    // the page where they type the code of their email is not the one they left
    if (fresh && kept.path !== normalisePath(path)) return false
    store?.removeItem(REAUTH_BACK_KEY)
    if (fresh && typeof kept.refused === 'string') refusedRequest.last = kept.refused
    return fresh
  } catch {
    store?.removeItem(REAUTH_BACK_KEY)
    return false
  }
}
