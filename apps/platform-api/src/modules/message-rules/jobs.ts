/** `message_rules.sweep` (daily, CTL-13): deletes what rules found more than 90 days ago, and the excerpts after 30, across organisations, in batches (SYSTEM_DB_USES.md). */
import type { JobRegistry } from '../../jobs/registry.ts'
import { sweepHits } from './store.ts'

export const MESSAGE_RULES_SWEEP_JOB = 'message_rules.sweep'
const BATCH = 1000
const MAX_BATCHES = 1000

export function registerMessageRuleJobs(registry: JobRegistry): void {
  if (registry.has(MESSAGE_RULES_SWEEP_JOB)) return
  registry.register(MESSAGE_RULES_SWEEP_JOB, {
    samplePayload: {},
    schedule: { everySeconds: 86_400 },
    maxAttempts: 3,
    async handler(_payload, ctx) {
      for (let i = 0; i < MAX_BATCHES; i++) {
        if ((await ctx.db.system('retention.sweep', (tx) => sweepHits(tx, ctx.now().getTime(), BATCH), { name: 'message_rules.sweep' })) < BATCH) break
      }
    },
  })
}
