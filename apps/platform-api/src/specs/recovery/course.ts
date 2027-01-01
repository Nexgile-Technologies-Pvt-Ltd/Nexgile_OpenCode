/**
 * WHL-3: the course of a branch of a run with a tree (docs/specs/recovery-runs.md, "Branches"): what it has to write, what comes after an
 * answer, when it gives up, how many work at the same time, and what an answer may cost. Pure.
 *
 * A branch is over when each of its features has its page (and its design, where no answer after the branches writes that: DGN-3), not when an answer says so: one that ends before that, because its
 * time, its money or its words were over or because the agent thought it was done, is followed by the next one, from what is left. A try
 * counts only when it brought nothing, so a branch that goes on never gives up, and one that stands still does after three.
 */
import { RECOVERY_LIMITS, type AgentChatErrorCode } from '@nexgile/platform-client'
import type { RecoveryDocumentKind } from './work-store.ts'

const usd = (n: number): number => Math.round(n * 1e6) / 1e6

// ---- what is left ----

export interface BranchPage {
  /** Of a page of the product itself (`product`), which is of no feature: its name. */
  featureId: string
  kind: RecoveryDocumentKind
}

/** What a branch wrote: `isWhole`: false while titles are left that the agent planned for the page and did not write (TIM-1). */
export interface WrittenPage extends BranchPage {
  isWhole: boolean
}

/** All pages of a branch in the order in which they are written. `byHand`: the features whose page, or whose design, somebody wrote themselves: no branch writes a second one. `designsLater`: another answer writes the designs. */
export function pagesOfBranch(features: readonly string[], byHand: { pages?: ReadonlySet<string>; designs?: ReadonlySet<string> } = {}, designsLater = false): BranchPage[] {
  return features.flatMap((featureId): BranchPage[] => [
    ...(byHand.pages?.has(featureId) ? [] : [{ featureId, kind: 'feature' as const }]),
    ...(designsLater || byHand.designs?.has(featureId) ? [] : [{ featureId, kind: 'system_design' as const }]),
  ])
}

export function pagesLeft(pages: readonly BranchPage[], written: readonly WrittenPage[]): BranchPage[] {
  const key = (p: BranchPage): string => `${p.featureId}:${p.kind}`
  const there = new Set(written.filter((p) => p.isWhole).map(key))
  return pages.filter((p) => !there.has(key(p)))
}

// ---- after an answer ----

/** Codes of an answer that failed because of something else than the branch: the service was started again, or no workspace could begin. */
const OF_THE_SERVICE: ReadonlySet<string> = new Set<AgentChatErrorCode>(['lost', 'runner_unavailable', 'limit_reached', 'runner_time_limit', 'plan_limit'])
/** Codes that only say that the answer was over before the work was. */
const OUT_OF_ROOM: ReadonlySet<string> = new Set<AgentChatErrorCode>(['timeout', 'cost_limit', 'context_full', 'lost'])

export interface AnswerEnd {
  /** Why it failed; null: it came to its end. */
  error: string | null
  /** The model answered at least once. When it did not, as while it is overloaded, that says nothing about the branch. */
  began: boolean
  /** Pages of the branch that it wrote, or wrote more of. */
  brought: number
  /** Pages that are left after it. */
  left: number
  /** Answers before it that brought nothing, one after another. */
  tries: number
}

export interface Course {
  state: 'done' | 'waiting' | 'failed'
  tries: number
  lastError: string | null
  /** The next answer goes on where this one ended. */
  goesOn: boolean
  /** Something may be wrong with the run and not with the branch: several of these one after another pause it. */
  isFailure: boolean
}

/** What becomes of a branch after an answer that nobody called off. */
export function afterAnswer({ error, began, brought, left, tries }: AnswerEnd): Course {
  if (left === 0) return { state: 'done', tries: 0, lastError: null, goesOn: false, isFailure: false }
  if (brought > 0) return { state: 'waiting', tries: 0, lastError: error !== null && !OUT_OF_ROOM.has(error) ? error : null, goesOn: true, isFailure: false }
  const reason = error ?? 'no_documents'
  if (OF_THE_SERVICE.has(reason) || (reason === 'turn_failed' && !began)) return { state: 'waiting', tries, lastError: reason, goesOn: false, isFailure: reason !== 'lost' }
  const next = tries + 1
  return { state: next >= RECOVERY_LIMITS.tries ? 'failed' : 'waiting', tries: next, lastError: reason, goesOn: false, isFailure: true }
}

