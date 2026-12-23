import type { AppDeps } from '../../http/deps.ts'

export const GOALS_FLAG = 'specs.goals'

/** Whether the goals (SCP-14) are on for this person, or, for work nobody waits for, for the organisation. */
export const goalsOn = (flags: Pick<AppDeps['flags'], 'isEnabled'>, orgId: string, userId?: string | null): boolean => flags.isEnabled(GOALS_FLAG, { orgId, ...(userId ? { userId } : {}) })
