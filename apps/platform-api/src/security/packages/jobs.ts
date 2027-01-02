/**
 * The jobs of the packages of repositories (SCN-4). Every five minutes: a place for the default branch of each repository, and none for one that was taken
 * away. Every minute: the places whose time has come, the files of weaknesses whose day is over, and the repositories that were not compared with the newest
 * weaknesses yet. Each may run twice, at the same time too: the rows say what is done.
 */
import type { OrgTx } from '@nexgile/db'
import type { PackageEcosystem } from '@nexgile/shared/lock-packages'
import { z } from 'zod'
import { isOpenOrg, unlessHalted } from '../../authz/halted.ts'
import { type JobRegistry, RetryJobAt } from '../../jobs/registry.ts'
import type { GitEvent, GitEventBus } from '../../modules/git/event-bus.ts'
import { PUSH_EVENTS, pushOf } from '../../modules/git/push.ts'
import { ADVISORY_ECOSYSTEMS, ADVISORY_LIMITS, readAdvisories } from './advisories.ts'
import type { PackagesEnv } from './env.ts'
import { lookAt } from './look.ts'
import { type NewsDeps, tellNews } from './news.ts'
import { readPlace } from './read.ts'

export const PLACES_JOB = 'security.packages_places'
export const PACKAGES_DUE_JOB = 'security.packages_due'
export const PACKAGES_READ_JOB = 'security.packages_read'
export const PACKAGES_LOOK_JOB = 'security.packages_look'
export const ADVISORIES_READ_JOB = 'security.advisories_read'
export const PACKAGES_SUBSCRIBER = 'security.packages'
const ATTEMPTS = 5
/** One job compares repositories with the weaknesses so long; the next one goes on. */
const LOOK_MS = 4 * 60_000
/** Whoever takes a place out of the list of those that are due has so long to read it. */
const TAKEN_MS = 10 * 60_000
/** After so long nobody believes any more that the job that was asked for still waits. */
export const ASKED_MS = TAKEN_MS

const OfPlace = z.object({ placeId: z.uuid() })
const OfEcosystem = z.object({ ecosystem: z.enum(ADVISORY_ECOSYSTEMS) })

export async function askForPlace({ queue, now }: Pick<PackagesEnv, 'queue' | 'now'>, tx: OrgTx, placeId: string, isSoon = false): Promise<void> {
  const at = new Date(now())
  // A job that waits reads what the Git host has when it starts: one is enough for any number of pushes
  const asked = await tx.named('security.packages_asked')<{ id: string }>`
    update security_package_places set asked_at = ${at} where org_id = ${tx.orgId} and id = ${placeId} and (asked_at is null or asked_at <= ${new Date(at.getTime() - ASKED_MS)}) returning id`
  if (asked.length > 0) await queue.enqueue({ kind: PACKAGES_READ_JOB, orgId: tx.orgId, payload: { placeId }, maxAttempts: ATTEMPTS, isSoon }, tx)
}

/** The place of the default branch of a repository; made when it is not there. Null: it has no default branch, or is not connected any more. */
export async function mainPlaceOf(tx: OrgTx, repositoryId: string, now: Date): Promise<string | null> {
  const [row] = await tx.named('security.packages_main')<{ id: string }>`
    insert into security_package_places (org_id, id, repository_id, kind, ref_type, ref_name, next_read_at, created_at)
    select r.org_id, ${Bun.randomUUIDv7()}, r.id, 'main', 'branch', r.default_branch, ${now}, ${now} from repositories r where r.org_id = ${tx.orgId} and r.id = ${repositoryId} and r.removed_at is null and r.default_branch <> ''
    on conflict (org_id, repository_id) where kind = 'main' do update set ref_name = excluded.ref_name returning id`
  return row?.id ?? null
}

/**
 * Somebody looks at the page, and repositories wait for their first reading: those without a place get one, and the first ones are read now. Else an
 * organisation that has just turned this on, or connected its Git host, sees nothing for minutes.
 */
