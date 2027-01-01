/** OLD-7: what publishing an old system needs of the process, and the jobs that main.ts registers. */
import type { AppDeps } from '../../http/deps.ts'
import type { JobRegistry } from '../../jobs/registry.ts'
import { createSpecsNotifier } from '../../notifications/producers.ts'
import { FULL_DEPTH_FLAG } from '../full-depth.ts'
import { OLD_SPECS_FLAG } from '../old-specs/events.ts'
import { RULE_DECISIONS_FLAG } from '../open-points/behaviour.ts'
import { OPEN_POINTS_FLAG } from '../open-points/service.ts'
import { RULE_SAMPLES_FLAG } from '../rule-samples/events.ts'
import { OLD_SYSTEM_FILES_FLAG } from './events.ts'
import { MAKE_ATTEMPTS, MAKE_JOB } from './service.ts'
import { makePublication, sweepPublicationFiles, type OldSystemFilesEnv } from './work.ts'

export const SWEEP_JOB = 'specs.old_system_files.sweep'
const SWEEP_EVERY_SECONDS = 86_400

export const oldSystemFilesEnv = (deps: AppDeps): OldSystemFilesEnv => ({
  db: deps.db,
  now: deps.now,
  objects: deps.objects,
  events: { audit: deps.auditSink, onActivityJob: (subscriber) => deps.metrics.specsActivityJobsEnqueued.inc({ subscriber }) },
  notifier: createSpecsNotifier(deps.notifier),
  enabled: (who) => deps.flags.isEnabled(OLD_SYSTEM_FILES_FLAG, who),
  // what a switch turns off is in no file either
  parts: (who) => ({ handbook: deps.flags.isEnabled(OLD_SPECS_FLAG, who), sample: deps.flags.isEnabled(RULE_SAMPLES_FLAG, who), decisions: deps.flags.isEnabled(OPEN_POINTS_FLAG, who) && deps.flags.isEnabled(RULE_DECISIONS_FLAG, who), reasonsFor: deps.flags.isEnabled(FULL_DEPTH_FLAG, who) ? who.userId : null }),
})

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

export function registerOldSystemFilesJobs(registry: JobRegistry, env: () => OldSystemFilesEnv): void {
  if (registry.has(MAKE_JOB)) return
  registry.register(MAKE_JOB, {
    samplePayload: { orgId: '01a2273d-97a2-7000-9e62-918f72541c90', publicationId: '01a2273d-97a2-7000-9e62-918f72541c94' },
    maxAttempts: MAKE_ATTEMPTS,
    async handler(payload, ctx) {
      const { orgId, publicationId } = payload as { orgId: string; publicationId: string }
      if (!UUID.test(orgId) || !UUID.test(publicationId)) throw new Error(`${MAKE_JOB}: the payload names no publication`)
      await makePublication({ ...env(), db: ctx.db, now: () => ctx.now().getTime() }, orgId, publicationId, ctx)
    },
  })
  registry.register(SWEEP_JOB, {
    samplePayload: {},
    schedule: { everySeconds: SWEEP_EVERY_SECONDS },
    maxAttempts: 3,
    async handler(_payload, ctx) {
      const deleted = await sweepPublicationFiles(ctx.db, env().objects, ctx.now().getTime())
      ctx.log.info('Files of published old systems swept', { event: 'specs.old_system_files.swept', deleted })
    },
  })
}
