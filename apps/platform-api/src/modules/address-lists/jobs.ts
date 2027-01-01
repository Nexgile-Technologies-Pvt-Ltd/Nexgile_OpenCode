/** `address_lists.sweep` (daily, CTL-4): deletes who was refused a month ago, and ways back that are over, across organisations, in batches (SYSTEM_DB_USES.md). */
import type { JobRegistry } from '../../jobs/registry.ts'
import { sweepAddressLists } from './store.ts'

export const ADDRESS_LISTS_SWEEP_JOB = 'address_lists.sweep'
const BATCH = 1000
const MAX_BATCHES = 100

export function registerAddressListJobs(registry: JobRegistry): void {
  if (registry.has(ADDRESS_LISTS_SWEEP_JOB)) return
  registry.register(ADDRESS_LISTS_SWEEP_JOB, {
    samplePayload: {},
    schedule: { everySeconds: 86_400 },
    maxAttempts: 3,
    async handler(_payload, ctx) {
      for (let i = 0; i < MAX_BATCHES; i++) {
        if ((await ctx.db.system('address_lists.sweep', (tx) => sweepAddressLists(tx, ctx.now(), BATCH), { name: 'address_lists.sweep' })) < BATCH) break
      }
    },
  })
}