export async function beginReading(env: Pick<PackagesEnv, 'queue' | 'now' | 'limits'>, tx: OrgTx): Promise<void> {
  const now = new Date(env.now())
  const rows = await tx.named('security.packages_begin')<{ id: string }>`
    with missing as (insert into security_package_places (org_id, id, repository_id, kind, ref_type, ref_name, next_read_at, created_at)
      select r.org_id, gen_random_uuid(), r.id, 'main', 'branch', r.default_branch, ${now}, ${now} from repositories r where r.org_id = ${tx.orgId} and r.removed_at is null and r.default_branch <> ''
        and not exists (select 1 from security_package_places p where p.org_id = r.org_id and p.repository_id = r.id and p.kind = 'main')
      on conflict (org_id, repository_id) where kind = 'main' do nothing returning id)
    select id from missing limit ${env.limits.dueOfOne}`
  for (const { id } of rows) await askForPlace(env, tx, id, true)
}

/** Places for repositories that have none, and none for those that are gone. Answers how many came. */
export async function keepPlaces(env: PackagesEnv): Promise<number> {
  const now = new Date(env.now())
  const missing = await env.db.system(
    'security.findings',
    async (tx) => {
      await tx.named('security.packages_left')`delete from security_package_places p using repositories r where r.org_id = p.org_id and r.id = p.repository_id and r.removed_at is not null`
      return tx.named('security.packages_missing')<{ orgId: string; ids: string[] }>`
        select r.org_id as "orgId", jsonb_agg(r.id) as ids from repositories r where r.removed_at is null and r.default_branch <> '' and not exists (select 1 from security_package_places p where p.org_id = r.org_id and p.repository_id = r.id and p.kind = 'main') group by r.org_id`
    },
    { name: 'security.packages_missing' },
  )
  let made = 0
  for (const { orgId, ids } of missing) {
    if (!env.findings.isOn(orgId)) continue
    await env.db.withOrg(orgId, async (tx) => {
      for (const id of ids) if (await mainPlaceOf(tx, id, now)) made++
    }, { name: 'security.packages_main' })
  }
  return made
}

/** Asks for the places whose time has come, so many of one organisation at most: a Git host answers only so many questions an hour. */
export async function askForDuePlaces(env: PackagesEnv): Promise<number> {
  const now = new Date(env.now())
  const waiting = await env.db.system(
    'security.findings',
    (tx) => tx.named('security.packages_due_orgs')<{ orgId: string }>`select p.org_id as "orgId" from security_package_places p where p.next_read_at <= ${now} and ${isOpenOrg(tx, tx.fragment`p.org_id`)} group by p.org_id order by min(p.next_read_at) limit 1000`,
    { name: 'security.packages_due_orgs' },
  )
  let asked = 0
  for (const { orgId } of waiting) {
    const isOn = env.findings.isOn(orgId)
    if (isOn && asked >= env.limits.dueAtOnce) continue
    asked += await env.db.withOrg(
      orgId,
      async (tx) => {
        // Where the switch is off nothing is read, and it is asked again tomorrow
        const due = await tx.named('security.packages_due')<{ id: string }>`
          update security_package_places set next_read_at = ${new Date(now.getTime() + (isOn ? TAKEN_MS : env.limits.everyMs))} where org_id = ${orgId} and id = any(array(
            select id from security_package_places where org_id = ${orgId} and next_read_at <= ${now} order by first_read_at is not null, next_read_at limit ${isOn ? env.limits.dueOfOne : 1000} for update skip locked)) returning id`
        if (isOn) for (const { id } of due) await askForPlace(env, tx, id)
        return isOn ? due.length : 0
      },
      { name: 'security.packages_due' },
    )
  }
  return asked
}

