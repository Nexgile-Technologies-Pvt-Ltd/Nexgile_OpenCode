import type { AppDeps } from '../../http/deps.ts'

export const SCOPE_FLAG = 'specs.scope'

/** Whether the scope (SCP-11) is on for this person, or, for work nobody waits for, for the organisation. */
export const scopeOn = (flags: Pick<AppDeps['flags'], 'isEnabled'>, orgId: string, userId?: string | null): boolean => flags.isEnabled(SCOPE_FLAG, { orgId, ...(userId ? { userId } : {}) })
