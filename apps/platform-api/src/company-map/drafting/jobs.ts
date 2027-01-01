/** DRF-1 (#2446): the jobs of the agent that drafts the company map (work.ts). With `cloud.company_map` or `cloud.data_agent` off for an organisation nothing of it is asked. */
import { unlessHalted } from '../../authz/halted.ts'
import type { JobRegistry } from '../../jobs/registry.ts'
import { DRAFT_JOB, type DraftEnv } from './env.ts'
import { DRAFT_DUE_JOB, lookForDrafts, workOnDraft } from './work.ts'

const DUE_EVERY_SECONDS = 60

export function registerDraftJobs(registry: JobRegistry, envOf: () => DraftEnv): void {
  if (registry.has(DRAFT_JOB)) return
  registry.register(DRAFT_JOB, {
    samplePayload: { runId: '0190a0a0-0000-7000-8000-000000000001' },
    maxAttempts: 3,
    // one of them works for minutes, and others have work too
    places: { most: (concurrency) => Math.max(1, Math.floor(concurrency / 4)) },
    handler: unlessHalted(async ({ runId }, ctx) => {
      const env = envOf()
      const { orgId } = ctx
      if (!orgId || typeof runId !== 'string' || !env.isOn(orgId) || !env.mapIsOn(orgId)) return
      const state = await workOnDraft(env, orgId, runId, ctx.signal)
      if (state !== 'nothing' && state !== 'waiting' && state !== 'asking') env.metrics.draftsEnded.inc({ state })
      ctx.log.info('A draft of the company map', { event: DRAFT_JOB, run_id: runId, state })
    }),
  })
  registry.register(DRAFT_DUE_JOB, {
    samplePayload: {},
    schedule: { everySeconds: DUE_EVERY_SECONDS },
    maxAttempts: 1,
    async handler(_payload, ctx) {
      const { due, unanswered, dropped } = await lookForDrafts(envOf())
      if (due + unanswered + dropped > 0) ctx.log.info('Drafts of the company map', { event: DRAFT_DUE_JOB, due, unanswered, dropped })
    },
  })
}