/** The files of weaknesses of the systems that somebody uses, one after the other. Answers which one is read now. */
export async function askForDueAdvisories(env: PackagesEnv): Promise<PackageEcosystem | null> {
  if (env.advisoriesUrl === null) return null
  const now = new Date(env.now())
  const [due] = await env.db.system(
    'security.findings',
    async (tx) => {
      await tx.named('security.advisories_used')`
        insert into advisory_reads (ecosystem, next_read_at) select n.ecosystem, ${now} from jsonb_array_elements_text(${JSON.stringify(ADVISORY_ECOSYSTEMS)}::text::jsonb) as n(ecosystem)
        where not exists (select 1 from advisory_reads r where r.ecosystem = n.ecosystem) and exists (select 1 from security_package_files f where f.ecosystem = n.ecosystem) on conflict (ecosystem) do nothing`
      return tx.named('security.advisories_due')<{ ecosystem: PackageEcosystem }>`
        update advisory_reads set next_read_at = ${new Date(now.getTime() + ADVISORY_LIMITS.readMs)} where ecosystem = (
          select ecosystem from advisory_reads where next_read_at <= ${now} and not exists (select 1 from advisory_reads where reading_until > ${now}) order by next_read_at, ecosystem limit 1 for update skip locked) returning ecosystem`
    },
    { name: 'security.advisories_due' },
  )
  if (!due) return null
  await env.queue.enqueue({ kind: ADVISORIES_READ_JOB, payload: { ecosystem: due.ecosystem }, maxAttempts: ATTEMPTS })
  return due.ecosystem
}

/** Organisations with a repository that was not compared with the newest weaknesses, or with news that nobody was told, and that nobody looks at now: two looks would only wait for each other. */
async function askForLooks(env: PackagesEnv): Promise<number> {
  const orgs = await env.db.system(
    'security.findings',
    (tx) => tx.named('security.packages_behind')<{ orgId: string }>`
      select b."orgId" from (select p.org_id as "orgId" from security_package_places p where p.kind = 'main' and p.first_read_at is not null and (p.advisories_at is null or p.advisories_at < (select max(changed_at) from advisory_reads)) and exists (select 1 from advisory_reads where changed_at is not null)
      union select org_id from security_package_notices where told_at is null) b
      where not exists (select 1 from jobs j where j.org_id = b."orgId" and j.kind = ${PACKAGES_LOOK_JOB} and j.status in ('queued', 'running')) and ${isOpenOrg(tx, tx.fragment`b."orgId"`)} limit 1000`,
    { name: 'security.packages_behind' },
  )
  let asked = 0
  for (const { orgId } of orgs) {
    if (!env.findings.isOn(orgId)) continue
    await env.queue.enqueue({ kind: PACKAGES_LOOK_JOB, orgId, payload: {}, maxAttempts: 1 })
    asked++
  }
  return asked
}

/** Compares the repositories of an organisation with the newest weaknesses, as many as the time allows. Answers how many. */
export async function lookAround(env: PackagesEnv, orgId: string, signal?: AbortSignal): Promise<number> {
  if (!env.findings.isOn(orgId)) return 0
  const until = env.now() + LOOK_MS
  const behind = await env.db.withOrg(
    orgId,
    (tx) => tx.named('security.packages_behind_of')<{ id: string }>`
      select id from security_package_places where org_id = ${orgId} and kind = 'main' and first_read_at is not null and (advisories_at is null or advisories_at < (select max(changed_at) from advisory_reads)) order by advisories_at nulls first, id`,
    { name: 'security.packages_behind_of' },
  )
  let looked = 0
  for (const { id } of behind) {
    if (signal?.aborted || env.now() >= until) break
    if (await lookAt(env, orgId, id)) looked++
  }
  return looked
}

