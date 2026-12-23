import type { AppDeps } from '../../http/deps.ts'

/**
 * The kill switch of DSI-7: the template, the checks, and what is imported or changed. What is there can still be read and deleted.
 * Test sets are a part of Tests, so `specs.tests` turns them off as well.
 */
export const AI_FEATURES_FLAG = 'specs.ai_features'

type Flags = Pick<AppDeps['flags'], 'isEnabled'>
const whoOf = (orgId: string, userId?: string | null) => ({ orgId, ...(userId ? { userId } : {}) })

export const aiFeaturesOn = (flags: Flags, orgId: string, userId?: string | null): boolean => flags.isEnabled(AI_FEATURES_FLAG, whoOf(orgId, userId))

/** The checks ask for test sets only where somebody can import one. */
export const aiChecksOn = (flags: Flags, orgId: string, userId?: string | null): boolean => aiFeaturesOn(flags, orgId, userId) && flags.isEnabled('specs.tests', whoOf(orgId, userId))
