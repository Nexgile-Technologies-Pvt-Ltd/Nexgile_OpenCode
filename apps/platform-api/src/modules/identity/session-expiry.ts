/**
 * Session lifetime rules (PLT-03 step 7). A session ends at the first of:
 * - revocation (sign-out, a revoke from the session list, re-authentication, the person being disabled);
 * - the idle limit: PLATFORM_SESSION_IDLE_DAYS (7) after it was last used, moved forward when it is used;
 * - the absolute limit: PLATFORM_SESSION_MAX_DAYS (30) after sign-in, however often it is used.
 * Use moves `last_seen_at` and the idle limit at most once every 5 minutes, so an active session costs one indexed
 * write per 5 minutes, not one per request.
 */
const DAY_MS = 86_400_000

export const SESSION_TOUCH_INTERVAL_MS = 5 * 60_000

export interface SessionLimits {
  sessionIdleDays: number
  sessionMaxDays: number
}

export interface SessionTimes {
  revokedAt: Date | null
  lastSeenAt: Date
  idleExpiresAt: Date
  absoluteExpiresAt: Date
  userDisabledAt: Date | null
  userDeletedAt: Date | null
}

export type SessionState = 'active' | 'revoked' | 'idle_expired' | 'expired' | 'user_disabled'

/** Why a session is not usable now, or `active`. */
export function sessionState(s: SessionTimes, nowMs: number): SessionState {
  if (s.revokedAt) return 'revoked'
  if (s.userDisabledAt || s.userDeletedAt) return 'user_disabled'
  if (nowMs >= s.absoluteExpiresAt.getTime()) return 'expired'
  if (nowMs >= s.idleExpiresAt.getTime()) return 'idle_expired'
  return 'active'
}

/** Both limits of a session that starts now. */
export function newSessionLimits(limits: SessionLimits, nowMs: number): { idleExpiresAt: Date; absoluteExpiresAt: Date } {
  const absolute = nowMs + limits.sessionMaxDays * DAY_MS
  return { idleExpiresAt: new Date(Math.min(nowMs + limits.sessionIdleDays * DAY_MS, absolute)), absoluteExpiresAt: new Date(absolute) }
}

/** True when this use should move `last_seen_at` and the idle limit (at most once every 5 minutes). */
export function shouldTouch(lastSeenAt: Date, nowMs: number): boolean {
  return nowMs - lastSeenAt.getTime() >= SESSION_TOUCH_INTERVAL_MS
}

/** The idle limit after a use now: never past the absolute limit. */
export function nextIdleExpiry(limits: SessionLimits, absoluteExpiresAt: Date, nowMs: number): Date {
  return new Date(Math.min(nowMs + limits.sessionIdleDays * DAY_MS, absoluteExpiresAt.getTime()))
}

/** When the session ends if it is not used again: the idle limit (which never passes the absolute one). */
export function effectiveExpiry(s: Pick<SessionTimes, 'idleExpiresAt' | 'absoluteExpiresAt'>): Date {
  return new Date(Math.min(s.idleExpiresAt.getTime(), s.absoluteExpiresAt.getTime()))
}
