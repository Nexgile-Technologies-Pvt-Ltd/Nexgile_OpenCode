/** DRF-5 (#2450): what "This is wrong" needs of the running service. It asks and counts as the page Quality does, so it has the same. */
import type { AppDeps } from '../../http/deps.ts'
import { type QualityEnv, qualityEnv } from '../quality/env.ts'

export interface WrongEnv extends QualityEnv {
  /** For tests: pauses of a question to a model. */
  againMs?: readonly number[]
}
export const wrongEnv = (deps: AppDeps): WrongEnv => qualityEnv(deps)
