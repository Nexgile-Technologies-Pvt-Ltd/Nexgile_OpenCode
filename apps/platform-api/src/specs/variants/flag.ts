import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'

export const VARIANTS_FLAG = 'specs.variants'

type Flags = Pick<AppDeps['flags'], 'isEnabled'>

/** Whether variants (SCP-10) are on for this person, or, for work nobody waits for, for the organisation. While off, the marks in the documents are only text. */
export const variantsOn = (flags: Flags, orgId: string, userId?: string | null): boolean => flags.isEnabled(VARIANTS_FLAG, { orgId, ...(userId ? { userId } : {}) })

/** For a request that names a variant: 403 while the switch is off. */
export function requireVariants(flags: Flags, orgId: string, userId?: string | null): void {
  if (!variantsOn(flags, orgId, userId)) throw new ApiError('feature_disabled', 'Variants are turned off at the moment.', { details: { flag: VARIANTS_FLAG } })
}
