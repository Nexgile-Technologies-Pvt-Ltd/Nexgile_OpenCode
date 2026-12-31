/**
 * The invitation token of `/invite#token=…` (WEB-03 step 9). The token sits in the fragment, so it
 * never reaches a server log or a `Referer` (PLT-04). The page reads it, then takes it out of the
 * address bar and the history with `history.replaceState`.
 *
 * While the person signs in, the token waits in `sessionStorage` under
 * `nexgile.web.pendingInvitation` (`{ token, savedAt }`), `nexgile.web.pendingGuestInvitation` for
 * a guest's (`/guest-invite#token=…`, SGN-2), `nexgile.web.pendingSetupStep` for a handed-over step of a
 * setup (`/setup-step#token=…`) or `nexgile.web.pendingWayBack` for an Owner's way back (`/way-back#token=…`, CTL-4): the only tokens the web app ever writes to browser storage. It is removed when the page reads it back, and ignored when older than an hour.
 * It never goes into `returnTo`, which is a query parameter the server sees.
 */

export const PENDING_INVITATION_KEY = 'nexgile.web.pendingInvitation'
/** A guest's invitation waits apart, and so does a step of a setup: no page takes the token of another. */
export const PENDING_GUEST_INVITATION_KEY = 'nexgile.web.pendingGuestInvitation'
export const PENDING_SETUP_STEP_KEY = 'nexgile.web.pendingSetupStep'
export const PENDING_WAY_BACK_KEY = 'nexgile.web.pendingWayBack'
type PendingKey = typeof PENDING_INVITATION_KEY | typeof PENDING_GUEST_INVITATION_KEY | typeof PENDING_SETUP_STEP_KEY | typeof PENDING_WAY_BACK_KEY
/** A pending token older than this is ignored (and removed). */
export const PENDING_INVITATION_MAX_AGE_MS = 60 * 60_000
/** PLT-04's token: 32 random bytes, base64url without padding. */
export const INVITATION_TOKEN = /^[A-Za-z0-9_-]{43}$/

/** The `token` of a `#token=…` fragment (`#token=a&x=y` too), or null. */
export function tokenFromHash(hash: string): string | null {
  const text = hash.startsWith('#') ? hash.slice(1) : hash
  if (!text) return null
  let token: string | null
  try {
    token = new URLSearchParams(text).get('token')
  } catch {
    return null
  }
  return token ? token.trim() || null : null
}

/** Whether `token` has the form of PLT-04's invitation tokens. */
export function isInvitationToken(token: string): boolean {
  return INVITATION_TOKEN.test(token)
}

type StorageLike = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

function storage(): StorageLike | null {
  try {
    return window.sessionStorage
  } catch {
    return null
  }
}

/** Keeps `token` for the sign-in round trip. */
export function savePendingInvitation(token: string, store: StorageLike | null = storage(), now = Date.now(), key: PendingKey = PENDING_INVITATION_KEY): void {
  try {
    store?.setItem(key, JSON.stringify({ token, savedAt: now }))
  } catch {
    // Storage refused (a private window's quota): the person opens the link again after signing in
  }
}

/** The pending token, removed as it is read; null when there is none, it is broken or older than an hour. */
export function takePendingInvitation(store: StorageLike | null = storage(), now = Date.now(), key: PendingKey = PENDING_INVITATION_KEY): string | null {
  let raw: string | null = null
  try {
    raw = store?.getItem(key) ?? null
    store?.removeItem(key)
  } catch {
    return null
  }
  if (!raw) return null
  try {
    const entry = JSON.parse(raw) as { token?: unknown; savedAt?: unknown }
    if (typeof entry.token !== 'string' || typeof entry.savedAt !== 'number') return null
    if (now - entry.savedAt > PENDING_INVITATION_MAX_AGE_MS || entry.savedAt > now + 60_000) return null
    return entry.token
  } catch {
    return null
  }
}

/** The newest token that waits for a sign-in, left where it is; null without one. */
export function pendingLink(store: StorageLike | null = storage(), now = Date.now()): string | null {
  const waiting = [PENDING_INVITATION_KEY, PENDING_GUEST_INVITATION_KEY, PENDING_SETUP_STEP_KEY].flatMap((key) => {
    try {
      const entry = JSON.parse(store?.getItem(key) ?? 'null') as { token?: unknown; savedAt?: unknown } | null
      if (typeof entry?.token !== 'string' || typeof entry.savedAt !== 'number' || !isInvitationToken(entry.token)) return []
      return now - entry.savedAt <= PENDING_INVITATION_MAX_AGE_MS ? [{ token: entry.token, savedAt: entry.savedAt }] : []
    } catch {
      return []
    }
  })
  return waiting.sort((a, b) => b.savedAt - a.savedAt)[0]?.token ?? null
}

/** Removes any pending token (after an accept, or when the invitation can no longer be used). */
export function clearPendingInvitation(store: StorageLike | null = storage(), key: PendingKey = PENDING_INVITATION_KEY): void {
  try {
    store?.removeItem(key)
  } catch {
    // Nothing to remove
  }
}

/**
 * The token of this page load: from the fragment (then the address bar shows `/invite` alone),
 * else the pending one kept across the sign-in.
 */
export function readInvitationToken(win: Pick<Window, 'location' | 'history'> = window, store: StorageLike | null = storage(), now = Date.now(), key: PendingKey = PENDING_INVITATION_KEY): string | null {
  const fromHash = tokenFromHash(win.location.hash)
  if (win.location.hash) win.history.replaceState(win.history.state, '', `${win.location.pathname}${win.location.search}`)
  if (fromHash) {
    // A link opened now wins over an older pending one
    clearPendingInvitation(store, key)
    return fromHash
  }
  return takePendingInvitation(store, now, key)
}
