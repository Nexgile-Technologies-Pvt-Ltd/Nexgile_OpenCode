/** AUT-1: the limits of what starts tasks. The ones of one message stand in `TASK_START_LIMITS` of packages/platform-client, because the page shows them. */
import { TASK_START_LIMITS } from '@nexgile/platform-client'
import type { RateLimitRule } from '../../http/middleware/rate-limit.ts'

/**
 * Before anything is looked up: the tools send for all of their customers from a few network addresses, so it is wide, and all that one
 * refused request costs is a hash and one question to the database.
 */
export const START_FLOOD: RateLimitRule = { key: 'ip', limit: 6_000, windowSeconds: 60 }
/** Messages of one address in a minute, counted in the handler by the address. */
export const START_MESSAGES: RateLimitRule = { key: 'ip', limit: TASK_START_LIMITS.messagesPerMinute, windowSeconds: 60 }
/** Addresses that open nothing, by network address: from the next one on 429. A right address is never held up by them. */
export const WRONG_ADDRESSES: RateLimitRule = { key: 'ip', limit: 60, windowSeconds: 60 }
/** Refused messages of one address that are written into its list in a minute. */
export const REFUSED_NOTED: RateLimitRule = { key: 'ip', limit: 20, windowSeconds: 60 }

export const TASK_READS: RateLimitRule = { key: 'user', limit: 300, windowSeconds: 60 }
export const TASK_WRITES: RateLimitRule = { key: 'user', limit: 60, windowSeconds: 60 }
/** "Try with the last ten" (AUT-4): each one asks a model or a script ten times. */
export const TASK_CHECK_TRIES: RateLimitRule = { key: 'user', limit: 20, windowSeconds: 60 }
/** The runner tells its tasks at most this often: after each change a second later, and every five minutes. */
export const RUNNER_TASKS: RateLimitRule = { key: 'runner', limit: 1_200, windowSeconds: 3_600 }
