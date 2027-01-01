/**
 * The jobs of environments (MCH-3), in the worker role:
 * - `environments.pass`, every 5 seconds: begins what is due (due.ts) and takes each build one step further (advance.ts);
 * - `environments.propose`, ordered by the pass: takes a proposal ("Write it for me", propose/run.ts) as far as it goes, which may be minutes of a model;
 * - `environments.copy`, asked for by a build whose machine has stopped: copies its disk (copy.ts);
 * - `environments.changed`, asked for by a push that does not say which files it changed (pushes.ts);
 * - `environments.clean`, every 5 minutes: what nobody needs any more (clean.ts);
 * - `runners.copies`, every 30 minutes: copies that no row names (modules/runners/copies-sweep.ts).
 * A pass that runs longer than five seconds overlaps with the next one; the claims of the builds keep them apart.
 */
import { createJobQueue } from '@nexgile/db'
import type { JobRegistry } from '../jobs/registry.ts'
import { COPIES_SWEEP_JOB, COPIES_SWEEP_SECONDS, keepCopies, sweepCopies } from '../modules/runners/copies-sweep.ts'
import { advanceBuilds, COPY_JOB } from './advance.ts'
import { cleanEnvironments, copiesOfBuilds } from './clean.ts'
import { copyDisk } from './copy.ts'
import { beginDueBuilds } from './due.ts'
import type { EnvironmentsEnv } from './env.ts'
import type { ProposalsEnv } from './propose/env.ts'
import { orderProposals, PROPOSE_JOB, workOnProposal } from './propose/run.ts'
import { dueProposals } from './propose/store.ts'
import { type ChangedDeps, registerChangedJob } from './pushes.ts'

export const PASS_JOB = 'environments.pass'
export const PASS_SECONDS = 5
export const CLEAN_JOB = 'environments.clean'
export const CLEAN_SECONDS = 300

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export function registerEnvironmentJobs(registry: JobRegistry, deps: { env: () => EnvironmentsEnv; proposals: () => ProposalsEnv; host: ChangedDeps['host'] }): void {
  registry.register(PASS_JOB, {
    samplePayload: {},
    maxAttempts: 1,
    schedule: { everySeconds: PASS_SECONDS },
    async handler(_payload, ctx) {
      const env = deps.env()
      const queue = createJobQueue(ctx.db)
      const begun = await beginDueBuilds(env)
      const { builds, failed } = await advanceBuilds(env, queue)
      await orderProposals(env, queue, await dueProposals(env.db, new Date(env.now())))
      if (begun > 0 || failed > 0) ctx.log.info('Environments were looked at', { event: 'environments_pass', begun, builds, failed })
    },
  })
  registry.register(COPY_JOB, {
    samplePayload: { build_id: '01934f5e-7a1b-7c3d-8e9f-00000000000b' },
    maxAttempts: 1,
    async handler(payload, ctx) {
      if (!ctx.orgId || typeof payload.build_id !== 'string' || !UUID.test(payload.build_id)) return
      await copyDisk(deps.env(), ctx.orgId, payload.build_id, ctx.signal)
    },
  })
  registry.register(PROPOSE_JOB, {
    samplePayload: { proposal_id: '01934f5e-7a1b-7c3d-8e9f-00000000000c' },
    maxAttempts: 1,
    // each waits for a model for minutes: the other work goes on beside them
    places: { most: (concurrency) => Math.max(1, Math.floor(concurrency / 4)) },
    async handler(payload, ctx) {
      if (!ctx.orgId || typeof payload.proposal_id !== 'string' || !UUID.test(payload.proposal_id)) return
      await workOnProposal(deps.proposals(), ctx.orgId, payload.proposal_id, ctx.signal)
    },
  })
  registerChangedJob(registry, deps)
  registry.register(CLEAN_JOB, {
    samplePayload: {},
    maxAttempts: 1,
    schedule: { everySeconds: CLEAN_SECONDS },
    async handler(_payload, ctx) {
      const done = await cleanEnvironments(deps.env())
      if (done.copies + done.builds + done.environments + done.proposals > 0) ctx.log.info('Old builds of environments were deleted', { event: 'environments_cleaned', ...done })
    },
  })
  keepCopies('environments', copiesOfBuilds)
  registry.register(COPIES_SWEEP_JOB, {
    samplePayload: {},
    maxAttempts: 1,
    schedule: { everySeconds: COPIES_SWEEP_SECONDS },
    async handler(_payload, ctx) {
      const env = deps.env()
      if (env.machines) await sweepCopies({ db: ctx.db, copies: env.machines.copies, logger: env.logger, now: env.now })
    },
  })
}
