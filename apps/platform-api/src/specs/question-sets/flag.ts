import type { AppDeps } from '../../http/deps.ts'

export const QUESTION_SETS_FLAG = 'specs.question_sets'

/** Whether question sets (SCP-6) are on for this person, or, for work nobody waits for, for the organisation. */
export const questionSetsOn = (flags: Pick<AppDeps['flags'], 'isEnabled'>, orgId: string, userId?: string | null): boolean => flags.isEnabled(QUESTION_SETS_FLAG, { orgId, ...(userId ? { userId } : {}) })
