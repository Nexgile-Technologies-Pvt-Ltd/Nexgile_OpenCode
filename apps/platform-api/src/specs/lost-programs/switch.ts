/** DBR-10: the kill switch `specs.lost_programs`. While it is off, what is there is read and nothing is written or run. */
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'

export const LOST_PROGRAMS_FLAG = 'specs.lost_programs'

export const lostProgramsOn = (flags: Pick<AppDeps['flags'], 'isEnabled'>, orgId: string, userId: string): boolean => flags.isEnabled(LOST_PROGRAMS_FLAG, { orgId, userId })

export const lostProgramsOff = () => new ApiError('feature_disabled', 'Programs without source are turned off for now in this organisation.', { details: { flag: LOST_PROGRAMS_FLAG } })
