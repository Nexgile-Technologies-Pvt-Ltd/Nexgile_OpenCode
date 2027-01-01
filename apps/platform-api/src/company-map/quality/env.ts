/** PRV-2 (#2477): what measuring needs of the running service: the databases, the one way that a question is asked, and the switch. */
import { dataEnv, type DataEnv } from '../../data-connections/env.ts'
import type { AppDeps } from '../../http/deps.ts'
import { askTheMap } from '../ask/answer.ts'
import { COMPANY_MAP_FLAG } from '../sources/env.ts'

export interface QualityEnv extends DataEnv {
  deps: AppDeps
  mapOn: (orgId: string) => boolean
  ask: typeof askTheMap
  /** For tests: shorter times. */
  heldMs?: number
  seenMs?: number
  passMs?: number
}
export const qualityEnv = (deps: AppDeps): QualityEnv => ({ ...dataEnv(deps), deps, mapOn: (orgId) => deps.flags.isEnabled(COMPANY_MAP_FLAG, { orgId }), ask: askTheMap })
