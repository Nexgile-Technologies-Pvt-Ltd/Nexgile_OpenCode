/** The kill switch of retiring features (IMP-11). */
import type { AppDeps } from '../../http/deps.ts'

export const RETIREMENT_FLAG = 'specs.feature_retirement'
export const retirementOn = (flags: AppDeps['flags'], orgId: string | undefined, userId?: string): boolean => flags.isEnabled(RETIREMENT_FLAG, { ...(orgId ? { orgId } : {}), ...(userId ? { userId } : {}) })
