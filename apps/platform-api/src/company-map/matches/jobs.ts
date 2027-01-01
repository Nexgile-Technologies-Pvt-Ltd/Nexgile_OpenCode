/**
 * ONE-3 (#2443): the jobs of matching (docs/agents/matching.md). `company_map.match_due` looks once a minute what this night, or a worker that was stopped, has left to do;
 * `company_map.match` does one match (work.ts). With `cloud.company_map` or `cloud.data_agent` off for an organisation no source of it is read.
 */
import { unlessHalted } from '../../authz/halted.ts'
import type { JobRegistry } from '../../jobs/registry.ts'
import { lookForMatches, MATCH_DUE_JOB, MATCH_JOB, type MatchEnv, workOnMatch } from './work.ts'

const DUE_EVERY_SECONDS = 60

export function registerMatchJobs(registry: JobRegistry, envOf: () => MatchEnv): void {
  if (registry.has(MATCH_JOB)) return
  registry.register(MATCH_JOB, {
    samplePayload: { runId: '0190a0a0-0000-7000-8000-000000000001' },
    maxAttempts: 3,
    // a large match takes a minute and up to two gigabytes in a process of its own: others have work too
    places: { most: (concurrency) => Math.max(1, Math.floor(concurrency / 8)) },
    handler: unlessHalted(async ({ runId }, ctx) => {
      const env = envOf()
      const { orgId } = ctx
      if (!orgId || typeof runId !== 'string' || !env.isOn(orgId) || !env.matchesOn(orgId)) return
      const state = await workOnMatch(env, orgId, runId, ctx.signal)
      ctx.log.info('Two lists of the company map were matched', { event: MATCH_JOB, run_id: runId, state })
    }),
  })
  registry.register(MATCH_DUE_JOB, {
    samplePayload: {},
    schedule: { everySeconds: DUE_EVERY_SECONDS },
    maxAttempts: 1,
    async handler(_payload, ctx) {
      const { due, again, dropped } = await lookForMatches(envOf())
      if (due + again + dropped > 0) ctx.log.info('Matches of the company map', { event: MATCH_DUE_JOB, due, again, dropped })
    },
  })
}
