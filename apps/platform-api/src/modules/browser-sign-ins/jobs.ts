/**
 * SHW-9 (#2347): `browser_sign_ins.sweep`, every hour, across organisations through `Db.system('retention.sweep')` (SYSTEM_DB_USES.md), in batches:
 * - a sign-in without a test account whose days are over ends (it was given to nobody from that minute on);
 * - offers that nobody shared, uses older than 90 days, and what ended more than 30 days ago are deleted.
 * Safe to run twice.
 */
import type { JobRegistry } from '../../jobs/registry.ts'
import type { BrowserSignIns } from './service.ts'
import { daysOver, sweep } from './store.ts'

export const BROWSER_SIGN_INS_SWEEP_JOB = 'browser_sign_ins.sweep'
const BATCH = 1000
const MAX_BATCHES = 100

export function registerBrowserSignInJobs(registry: JobRegistry, signIns: BrowserSignIns): void {
  if (registry.has(BROWSER_SIGN_INS_SWEEP_JOB)) return
  registry.register(BROWSER_SIGN_INS_SWEEP_JOB, {
    samplePayload: {},
    schedule: { everySeconds: 3600 },
    maxAttempts: 3,
    async handler(_payload, ctx) {
      let ended = 0
      for (let i = 0; i < MAX_BATCHES; i++) {
        const over = await ctx.db.system('retention.sweep', (tx) => daysOver(tx, ctx.now(), BATCH), { name: 'browser_sign_ins.days_over' })
        for (const { orgId, id } of over) await ctx.db.withOrg(orgId, (tx) => signIns.timeIsOver(tx, id), { name: 'browser_sign_ins.time_is_over' })
        ended += over.length
        if (over.length < BATCH) break
      }
      let deleted = 0
      for (let i = 0; i < MAX_BATCHES; i++) {
        const n = await ctx.db.system('retention.sweep', (tx) => sweep(tx, ctx.now(), BATCH), { name: 'browser_sign_ins.sweep' })
        deleted += n
        if (n < BATCH) break
      }
      ctx.log.info('Sign-ins of the browser swept', { event: 'browser_sign_ins_sweep', ended, deleted })
    },
  })
}
