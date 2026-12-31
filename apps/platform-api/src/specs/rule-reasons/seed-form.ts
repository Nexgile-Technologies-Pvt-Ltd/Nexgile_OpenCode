/**
 * The form of a made-up comparison (`seed.ts`). On its own, so that the browser tests can name it: they type check without the service.
 */
import type { RuleReasonDecision, RuleWishOutcome } from '@nexgile/platform-client'

export interface SeedWish {
  /** One of these says what it is: a copied ticket by its key, a file of Knowledge by its name, or merged work of a repository (0: the first). */
  ticket?: string
  file?: string
  repository?: number
  /** What people call it; a ticket has its key. */
  name?: string
  title?: string
  outcome?: RuleWishOutcome
  on?: string
  done?: string
  url?: string
}
export interface SeedReason {
  /** The id of a rule in its document, such as `REQ-ORD-014`. */
  rule: string
  /** Which of the wishes, from 0. */
  wish: number
  fit: number
  words?: string[]
  files?: string[]
  lines?: boolean
  days?: number
  quote?: string
  decision?: RuleReasonDecision
}
export interface SeedRuleReasons {
  wishes: readonly SeedWish[]
  reasons: readonly SeedReason[]
  /** Rules that were not compared yet, by their ids. */
  waiting?: readonly string[]
  /** What the comparison may cost, and what it cost. */
  budgetUsd?: number
  spentUsd?: number
  /** It stands still, for this reason, instead of being done. */
  pause?: 'budget' | 'daily_limit' | 'failures' | 'agent_unavailable'
}