// ---- how many at the same time ----

/** What holds the number of branches down: how many workspaces the organisation's plan lets run, or what its admins set for the agents' work. */
export type FewerWhy = 'plan' | 'organisation'
export interface BranchesAtOnce {
  now: number
  most: number
  why: FewerWhy | null
}

/**
 * How many branches work at the same time. `plan`: the workspaces that may run (null: no limit), but never fewer than a run without a tree works
 * on, which is two in one workspace; `own`: what the organisation's admins set for the agents' work, if they did.
 */
export function branchesAtOnce(o: { plan: number | null; own: number | null }): BranchesAtOnce {
  const most: number = RECOVERY_LIMITS.branchesAtOnce
  const plan = Math.max(RECOVERY_LIMITS.areasAtOnce, o.plan ?? most)
  const own = Math.max(1, o.own ?? most)
  const now = Math.min(most, plan, own)
  return { now, most, why: now >= most ? null : own < plan ? 'organisation' : 'plan' }
}

// ---- what an answer may cost ----

/** An answer learns that its money is over after a step that cost some more. So this part of the budget, and of a day's money, is given to none, and the run stays below it. */
export const KEPT_BACK = 0.03
export const keptBack = (limitUsd: number): number => limitUsd * KEPT_BACK
/** What an answer needs at least, before a page of the run says what one costs. */
const LEAST_USD = 0.1
/** One answer costs half as much again as another one of its kind. */
const SPARE = 1.5

/** A branch with a limit of its own (`maxCostUsd`) that has less left than any answer needs. */
export const isBranchSpent = (branch: { maxCostUsd: number | null; costUsd: number }): boolean => branch.maxCostUsd !== null && branch.maxCostUsd - branch.costUsd < LEAST_USD / 2

export interface MoneyLeft {
  budgetUsd: number
  spentUsd: number
  /** What the answers that work now may cost. */
  reservedUsd: number
  /** What the organisation's long runs may still cost today, without what works now and what is kept back. */
  dayLeftUsd: number
  /** What a page of this run cost until now; null: there is none yet. */
  pageUsd: number | null
}

/** What an answer needs at least: with less than a page costs it would bring nothing. */
export function leastOf(pageUsd: number | null, mostUsd: number): number {
  return usd(Math.min(mostUsd, Math.max(LEAST_USD / 2, pageUsd ?? LEAST_USD)))
}

/**
 * DGN-2, DGN-3: what an answer needs at least that writes a page of the system's design, or the designs of some features. It reads the code and the
 * pages of the features before it writes its first word, so with what one page costs it brings nothing, and all that it read is lost. `done`: what such
 * answers cost in this run; `cut`: what those cost that reached their limit, so they needed more.
 */
export function leastForPages({ done, cut }: { done: readonly number[]; cut: readonly number[] }, pageUsd: number | null): number {
  const mean = done.length === 0 ? 0 : done.reduce((n, cost) => n + cost, 0) / done.length
  return usd(Math.max(mean, ...cut) * SPARE || 2 * (pageUsd ?? LEAST_USD))
}

/** What an answer needs that is to write so many pages of the features: with less it stops in the middle, and reads everything again. Null: no page says yet what one costs. */
export const enoughForPages = (pages: number, pageUsd: number | null): number | null => (pageUsd === null ? null : usd(pages * pageUsd * SPARE))

/** What is left of the budget for answers that begin now. */
export const budgetLeft = (m: Pick<MoneyLeft, 'budgetUsd' | 'spentUsd' | 'reservedUsd'>): number => usd(m.budgetUsd - keptBack(m.budgetUsd) - m.spentUsd - m.reservedUsd)

/**
 * What the next answer may cost: its part of what is left, when `starting` of them begin now; at most `mostUsd` (the limit of an answer, and of
 * its own branch). Null: less is left than an answer needs. When the parts would be too small, fewer begin, and the others wait for what these leave.
 */
export function shareOf(money: MoneyLeft, starting: number, mostUsd: number): number | null {
  const left = Math.min(budgetLeft(money), money.dayLeftUsd)
  const least = leastOf(money.pageUsd, mostUsd)
  if (left < least || mostUsd < least) return null
  const parts = Math.max(1, Math.min(starting, Math.floor(left / least)))
  return usd(Math.min(mostUsd, left / parts))
}
