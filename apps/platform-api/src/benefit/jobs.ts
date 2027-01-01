/**
 * Works out the numbers once a day (CTL-11, docs/cloud/benefit.md, "Once a day"):
 *
 * - `benefit.due`, every quarter of an hour: the organisations whose day has ended since the last count, and those that asked for one, get a `benefit.run`; and
 *   what is older than the page can show is deleted.
 * - `benefit.run` reads the pull requests of the repositories that were not read today (`look.ts`), for a few minutes at a time, and then counts (`count.ts`). It
 *   goes on after a stop where it was, because each repository, and each pull request, is written down by itself. A Git host that does not answer holds
 *   nothing up: the count is made without it, the page says so, and the next look reads what happened since.
 *
 * With `cloud.adoption_numbers` off for an organisation nothing is read and nothing is counted. When it is on again, the days between are made up for.
 */
import type { OrgTx, Tx } from '@nexgile/db'
import { BENEFIT_LIMITS } from '@nexgile/platform-client'
import { isOpenOrg, unlessHalted } from '../authz/halted.ts'
import type { JobRegistry } from '../jobs/registry.ts'
import { dayText, localDayOf, parseDay, startOfDay } from '../modules/usage/local-days.ts'
import { countAll, monthsLater, reachOf } from './count.ts'
import type { BenefitEnv } from './env.ts'
import { lookAt } from './look.ts'
import { dueRepositories, peopleGone, readOrg } from './store.ts'

export const BENEFIT_RUN_JOB = 'benefit.run'
export const BENEFIT_DUE_JOB = 'benefit.due'
export const DUE_EVERY_SECONDS = 15 * 60
/** The day is over since so long: what a runner tells a little later is in it. */
const AFTER_MIDNIGHT_MS = 30 * 60_000
/** One run reads the hosts for so long, and then lets others work. */
const LOOK_MS = 4 * 60_000
const REPOSITORIES_AT_ONCE = 3
export const AGAIN_MS = 6 * 3_600_000

/** `asked`: the count that somebody asked for has its own job, also when the one of the day has just been there. */
export async function orderCount(env: Pick<BenefitEnv, 'queue'>, orgId: string, o: { key: string; at: Date }, tx?: OrgTx): Promise<void> {
  await env.queue.enqueue({ kind: BENEFIT_RUN_JOB, orgId, payload: {}, runAt: o.at, dedupeKey: `benefit:${orgId}:${o.key}`, maxAttempts: 5 }, tx)
}

interface Standing {
  orgId: string
  timeZone: string
  countedUntil: string | null
  askedAt: Date | null
}

/** Orders what is due. Two copies of the platform that look at the same moment order it once. */
export async function orderDue(env: BenefitEnv, signal?: AbortSignal): Promise<number> {
  const now = env.now()
  const rows = await env.db.system('benefit.due', (tx: Tx) => tx.named('benefit.due')<Standing>`
    select o.id as "orgId", coalesce(o.settings->>'timeZone', 'UTC') as "timeZone", b.counted_until::text as "countedUntil", b.asked_at as "askedAt" from organizations o left join benefit_orgs b on b.org_id = o.id where ${isOpenOrg(tx, tx.fragment`o.id`)} order by o.id`, { name: 'benefit.due' })
  let ordered = 0
  for (const { orgId, timeZone, countedUntil, askedAt } of rows) {
    if (signal?.aborted) break
    if (!env.isOn(orgId)) continue
    // the last day that is over since long enough
    const until = dayText(localDayOf(new Date(startOfDay(localDayOf(new Date(now - AFTER_MIDNIGHT_MS), timeZone), timeZone).getTime() - 1), timeZone))
    if (askedAt === null && countedUntil !== null && countedUntil >= until) continue
    // One that is under way orders its own next step. One that failed for good is ordered again after some hours
    await orderCount(env, orgId, { key: `${askedAt ? `asked:${askedAt.getTime()}` : until}:${Math.floor(now / AGAIN_MS)}`, at: new Date(now) })
    ordered += 1
  }
  return ordered
}

