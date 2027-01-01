/**
 * DRF-5 (#2450): the jobs that look why an answer is wrong (work.ts, docs/cloud/company-map-wrong-answers.md). With `cloud.company_map` or `cloud.data_agent` off for an organisation nothing of it is
 * looked at; what waits goes on when both are on again.
 */
import { unlessHalted } from '../../authz/halted.ts'
import type { JobRegistry } from '../../jobs/registry.ts'
import type { WrongEnv } from './env.ts'
import { LOOK_JOB } from './order.ts'
import { lookForWrong, workOnWrong, WRONG_DUE_JOB } from './work.ts'

export function registerWrongJobs(registry: JobRegistry, envOf: () => WrongEnv): void {
  if (registry.has(LOOK_JOB)) return
  registry.register(LOOK_JOB, {
    samplePayload: { wrongId: '0190a0a0-0000-7000-8000-000000000001' },
    maxAttempts: 3,
    // it waits for a model and for sources: others have work too
    places: { most: (concurrency) => Math.max(1, Math.floor(concurrency / 4)) },
    handler: unlessHalted(async ({ wrongId }, ctx) => {
      const env = envOf()
      const { orgId } = ctx
      if (!orgId || typeof wrongId !== 'string' || !env.isOn(orgId) || !env.mapOn(orgId)) return
      const state = await workOnWrong(env, orgId, wrongId, ctx.signal)
      ctx.log.info('Somebody said that an answer is wrong', { event: LOOK_JOB, wrong_id: wrongId, state })
    }),
  })
  registry.register(WRONG_DUE_JOB, {
    samplePayload: {},
    schedule: { everySeconds: 60 },
    maxAttempts: 1,
    async handler(_payload, ctx) {
      const { again, settled, dropped } = await lookForWrong(envOf())
      if (again + settled + dropped > 0) ctx.log.info('Answers that somebody called wrong', { event: WRONG_DUE_JOB, again, settled, dropped })
    },
  })
}
