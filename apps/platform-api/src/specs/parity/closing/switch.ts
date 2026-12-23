/** The kill switch of closing an old system (RPL-9), apart so that the attachments read it without the routes. */
import type { AppDeps } from '../../../http/deps.ts'
import { ApiError } from '../../../http/errors.ts'

export const CLOSING_FLAG = 'specs.closing'
export const closingOn = (flags: AppDeps['flags'], orgId: string | undefined, userId?: string): boolean => flags.isEnabled(CLOSING_FLAG, { ...(orgId ? { orgId } : {}), ...(userId ? { userId } : {}) })
export const closingOff = () => new ApiError('feature_disabled', 'Closing an old system is turned off for now in this organisation.', { details: { flag: CLOSING_FLAG } })