/** What the page cannot show any more, of every organisation, also of those whose switch is off. */
export async function forgetOld(env: Pick<BenefitEnv, 'db' | 'now'>): Promise<number> {
  const oldest = monthsLater(new Date(env.now()).toISOString().slice(0, 10), -BENEFIT_LIMITS.months)
  return env.db.system('benefit.due', async (tx) => {
    const before = parseDay(oldest)
    const at = new Date(Date.UTC(before.year, before.month - 1, before.day))
    const [gone] = await tx.named('benefit.old')<{ n: number }>`
      with a as (delete from benefit_days where day < ${oldest}::date returning 1), b as (delete from benefit_sums where day < ${oldest}::date returning 1),
        c as (delete from benefit_people where starts_on < ${oldest}::date - 7 returning 1), d as (delete from benefit_threads where ended_at < ${at} returning 1), e as (delete from benefit_requests where ended_at < ${at} returning 1)
      select ((select count(*) from a) + (select count(*) from b) + (select count(*) from c) + (select count(*) from d) + (select count(*) from e))::int as n`
    return gone!.n
  }, { name: 'benefit.forget_old' })
}

/** One run. False: there was not enough time to read everything, and the next one goes on. */
export async function runCount(env: BenefitEnv, orgId: string, signal?: AbortSignal): Promise<boolean> {
  const began = env.now()
  const started = Date.now()
  const isOver = () => signal?.aborted === true || Date.now() - started > LOOK_MS
  const { due, reach } = await env.db.withOrg(orgId, async (tx) => {
    const org = await readOrg(tx)
    const reach = await reachOf(tx, org, new Date(began))
    // read since the day began, and since somebody asked for all of it
    const before = new Date(Math.max(startOfDay(parseDay(reach.today), reach.timeZone).getTime(), org.askedAt?.getTime() ?? 0))
    return { reach, due: await dueRepositories(tx, env.providersOf(orgId), { before, from: reach.beganOn, now: new Date(began) }) }
  }, { name: 'benefit.begin' })
  let isDone = true
  const left = [...due]
  await Promise.all(Array.from({ length: Math.min(REPOSITORIES_AT_ONCE, left.length) }, async () => {
    for (let one = left.shift(); one !== undefined; one = left.shift()) {
      if (isOver() || !(await lookAt(env, orgId, one, { from: reach.beganOn, timeZone: reach.timeZone }, isOver))) isDone = false
    }
  }))
  if (!isDone) return false
  const gone = await peopleGone(env.db, orgId, startOfDay(parseDay(reach.from), reach.timeZone))
  await env.db.withOrg(orgId, (tx) => countAll(tx, new Date(env.now()), gone), { name: 'benefit.count' })
  env.log.info('The numbers of an organisation were worked out', { event: 'benefit.counted', org_id: orgId, repositories: due.length, duration_ms: Date.now() - started })
  return true
}

export function registerBenefitJobs(registry: JobRegistry, envOf: () => BenefitEnv): void {
  if (registry.has(BENEFIT_RUN_JOB)) return
  registry.register(BENEFIT_RUN_JOB, {
    samplePayload: {},
    maxAttempts: 5,
    places: { most: (concurrency) => Math.max(1, Math.floor(concurrency / 4)) },
    handler: unlessHalted(async (_payload, ctx) => {
      const env = envOf()
      if (!ctx.orgId || !env.isOn(ctx.orgId)) return
      if (!(await runCount(env, ctx.orgId, ctx.signal))) await orderCount(env, ctx.orgId, { key: `on:${env.now()}`, at: new Date(env.now()) })
    }),
  })
  registry.register(BENEFIT_DUE_JOB, {
    samplePayload: {},
    schedule: { everySeconds: DUE_EVERY_SECONDS },
    maxAttempts: 1,
    async handler(_payload, ctx) {
      const env = envOf()
      const ordered = await orderDue(env, ctx.signal)
      const forgotten = await forgetOld(env)
      if (ordered + forgotten > 0) ctx.log.info('The numbers of organisations are due', { event: BENEFIT_DUE_JOB, ordered, forgotten })
    },
  })
}
