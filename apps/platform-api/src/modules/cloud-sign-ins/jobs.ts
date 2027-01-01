/** `cloud_sign_ins.sweep` (daily, MCH-13): forgets, across organisations, for which chats and threads there was a token more than 30 days ago (SYSTEM_DB_USES.md). */
import type { JobRegistry } from '../../jobs/registry.ts'
import { forgetUses } from './store.ts'

export const CLOUD_SIGN_INS_SWEEP_JOB = 'cloud_sign_ins.sweep'
const BATCH = 1000
const MAX_BATCHES = 1000

export function registerCloudSignInJobs(registry: JobRegistry): void {
  if (registry.has(CLOUD_SIGN_INS_SWEEP_JOB)) return
  registry.register(CLOUD_SIGN_INS_SWEEP_JOB, {
    samplePayload: {},
    schedule: { everySeconds: 86_400 },
    maxAttempts: 3,
    async handler(_payload, ctx) {
      for (let i = 0; i < MAX_BATCHES; i++) {
        if ((await ctx.db.system('retention.sweep', (tx) => forgetUses(tx, ctx.now().getTime(), BATCH), { name: 'cloud_sign_ins.sweep' })) < BATCH) break
      }
    },
  })
}
