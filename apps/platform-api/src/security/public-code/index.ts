/**
 * Is new code copied from public code? (SCN-7, docs/cloud/public-code-check.md): what platform-api starts of it. The runner asks before a pull request (runner-routes.ts),
 * a check compares and keeps the record (check.ts), and `public_code.retention` deletes old records each day.
 */
import type { JobRegistry } from '../../jobs/registry.ts'
import type { PublicCodeEnv } from './env.ts'
import { forgetOldChecks } from './store.ts'

export { PUBLIC_CODE_FLAG, publicCodeEnv } from './env.ts'
export { publicCodeHandlers } from './routes.ts'
export { publicCodeRunnerHandlers } from './runner-routes.ts'

export const RETENTION_JOB = 'public_code.retention'

export function registerPublicCodeJobs(registry: JobRegistry, envOf: () => PublicCodeEnv | null): void {
  if (registry.has(RETENTION_JOB)) return
  registry.register(RETENTION_JOB, {
    maxAttempts: 3,
    samplePayload: {},
    schedule: { everySeconds: 86_400 },
    async handler(_payload, ctx) {
      const env = envOf()
      const checks = env ? await forgetOldChecks(env.db, env.now()) : 0
      if (checks > 0) ctx.log.info('Old checks of public code were deleted', { event: RETENTION_JOB, checks })
    },
  })
}
