/**
 * CTL-1: how a runner keeps to the budgets of its organisation (docs/cloud/budgets.md, "In a workspace").
 *
 * POST /internal/v1/runner/spend  runner.spend
 *
 * Before each call to a model the runner makes sure that it may use up what the call can cost at most. It holds that in a purse, one for each
 * person and kind of work, and asks here when a purse has too little left. The platform answers with how much the purse may hold in all, that it
 * should ask again in a moment (others hold what is left), or that a budget is at its end.
 *
 * A runner asks only a platform that said `spend` in its last heartbeat answer: one of a release before this one has no such route, and no
 * budgets either.
 *
 * Browser-safe: zod only, no Node imports.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { BudgetEnd, SpendWork } from '../schemas/budgets.ts'

export const SPEND_ROUTE = '/internal/v1/runner/spend'
/** The most purses of one request. */
export const SPEND_PURSES_MAX = 50
/** More than any call can cost, and small enough that sums stay whole numbers. */
export const SPEND_MICROUSD_MAX = 1_000_000_000_000

const Micro = z.number().int().min(0).max(SPEND_MICROUSD_MAX)

/** Whom work is for: a person, `run:<id>` (a cloud run) or `automation:<id>`, whose person the platform knows. Null: the owner of the workspace. */
export const SpendPayer = z.union([z.uuid(), z.string().regex(/^(?:automation:[A-Za-z0-9_-]{1,100}|run:[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/)]).nullable()
export type SpendPayer = z.infer<typeof SpendPayer>

export const RunnerSpendPurse = z.strictObject({
  /** Made by the runner; it stays the same until the purse is closed. */
  id: z.uuid(),
  payer: SpendPayer,
  work: SpendWork,
  /** All that was used up from this purse so far. */
  usedMicrousd: Micro,
  /**
   * What calls that are over cost by the runner's own measure while their turn goes on: used, but not reported yet. The turn's report takes its place in
   * `usedMicrousd`, a little more or less.
   */
  measuredMicrousd: Micro.optional(),
  /** What the calls that go on now can still cost. */
  heldMicrousd: Micro,
  /** What the next call can cost at most; 0: nothing starts, the runner only tells what it used and gives back the rest. */
  needMicrousd: Micro,
  /** The purse is done: everything used from it is on its way as `usage.ai_tokens`. */
  done: z.boolean().optional(),
})
export type RunnerSpendPurse = z.infer<typeof RunnerSpendPurse>

export const RunnerSpendRequest = z.strictObject({
  purses: z.array(RunnerSpendPurse).min(1).max(SPEND_PURSES_MAX),
  /** The runner knows that a group can have a budget (CTL-2). It says so only to a platform whose heartbeat answer has `spend.groups`. */
  groups: z.literal(true).optional(),
})
export type RunnerSpendRequest = z.infer<typeof RunnerSpendRequest>

export const RunnerSpendAnswer = z.object({
  id: z.uuid(),
  /** `granted`: the call may start. `wait`: ask again after `retryMs`. `ended`: nothing that costs starts any more until `end.resetsAt`. */
  state: z.enum(['granted', 'wait', 'ended']),
  /** All that the purse may use up, with what it used already. */
  grantedMicrousd: Micro,
  retryMs: z.number().int().min(0).max(60_000).optional(),
  end: BudgetEnd.optional(),
})
export type RunnerSpendAnswer = z.infer<typeof RunnerSpendAnswer>

export const RunnerSpendResponse = z.object({ version: z.number().int().min(0), purses: z.array(RunnerSpendAnswer).max(SPEND_PURSES_MAX) })
export type RunnerSpendResponse = z.infer<typeof RunnerSpendResponse>

/**
 * `spend` of a heartbeat answer, absent while the organisation has no budgets in money (its switch is off): `budgets` says whether there is one,
 * so whether the runner has to ask; `version` changes with each of them, and a runner then asks again before its next call.
 */
export const RunnerSpendState = z.object({
  budgets: z.boolean(),
  version: z.number().int().min(0),
  /** The platform knows budgets of groups (CTL-2), and takes `groups` in a question. */
  groups: z.boolean().optional(),
})
export type RunnerSpendState = z.infer<typeof RunnerSpendState>

/** What a `usage.ai_tokens` says besides, to a platform that said `spend`. */
export const UsageSpendFields = {
  work: SpendWork.optional(),
  payer: SpendPayer.optional(),
  /** The purse that it was used from. */
  purse: z.uuid().optional(),
  /** Whether the runner knows a price for the model; without one, `costUsd` is 0 and says nothing. */
  priced: z.boolean().optional(),
  /** What it counts in the budgets, where that is not `costUsd`: a person entered other prices for a connection of their own than the provider's list has. */
  budgetUsd: z.number().min(0).max(1_000_000).optional(),
}
