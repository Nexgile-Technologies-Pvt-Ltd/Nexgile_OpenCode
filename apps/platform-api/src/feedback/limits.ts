/**
 * SAG-05 step 2 and step 10's route rules (Proposed defaults). The field limits are `FEEDBACK_LIMITS` of
 * packages/platform-client (the web form shows them too); the rest is here.
 *
 * The public form counts by hand, in its handler, with PLT-01's rate limit store, so every refusal is logged and
 * counted as `feedback.form_rejected` / `feedback_form_rejected_total{reason="rate_limited"}`: 5 posts per address an
 * hour, 2,000 per organisation a day (a route rule keyed by `org` would count an anonymous caller by address), and 500
 * items per form a UTC day, counted from the project's `web_form` items of the day. The route's own rule is a wider
 * flood guard per address.
 */
import { FEEDBACK_ALARM_LIMITS, FEEDBACK_ATTACHMENT_LIMITS, FEEDBACK_LIMITS, FEEDBACK_SENDER_LIMITS } from '@nexgile/platform-client'
import type { RateLimitRule } from '../http/middleware/rate-limit.ts'

export { FEEDBACK_LIMITS }

/** Public form posts per address an hour, and per organisation a day (counted in the handler). */
export const FORM_POSTS_PER_IP: RateLimitRule = { key: 'ip', limit: 5, windowSeconds: 3600 }
export const FORM_POSTS_PER_ORG: RateLimitRule = { key: 'org', limit: 2000, windowSeconds: 86_400 }
/** Items one form takes in a UTC day. */
export const FORM_ITEMS_PER_DAY = 500

/** The route rules of the two public routes: a flood guard per address (the handler applies the limits above), within OPS-13's 60 a minute for public routes. */
export const FORM_POST_FLOOD: RateLimitRule = { key: 'ip', limit: 30, windowSeconds: 60 }
export const FORM_READS: RateLimitRule = { key: 'ip', limit: 60, windowSeconds: 60 }

/**
 * BTN-1, a customer's own application: messages from one address (a signed one: of one person) for one sender an hour, counted
 * in the handler; the sender's 1,000 a UTC day are counted from its items. Before anything is looked up, sender-gate.ts counts
 * every request of an address, CORS preflights included. The files of a message, three at most, have a flood guard of their own.
 */
export const SENDER_MESSAGES: RateLimitRule = { key: 'ip', limit: FEEDBACK_SENDER_LIMITS.perAddressAnHour, windowSeconds: 3600 }
export const SENDER_FLOOD: RateLimitRule = { key: 'ip', limit: 120, windowSeconds: 60 }
export const SENDER_FILES_FLOOD: RateLimitRule = { key: 'ip', limit: 60, windowSeconds: 60 }

/**
 * BTN-4: calls that one address for alarms takes in a minute, counted in the handler by the address. The route's own rule is a flood
 * guard before anything is looked up: Datadog, PagerDuty and Sentry send the alarms of all their customers from a few addresses,
 * so it is wide, and all that one refused request costs is a hash.
 */
export const ALARM_CALLS: RateLimitRule = { key: 'ip', limit: FEEDBACK_ALARM_LIMITS.callsPerMinute, windowSeconds: 60 }
export const ALARM_FLOOD: RateLimitRule = { key: 'ip', limit: 3000, windowSeconds: 60 }

/** API and MCP intake per token an hour; members through the app per person an hour. */
export const TOKEN_POSTS: RateLimitRule = { key: 'token', limit: 120, windowSeconds: 3600 }
export const MEMBER_POSTS: RateLimitRule = { key: 'user', limit: 60, windowSeconds: 3600 }

/** Triage, theme and link routes; the inbox reads; the form settings. */
export const TRIAGE_WRITES: RateLimitRule = { key: 'user', limit: 120, windowSeconds: 60 }
export const FEEDBACK_READS: RateLimitRule = { key: 'user', limit: 600, windowSeconds: 60 }
/** Attachment uploads per person (a token counts as its owner) an hour (M2), besides the write rule above. */
export const ATTACHMENT_UPLOADS: RateLimitRule = { key: 'user', limit: FEEDBACK_ATTACHMENT_LIMITS.uploadsPerHour, windowSeconds: 3600 }
/** Suggest themes (M3). */
export const SUGGEST_THEMES: RateLimitRule = { key: 'user', limit: 10, windowSeconds: 3600 }

/** Days an outsider's name and email stay on an item (`FEEDBACK_SUBMITTER_RETENTION_DAYS`). */
export const SUBMITTER_RETENTION_DAYS_DEFAULT = 365

/** Seconds until the next midnight UTC (the form's daily count starts again). */
export function secondsToNextUtcDay(nowMs: number): number {
  const d = new Date(nowMs)
  const next = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1)
  return Math.max(1, Math.ceil((next - nowMs) / 1000))
}

/** Midnight UTC of the day of `nowMs`. */
export function startOfUtcDay(nowMs: number): Date {
  const d = new Date(nowMs)
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()))
}
