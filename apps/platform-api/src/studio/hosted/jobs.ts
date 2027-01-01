/**
 * The jobs of the trials (HST-1): `studio.trials.step` works on one at once, because somebody asked for something; `studio.trials.watch` looks every minute at each one that is
 * due, also after a program was stopped in the middle, and deletes machines that belong to no trial.
 */
import type { Db } from '@nexgile/db'
import type { JobRegistry } from '../../jobs/registry.ts'
import { registerDeletionStep, StepWaiting } from '../../privacy/deletion-job.ts'
import { TRIAL_STEP_JOB } from './service.ts'
import { removeStrangers, type TrialEnv, workOnTrial } from './steps.ts'
import { CALL_MS } from './store.ts'

export const TRIAL_WATCH_JOB = 'studio.trials.watch'
const EVERY_SECONDS = 60
/** So many trials at once, each for a while, and no new one after this time. */
const AT_ONCE = 5
const STAY_MS = 20_000
const LOOK_MS = 50_000
/** Another program has it now, and stops within this time or goes on with what is new. */
const WAIT_MS = 2_000

/** Until nothing is due for this trial, also when another program is just leaving it. */
export async function stepTrial(env: TrialEnv, id: string): Promise<void> {
  for (let turn = 0; turn < 5; turn++) {
    if ((await workOnTrial(env, id)) !== null) return
    const [row] = await env.db.system('studio.trials', (tx) => tx.named('studio.trials.is_due')<{ due: boolean }>`select next_at <= ${new Date(env.now())} as due from studio_trials where id = ${id}`, { name: 'studio.trials.is_due' })
    if (!row?.due) return
    await Bun.sleep(WAIT_MS)
  }
}

/** One look at all that are due. */
export async function watchTrials(env: TrialEnv): Promise<{ looked: number; strangers: number }> {
  const seen = new Set<string>()
  const until = performance.now() + LOOK_MS
  await Promise.all(
    Array.from({ length: AT_ONCE }, async () => {
      while (performance.now() < until) {
        const id = await workOnTrial(env, null, STAY_MS)
        if (id === null || seen.has(id)) return
        seen.add(id)
      }
    }),
  )
  await settleCalls(env.db, new Date(env.now()))
  return { looked: seen.size, strangers: await removeStrangers(env) }
}

/** Codes and passes that are over; and calls of models that nobody heard of any more, which count as if they had cost the most. */
async function settleCalls(db: Db, at: Date): Promise<void> {
  await db.system('studio.trials', (tx) => tx.named('studio.trials.old_passes')`delete from studio_trial_passes where expires_at < ${at}`, { name: 'studio.trials.old_passes' })
  const before = new Date(at.getTime() - CALL_MS)
  await db.system(
    'studio.trials',
    async (tx) => {
      // the trials come before their calls, as where one ends
      await tx.named('studio.trials.hold_for_old_calls')`
        select 1 from studio_trials t where exists (select 1 from studio_trial_calls c where c.org_id = t.org_id and c.trial_id = t.id and c.at < ${before}) order by t.org_id, t.id for no key update`
      await tx.named('studio.trials.old_calls')`
        with gone as (delete from studio_trial_calls where at < ${before} returning org_id, trial_id, usd),
          sums as (select org_id, trial_id, sum(usd) as usd from gone group by org_id, trial_id)
        update studio_trials t set spent_usd = t.spent_usd + s.usd from sums s where t.org_id = s.org_id and t.id = s.trial_id`
    },
    { name: 'studio.trials.settle' },
  )
}

export function registerStudioTrialJobs(registry: JobRegistry, envOf: () => TrialEnv): void {
  if (registry.has(TRIAL_STEP_JOB)) return
  registry.register(TRIAL_STEP_JOB, {
    samplePayload: { trial_id: '01a2273d-97a2-7000-9e62-918f72541c90' },
    maxAttempts: 3,
    handler: (payload) => stepTrial(envOf(), String(payload.trial_id)),
  })
  registry.register(TRIAL_WATCH_JOB, {
    samplePayload: {},
    schedule: { everySeconds: EVERY_SECONDS },
    maxAttempts: 1,
    async handler(_payload, ctx) {
      const { looked, strangers } = await watchTrials(envOf())
      if (strangers > 0) ctx.log.warn('Machines that belonged to no trial are deleted', { event: TRIAL_WATCH_JOB, looked, strangers })
    },
  })
}

/** When an organisation is deleted, its trial ends first: the rows go only after the place says that nothing is left. */
let isRegistered = false
export function registerTrialDeletionStep(): void {
  if (isRegistered) return
  isRegistered = true
  registerDeletionStep(
    'studio.trial',
    async ({ request, deps, now }) => {
      if (request.subjectType !== 'org') return
      const orgId = request.subjectId
      const left = await deps.db.withOrg(
        orgId,
        async (tx) => {
          await tx.named('studio.trials.org_ends')`
            update studio_trials set state = 'ending', state_at = ${now}, next_at = ${new Date(deps.now())}, tries = 0, problem = null, ended_why = 'organization', ended_by = null where org_id = ${orgId} and state not in ('ending', 'ended')`
          const [row] = await tx.named('studio.trials.org_left')<{ ended: number; open: number }>`select count(*) filter (where state = 'ended')::int as ended, count(*) filter (where state <> 'ended')::int as open from studio_trials where org_id = ${orgId}`
          return row!
        },
        { name: 'studio.trials.org_ends' },
      )
      if (left.open > 0) throw new StepWaiting('the end of its trial')
      return { trials: left.ended }
    },
    { subjects: ['org'] },
  )
}
