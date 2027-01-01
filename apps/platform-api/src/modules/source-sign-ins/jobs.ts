/**
 * `source_sign_ins.sweep` (daily, WEB-16): deletes source sign-in rows a day after they expired, used or not, across
 * organisations through `Db.system('source_sign_ins.sweep')` (SYSTEM_DB_USES.md), in batches of 1,000 until none is
 * left (at most 100 batches a run). A row lives at most 10 minutes, so nothing waits long. Safe to run twice.
 * The same for the sign-ins that a person began at a connected system (knowledge/systems) or at a source with their own account
 * (person-sources, CTL-7) and never came back from.
 */
import type { JobRegistry } from '../../jobs/registry.ts'
import { sweepSystemSignIns } from '../../knowledge/systems/store.ts'
import { sweepOwnTries } from '../../data-connections/own-accounts.ts'
import { sweepTries } from '../person-sources/store.ts'
import { sweepSignIns } from './store.ts'

export const SIGN_IN_SWEEP_JOB = 'source_sign_ins.sweep'
export const SIGN_IN_SWEEP_EVERY_SECONDS = 86_400
const BATCH = 1000
const MAX_BATCHES = 100

export function registerSourceSignInJobs(registry: JobRegistry): void {
  if (registry.has(SIGN_IN_SWEEP_JOB)) return
  registry.register(SIGN_IN_SWEEP_JOB, {
    samplePayload: {},
    schedule: { everySeconds: SIGN_IN_SWEEP_EVERY_SECONDS },
    maxAttempts: 3,
    async handler(_payload, ctx) {
      const swept = async (sweep: typeof sweepSignIns) => {
        let deleted = 0
        for (let i = 0; i < MAX_BATCHES; i++) {
          const n = await ctx.db.system('source_sign_ins.sweep', (tx) => sweep(tx, ctx.now(), BATCH), { name: 'source_sign_ins.sweep' })
          deleted += n
          if (n < BATCH) break
        }
        return deleted
      }
      ctx.log.info('Source sign-ins swept', { event: 'source_sign_ins_sweep', deleted: await swept(sweepSignIns), systems: await swept(sweepSystemSignIns), persons: await swept(sweepTries), databases: await swept(sweepOwnTries) })
    },
  })
}
