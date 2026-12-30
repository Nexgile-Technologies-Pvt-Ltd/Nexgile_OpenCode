/**
 * The jobs of the hosted Runtimes for real work (RDY-6): `studio.hosted.step` works on one at once, because somebody asked for something; `studio.hosted.watch` looks every minute at each one that is due, also after a
 * program was stopped in the middle, and deletes machines that belong to none. `studio.hosted.domain` and `studio.hosted.domains` do the same for the own names of customers.
 */
import type { JobRegistry } from '../../../jobs/registry.ts'
import { registerDeletionStep, StepWaiting } from '../../../privacy/deletion-job.ts'
import { type DomainsEnv, workOnDomain } from './domains.ts'
import { HOSTED_DOMAIN_JOB, HOSTED_STEP_JOB } from './service.ts'
import { type HostedEnv, removeHostedStrangers, workOnHosted } from './steps.ts'

export const HOSTED_WATCH_JOB = 'studio.hosted.watch'
export const HOSTED_DOMAINS_JOB = 'studio.hosted.domains'
const EVERY_SECONDS = 60
/** So many at once, each for a while, and no new one after this time. */
const AT_ONCE = 8
const STAY_MS = 20_000
const LOOK_MS = 50_000
/** Another program has it now, and stops within this time or goes on with what is new. */
const WAIT_MS = 2_000

/** Until nothing is due for this one, also when another program is just leaving it. */
export async function stepHosted(env: HostedEnv, id: string): Promise<void> {
  for (let turn = 0; turn < 5; turn++) {
    if ((await workOnHosted(env, id)) !== null) return
    const [row] = await env.db.system('studio.hosted', (tx) => tx.named('studio.hosted.is_due')<{ due: boolean }>`select coalesce(next_at <= ${new Date(env.now())}, false) as due from studio_hosted where id = ${id}`, { name: 'studio.hosted.is_due' })
    if (!row?.due) return
    await Bun.sleep(WAIT_MS)
  }
}

/** Each one that is due, once. */
async function each(work: () => Promise<string | null>, atOnce: number): Promise<number> {
  const seen = new Set<string>()
  const until = performance.now() + LOOK_MS
  await Promise.all(
    Array.from({ length: atOnce }, async () => {
      while (performance.now() < until) {
        const id = await work()
        if (id === null || seen.has(id)) return
        seen.add(id)
      }
    }),
  )
  return seen.size
}

export async function watchHosted(env: HostedEnv): Promise<{ looked: number; strangers: number }> {
  return { looked: await each(() => workOnHosted(env, null, STAY_MS), AT_ONCE), strangers: await removeHostedStrangers(env) }
}

const SAMPLE = '01a2273d-97a2-7000-9e62-918f72541c91'

export function registerStudioHostedJobs(registry: JobRegistry, envOf: () => HostedEnv, domainsOf: () => DomainsEnv | null): void {
  if (registry.has(HOSTED_STEP_JOB)) return
  registry.register(HOSTED_STEP_JOB, { samplePayload: { hosted_id: SAMPLE }, maxAttempts: 3, handler: (payload) => stepHosted(envOf(), String(payload.hosted_id)) })
  registry.register(HOSTED_WATCH_JOB, {
    samplePayload: {}, schedule: { everySeconds: EVERY_SECONDS }, maxAttempts: 1,
    async handler(_payload, ctx) {
      const { looked, strangers } = await watchHosted(envOf())
      if (strangers > 0) ctx.log.warn('Machines that belonged to no hosted Runtime are deleted', { event: HOSTED_WATCH_JOB, looked, strangers })
    },
  })
  registry.register(HOSTED_DOMAIN_JOB, {
    samplePayload: { hosted_id: SAMPLE }, maxAttempts: 3,
    async handler(payload) {
      const env = domainsOf()
      if (env) await workOnDomain(env, String(payload.hosted_id))
    },
  })
  registry.register(HOSTED_DOMAINS_JOB, {
    samplePayload: {}, schedule: { everySeconds: EVERY_SECONDS }, maxAttempts: 1,
    async handler() {
      const env = domainsOf()
      if (env) await each(() => workOnDomain(env), AT_ONCE)
    },
  })
}

/** When an organisation is deleted, its Runtime ends first: the rows go only after the place says that nothing is left. */
let isRegistered = false
export function registerHostedDeletionStep(): void {
  if (isRegistered) return
  isRegistered = true
  registerDeletionStep(
    'studio.hosted',
    async ({ request, deps, now }) => {
      if (request.subjectType !== 'org') return
      const orgId = request.subjectId
      const left = await deps.db.withOrg(
        orgId,
        async (tx) => {
          await tx.named('studio.hosted.org_ends')`
            update studio_hosted set state = 'ending', state_at = ${now}, next_at = ${new Date(deps.now())}, tries = 0, problem = null, stopped_why = null, ended_why = 'organization', ended_by = null where org_id = ${orgId} and state not in ('ending', 'ended')`
          const [row] = await tx.named('studio.hosted.org_left')<{ ended: number; open: number }>`select count(*) filter (where state = 'ended')::int as ended, count(*) filter (where state <> 'ended')::int as open from studio_hosted where org_id = ${orgId}`
          return row!
        },
        { name: 'studio.hosted.org_ends' },
      )
      if (left.open > 0) throw new StepWaiting('the end of its hosted Runtime')
      return { hosted: left.ended }
    },
    { subjects: ['org'] },
  )
}