/** A push to the default branch or to one that is marked, and a marked tag that moved: read at once. Answers the places. */
export async function followPush(env: PackagesEnv, e: GitEvent): Promise<string[]> {
  const push = pushOf(e)
  const { repositoryId } = e
  if (!push || !repositoryId || !env.findings.isOn(e.orgId)) return []
  const now = new Date(env.now())
  return env.db.withOrg(
    e.orgId,
    async (tx) => {
      const [repository] = await tx.named('security.packages_pushed')<{ defaultBranch: string | null }>`select default_branch as "defaultBranch" from repositories where org_id = ${e.orgId} and id = ${repositoryId} and removed_at is null`
      if (!repository) return []
      const main = push.branch !== null && push.branch === (push.defaultBranch ?? repository.defaultBranch) ? await mainPlaceOf(tx, repositoryId, now) : null
      const marked = await tx.named('security.packages_pushed_marked')<{ id: string }>`
        select id from security_package_places where org_id = ${e.orgId} and repository_id = ${repositoryId} and kind = 'marked' and ref_type = ${push.branch === null ? 'tag' : 'branch'} and ref_name = ${push.branch ?? push.tag}`
      const ids = [...(main ? [main] : []), ...marked.map(({ id }) => id)]
      for (const id of ids) {
        await tx.named('security.packages_soon')`update security_package_places set next_read_at = ${new Date(now.getTime() + TAKEN_MS)} where org_id = ${e.orgId} and id = ${id}`
        await askForPlace(env, tx, id, true)
      }
      return ids
    },
    { name: 'security.packages_pushed' },
  )
}

export const followPackagePushes = (env: PackagesEnv, bus: GitEventBus): (() => void) => bus.subscribe(PACKAGES_SUBSCRIBER, { events: PUSH_EVENTS }, async (e) => void (await followPush(env, e)))

export function registerPackageJobs(registry: JobRegistry, env: PackagesEnv, news: NewsDeps): void {
  if (registry.has(PACKAGES_READ_JOB)) return
  registry.register(PLACES_JOB, {
    samplePayload: {}, schedule: { everySeconds: 300 }, maxAttempts: 1,
    async handler(_payload, ctx) {
      const made = await keepPlaces(env)
      if (made > 0) ctx.log.info('The packages of more repositories are read from now on', { event: 'security.packages.places', places: made })
    },
  })
  registry.register(PACKAGES_DUE_JOB, {
    samplePayload: {}, schedule: { everySeconds: 60 }, maxAttempts: 1,
    async handler() {
      await askForDuePlaces(env)
      await askForDueAdvisories(env)
      await askForLooks(env)
    },
  })
  registry.register(PACKAGES_READ_JOB, {
    samplePayload: { placeId: '01934f5e-7a1b-7c3d-8e9f-0000000000f1' }, maxAttempts: ATTEMPTS,
    handler: unlessHalted(async (payload, ctx) => {
      const { placeId } = OfPlace.parse(payload)
      const read = ctx.orgId ? await readPlace(env, ctx.orgId, placeId, ctx.signal) : 'none'
      if (typeof read === 'object') throw new RetryJobAt(read.heldUntil, 'another copy reads this repository')
    }),
  })
  registry.register(PACKAGES_LOOK_JOB, {
    samplePayload: {}, maxAttempts: 1,
    handler: unlessHalted(async (_payload, ctx) => {
      if (!ctx.orgId) return
      await lookAround(env, ctx.orgId, ctx.signal)
      const told = ctx.signal.aborted ? 0 : await tellNews(news, ctx.orgId, { key: ctx.jobId })
      if (told > 0) ctx.log.info('People were told of a weakness that became known', { event: 'security.packages.told', org_id: ctx.orgId, people: told })
    }),
  })
  registry.register(ADVISORIES_READ_JOB, {
    samplePayload: { ecosystem: 'npm' }, maxAttempts: ATTEMPTS,
    async handler(payload, ctx) {
      const read = await readAdvisories(env, OfEcosystem.parse(payload).ecosystem, ctx.signal)
      if (typeof read === 'object') throw new RetryJobAt(read.heldUntil, 'another copy reads the weaknesses')
    },
  })
}
