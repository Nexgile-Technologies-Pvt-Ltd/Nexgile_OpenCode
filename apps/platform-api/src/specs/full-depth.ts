import type { AppDeps } from '../http/deps.ts'

export const FULL_DEPTH_FLAG = 'specs.full_depth'

/** Whether Specs in full depth (#2219) is on for this person, or, for work nobody waits for, for the organisation. */
export const fullDepthOn = (flags: Pick<AppDeps['flags'], 'isEnabled'>, orgId: string | undefined, userId?: string | null): boolean =>
  flags.isEnabled(FULL_DEPTH_FLAG, { ...(orgId ? { orgId } : {}), ...(userId ? { userId } : {}) })
