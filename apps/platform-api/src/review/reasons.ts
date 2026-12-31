/** Why a review was not done, where the money or the AI connection was missing (PRQ-2). Pure. */
import type { LimitedBy } from './room.ts'

/** What a review says when a limit of its repository left it out, or ended it. */
export const LIMIT_REASON: Readonly<Record<LimitedBy, string>> = { pull_request: 'pr_cost_limit', day: 'repository_day_limit', month: 'repository_month_limit' }
export const isLimitReason = (reason: string | null): boolean => reason !== null && Object.values(LIMIT_REASON).includes(reason)

/** Once somebody raised a limit or set up a connection, such a review can be made up. */
export const MAKE_UP_REASONS: readonly string[] = [...Object.values(LIMIT_REASON), 'cost_limit', 'day_cost_limit', 'budget_ended', 'no_ai_connection']
