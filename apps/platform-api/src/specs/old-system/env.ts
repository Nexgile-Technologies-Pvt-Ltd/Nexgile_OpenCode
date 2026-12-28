/** OLD-1: what the page and the steps that go on by themselves need of the process. */
import type { AppDeps } from '../../http/deps.ts'
import { recoveryWorkEnv } from '../recovery/routes.ts'
import { dayLimitOf } from '../recovery/work.ts'
import type { OldSystemEnv } from './service.ts'

export const oldSystemEnv = (deps: AppDeps, who: { orgId: string; userId: string }): OldSystemEnv => ({
  db: deps.db,
  now: deps.now,
  logger: deps.logger,
  flagEnabled: (key) => deps.flags.isEnabled(key, who),
  dayLimit: (tx, run, at) => dayLimitOf(recoveryWorkEnv(deps), tx, run, at),
})
