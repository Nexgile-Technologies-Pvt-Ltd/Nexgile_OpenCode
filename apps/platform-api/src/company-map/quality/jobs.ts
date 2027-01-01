/**
 * PRV-2 (#2477): the jobs that measure the company map (work.ts, docs/cloud/company-map-quality.md). With `cloud.company_map` or `cloud.data_agent` off for an organisation nothing of it is asked; what
 * waits goes on when both are on again.
 */
import { unlessHalted } from '../../authz/halted.ts'
import type { JobRegistry } from '../../jobs/registry.ts'
import type { QualityEnv } from './env.ts'
import { MEASURE_JOB } from './order.ts'
import { lookForMeasures, MEASURE_DUE_JOB, workOnMeasure } from './work.ts'

/** `then`: what goes on as soon as a measurement is done, because the new version can count from now on. */
export function registerQualityJobs(registry: JobRegistry, envOf: () => QualityEnv, then: (orgId: string) => Promise<unknown> = async () => undefined): void {
  if (registry.has(MEASURE_JOB)) return
  registry.register(MEASURE_JOB, {
    samplePayload: { measureId: '0190a0a0-0000-7000-8000-000000000001' },
    maxAttempts: 3,
    // it waits for a model for minutes: others have work too
    places: { most: (concurrency) => Math.max(1, Math.floor(concurrency / 4)) },
    handler: unlessHalted(async ({ measureId }, ctx) => {
      const env = envOf()
      const { orgId } = ctx
      if (!orgId || typeof measureId !== 'string' || !env.isOn(orgId) || !env.mapOn(orgId)) return
      const state = await workOnMeasure(env, orgId, measureId, ctx.signal)
      if (state === 'done') await then(orgId)
      ctx.log.info('Questions with known answers were asked', { event: MEASURE_JOB, measure_id: measureId, state })
    }),
  })
  registry.register(MEASURE_DUE_JOB, {
    samplePayload: {},
    schedule: { everySeconds: 60 },
    maxAttempts: 1,
    async handler(_payload, ctx) {
      const { again, begun, dropped } = await lookForMeasures(envOf())
      if (again + begun + dropped > 0) ctx.log.info('Measurements of the company map', { event: MEASURE_DUE_JOB, again, begun, dropped })
    },
  })
}
