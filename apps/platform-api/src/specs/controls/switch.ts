/** The kill switch of the controls of a regulation (SCP-7), apart so that the demand lists and the attachments read it without the routes. */
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'

export const CONTROLS_FLAG = 'specs.controls'

/** Whether the state of controls is worked out for this person, and their proofs and the organisation's lists can be changed. */
export const controlsOn = (flags: AppDeps['flags'], orgId: string | undefined, userId?: string): boolean => flags.isEnabled(CONTROLS_FLAG, { ...(orgId ? { orgId } : {}), ...(userId ? { userId } : {}) })

export const controlsOff = () => new ApiError('feature_disabled', 'The controls of a regulation are turned off for now in this organisation.', { details: { flag: CONTROLS_FLAG } })
