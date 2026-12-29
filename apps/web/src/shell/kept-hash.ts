/**
 * The place in a document, over a sign-in (QAL, #1865). Somebody sends the link of a requirement (`…/requirements#2.1`), and whoever opens it is
 * signed out: `returnTo` never has the part behind `#`, which can hold a token, so they came to the top of a long document. The place waits
 * in this tab instead (`sessionStorage`), and only when it is one: what looks like a token or a code (`#code=…`) is not kept.
 */
import { safeReturnTo } from './return-to'

export const KEPT_HASH_KEY = 'nexgile.web.kept-hash'
/** Whoever comes back later than this did something else in between. */
export const KEPT_HASH_MAX_AGE_MS = 60 * 60_000
const HASH_MAX = 1_000

type StorageLike = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

function storage(): StorageLike | null {
  try {
    return window.sessionStorage
  } catch {
    return null
  }
}

/** Keeps the place that `hash` names on the page `returnTo` (its path and query), or forgets the last one when there is none. */
export function keepHash(returnTo: string, hash: string, store: StorageLike | null = storage(), now = Date.now()): void {
  try {
    if (hash.length < 2 || hash.length > HASH_MAX || hash.includes('=') || !returnTo.startsWith('/o/') && !returnTo.startsWith('/shared/')) store?.removeItem(KEPT_HASH_KEY)
    else store?.setItem(KEPT_HASH_KEY, JSON.stringify({ to: returnTo, hash, at: now }))
  } catch {
    // Storage refused: the page opens at its top
  }
}

/** `path` with the place that was kept for it. It is given once: a later visit of the same page begins at its top. */
export function withKeptHash(path: string, store: StorageLike | null = storage(), now = Date.now()): string {
  try {
    const raw = store?.getItem(KEPT_HASH_KEY)
    if (!raw) return path
    const kept = JSON.parse(raw) as { to?: unknown; hash?: unknown; at?: unknown }
    const isFresh = typeof kept.at === 'number' && now >= kept.at && now - kept.at <= KEPT_HASH_MAX_AGE_MS
    // the page where the code of the email is typed is not the one that was asked for
    if (isFresh && kept.to !== path) return path
    store?.removeItem(KEPT_HASH_KEY)
    return isFresh && typeof kept.hash === 'string' && /^#[^=]+$/.test(kept.hash) && safeReturnTo(path) === path ? `${path}${kept.hash}` : path
  } catch {
    return path
  }
}
