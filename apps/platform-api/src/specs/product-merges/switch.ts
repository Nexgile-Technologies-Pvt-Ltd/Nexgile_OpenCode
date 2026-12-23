/** The kill switch of bringing products together (RPL-8). */
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'

export const PRODUCT_MERGE_FLAG = 'specs.product_merge'
export const productMergeOn = (flags: AppDeps['flags'], orgId: string | undefined, userId?: string): boolean =>
  flags.isEnabled(PRODUCT_MERGE_FLAG, { ...(orgId ? { orgId } : {}), ...(userId ? { userId } : {}) })
export const productMergeOff = () => new ApiError('feature_disabled', 'Bringing products together is turned off for now in this organisation.', { details: { flag: PRODUCT_MERGE_FLAG } })
