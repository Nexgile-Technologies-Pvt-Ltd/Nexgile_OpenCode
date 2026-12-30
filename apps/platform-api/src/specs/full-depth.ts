import type { AppDeps } from '../http/deps.ts'

export const FULL_DEPTH_FLAG = 'specs.full_depth'

/** Whether Specs in full depth (#2219) is on for this person, or, for work nobody waits for, for the organisation. */
export const fullDepthOn = (flags: Pick<AppDeps['flags'], 'isEnabled'>, orgId: string | undefined, userId?: string | null): boolean =>
  flags.isEnabled(FULL_DEPTH_FLAG, { ...(orgId ? { orgId } : {}), ...(userId ? { userId } : {}) })

let switchedOn: (orgId: string) => boolean = () => false

/** Hands in the switch (`createDeps`), for what has a transaction and no flags at hand. */
export function useFullDepthSwitch(enabled: (orgId: string) => boolean): void {
  switchedOn = enabled
}

/** Whether Specs in full depth is on for the organisation. */
export const fullDepthOf = (orgId: string): boolean => switchedOn(orgId)
