/**
 * #2305: what is wrong when the company that runs a model gives no answer, and what the app does about it by itself. Browser-safe.
 *
 * - `limit`: it takes no more requests for now.
 * - `away`: it does not answer, or only with its own errors. Nobody here can do anything about it, and it is over after minutes or hours.
 * - `account`: it refuses the key, or the account has no money left. Somebody has to repair that, and the work goes on by itself afterwards.
 */
import type { ErrorCode } from '@nexgile/core/types'

export const AI_TROUBLES = ['limit', 'away', 'account'] as const
export type AiTrouble = (typeof AI_TROUBLES)[number]

const TROUBLE_OF_CODE: Partial<Record<ErrorCode, AiTrouble>> = {
  rate_limited: 'limit',
  service_error: 'away',
  service_unavailable: 'away',
  provider_error: 'away',
  network_error: 'away',
  proxy_error: 'away',
  billing_error: 'account',
  invalid_api_key: 'account',
  invalid_credentials: 'account',
  expired_oauth_token: 'account',
}

/**
 * Whether a failure says that a limit of the provider was reached (HTTP 429, "rate limit", "usage limit", "quota", "too many requests",
 * "overloaded" (529)).
 */
export function isProviderLimitError(text: string | undefined): boolean {
  if (!text) return false
  return /\b429\b|\b529\b|rate[ _-]?limit|usage[ _-]?limit|too many requests|quota|overloaded|resource[ _-]?exhausted/i.test(text)
}

/** `code`: what the chat calls the error (`ERROR_DEFINITIONS`). Only without one its words are read. */
export function aiTroubleOf({ code, text }: { code?: string; text?: string }): AiTrouble | undefined {
  if (code && code !== 'unknown_error') return TROUBLE_OF_CODE[code as ErrorCode]
  return isProviderLimitError(text) ? 'limit' : undefined
}

/** The first wait; each next one is twice as long, up to the longest. */
const FIRST_WAIT_MS = 60_000
const LONGEST_WAIT_MS: Record<AiTrouble, number> = { limit: 60 * 60_000, away: 10 * 60_000, account: 60 * 60_000 }
/** It waits this long in all: a day, and for somebody who has to repair something a weekend. */
const WAITS_IN_ALL_MS: Record<AiTrouble, number> = { limit: 24 * 60 * 60_000, away: 24 * 60 * 60_000, account: 3 * 24 * 60 * 60_000 }

/** How long to wait before the `attempt`th try (from 1), or null: it has waited long enough since `since`. */
export function aiWaitMs(trouble: AiTrouble, attempt: number, since: number, now: number): number | null {
  if (now - since >= WAITS_IN_ALL_MS[trouble]) return null
  return Math.min(FIRST_WAIT_MS * 2 ** Math.min(attempt - 1, 20), LONGEST_WAIT_MS[trouble])
}

/** What stopped at the same moment does not all ask again at the same moment: up to a fifth longer. */
export const spreadOut = (ms: number, random: () => number = Math.random): number => Math.round(ms * (1 + random() / 5))
