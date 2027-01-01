/**
 * Searches that begin by themselves (SCN-2). `code_search.due`, every half a minute, takes the repositories whose night has come, and those to
 * whose version branch something was pushed. Each night what changed is read, each month all of it, and nothing begins when nothing changed: the head of
 * the branch is asked for first, at the Git host, before a workspace is woken.
 *
 * A night is noted as over only when its search has begun. When this process ends in between, or the Git host gives no answer, somebody looks again a quarter of an hour later, for
 * as long as it is night.
 *
 * The same job calls searches at which nobody works any more though they are not over.
 */
import type { OrgTx, Tx } from '@nexgile/db'
import { branchMatches } from '../../automations/triggers/branches.ts'
import { nextNight } from '../../environments/times.ts'
import { isApiError } from '../../http/errors.ts'
import type { JobRegistry } from '../../jobs/registry.ts'
import type { GitEvent, GitEventBus } from '../../modules/git/event-bus.ts'
import { PUSH_EVENTS, pushOf } from '../../modules/git/push.ts'
import { connected, SourceError } from '../../wiki/source.ts'
import type { SearchEnv } from './env.ts'
import { headOfBranch } from './estimate.ts'
import { BY_ITSELF, continueSearch, startSearch } from './service.ts'
import { enqueueRun, lastCompleted, newestSearch, openSearch, repositoryRow, type SearchRow, settingsOf, type SettingsRow } from './store.ts'

export const DUE_JOB = 'code_search.due'
export const PUSH_SUBSCRIBER = 'code_search.pushes'
const EVERY_SECONDS = 30
const IN_A_LOOK = 100
const AGAIN_MS = 15 * 60_000
/** So long after its time a night is given up. */
const NIGHT_MS = 4 * 3_600_000
/** Several pushes one after the other are one search. */
const AFTER_PUSH_MS = 5 * 60_000
const MONTH_DAYS = 30
/** Longer than anybody holds a search and than the pauses between tries. */
const LOST_MS = 10 * 60_000

export interface Due {
  orgId: string
  repositoryId: string
  search: SettingsRow['search']
}

const isDue = (at: Date | null, now: number): boolean => at !== null && at.getTime() <= now

/** Begins what is due in every organisation. Returns how many searches began. */
export async function beginDueSearches(env: SearchEnv, signal?: AbortSignal): Promise<number> {
  const at = new Date(env.now())
  const due = await env.db.system(
    'security.searches',
    (tx: Tx) => tx.named('code_search.due')<Due>`
      select s.org_id as "orgId", s.repository_id as "repositoryId", s.search from code_search_settings s
        join organizations o on o.id = s.org_id join repositories r on r.org_id = s.org_id and r.id = s.repository_id
      where least(s.next_at, s.version_due_at) <= ${at} and o.suspended_at is null and o.key_locked_at is null and o.deleted_at is null and r.removed_at is null
      order by least(s.next_at, s.version_due_at) limit ${IN_A_LOOK}`,
    { name: 'code_search.due' },
  )
  let begun = 0
  for (const one of due) {
    if (signal?.aborted) break
    try {
      if (await beginDue(env, one)) begun++
    } catch (err) {
      env.logger.error('A search that was due could not begin', { event: 'code_search.due_failed', org_id: one.orgId, repository_id: one.repositoryId, error: err instanceof Error ? err.name : 'error' })
    }
  }
  return begun
}

/**
 * Searches at which nobody works and that no job will call: the queue lost it, or gave up while the database was away. A search that is well says so every few
 * seconds, and one that waits has a job for that time. Two who look at the same moment are one. Returns how many.
 */
export async function callLostSearches(env: SearchEnv, signal?: AbortSignal): Promise<number> {
  const before = new Date(env.now() - LOST_MS)
  const lost = await env.db.system(
    'security.searches',
    (tx: Tx) => tx.named('code_search.lost')<{ orgId: string; id: string }>`
      select org_id as "orgId", id from code_searches
      where status in ('queued', 'running', 'stopping') and updated_at < ${before} and (held_until is null or held_until < ${before}) and (waits_until is null or waits_until < ${before})
      order by updated_at limit ${IN_A_LOOK}`,
    { name: 'code_search.lost' },
  )
  for (const { orgId, id } of lost) {
    if (signal?.aborted) break
    await env.db.withOrg(orgId, (tx) => enqueueRun(tx, id, `lost:${Math.floor(env.now() / LOST_MS)}`), { name: 'code_search.call_lost' })
  }
  return lost.length
}

type Reason = 'version' | 'night'
interface Look {
  reason: Reason
  branch: string
  settings: SettingsRow
  base: SearchRow | null
  /** The last one that read everything is a month old, or there is none. */
  isMonth: boolean
}

export async function beginDue(env: SearchEnv, { orgId, repositoryId, search }: Due): Promise<boolean> {
  const now = env.now()
  const found = await env.db.withOrg(
    orgId,
    async (tx) => {
      const settings = await settingsOf(tx, repositoryId, search, { lock: true })
      const reason: Reason | null = !settings ? null : isDue(settings.versionDueAt, now) ? 'version' : isDue(settings.nextAt, now) ? 'night' : null
      if (!settings || !reason) return null
      // whoever looks after us does not look at the same moment
      await putOff(tx, settings, reason, new Date(now + AGAIN_MS))
      const repository = await repositoryRow(tx, repositoryId)
      const branch = reason === 'version' ? settings.versionDueBranch : (repository?.defaultBranch ?? null)
      if (!env.enabled(orgId) || !env.hasRunners(orgId) || !repository || branch === null) return (await isOver(tx, settings, reason, now)), null
      const base = await lastCompleted(tx, repositoryId, search, [branch, repository.defaultBranch ?? branch])
      const [whole] = await tx.named('code_search.last_whole')<{ at: Date }>`
        select max(finished_at) as at from code_searches where org_id = ${tx.orgId} and repository_id = ${repositoryId} and search = ${search} and scope = 'all' and status = 'completed'`
      const isMonth = reason === 'night' && settings.eachMonth && (!whole?.at || now - whole.at.getTime() > (MONTH_DAYS - 1) * 86_400_000)
      return { repository, look: { reason, branch, settings, base, isMonth } satisfies Look }
    },
    { name: 'code_search.due_look' },
  )
  if (!found) return false
  const { repository, look } = found
  let isSame = false
  try {
    const head = await headOfBranch(connected(env.source, orgId, repository), look.branch)
    isSame = look.base !== null && look.base.commitSha === head.commitSha
  } catch (err) {
    // a plain Git server tells its head only to a workspace, whose first step finds out that nothing changed
    if (!(err instanceof SourceError)) throw err
    if (err.problem !== 'plain_server') {
      const isLate = look.reason === 'night' && now - look.settings.nextAt!.getTime() > NIGHT_MS
      if (err.problem !== 'host' || isLate) await env.db.withOrg(orgId, (tx) => isOver(tx, look.settings, look.reason, now), { name: 'code_search.due_none' })
      return false
    }
  }
  return env.db.withOrg(
    orgId,
    async (tx) => {
      const settings = await settingsOf(tx, repositoryId, search, { lock: true })
      // somebody changed them while the Git host was asked
      if (!settings || settings.version !== look.settings.version) return false
      if (isSame) return (await isOver(tx, settings, look.reason, now)), false
      const open = await openSearch(tx, repositoryId, search)
      if (open) {
        // what was pushed for a version is searched when the other one is over; the next night comes anyway
        if (look.reason === 'night') await isOver(tx, settings, 'night', now)
        return false
      }
      await isOver(tx, settings, look.reason, now)
      try {
        const newest = await newestSearch(tx, repositoryId, search)
        if (look.reason === 'night' && newest && isLeftOver(newest)) {
          await continueSearch(env, tx, BY_ITSELF, newest, null)
          return true
        }
        const isAll = look.base === null || look.isMonth
        // only each month: in the other nights nothing is read
        if (look.reason === 'night' && !isAll && !settings.atNight) return false
        const { isNew } = await startSearch(env, tx, BY_ITSELF, {
          repositoryId, search, scope: isAll ? 'all' : 'changed', branch: look.branch, limitUsd: isAll ? settings.limitUsd : settings.nightLimitUsd, trigger: look.reason === 'version' ? 'version' : isAll && settings.eachMonth ? 'month' : 'night', estimateUsd: null,
        })
        return isNew
      } catch (err) {
        // no AI connection, no branch, or a budget at its end: the next night is a try again, and the page says why nothing can begin
        if (!isApiError(err)) throw err
        env.logger.info('A search did not begin by itself', { event: 'code_search.not_begun', org_id: orgId, repository_id: repositoryId, code: err.code })
        return false
      }
    },
    { name: 'code_search.begin_due' },
  )
}

/** One that read everything, began by itself and came to a stop by itself: what it read is not read again. */
const isLeftOver = (row: SearchRow): boolean => row.status === 'stopped' && row.scope === 'all' && row.requestedBy === null && row.reason !== 'person_stopped' && row.reason !== 'person_left'

async function putOff(tx: OrgTx, s: SettingsRow, reason: Reason, until: Date): Promise<void> {
  if (reason === 'version') await tx.named('code_search.version_later')`update code_search_settings set version_due_at = ${until} where org_id = ${tx.orgId} and repository_id = ${s.repositoryId} and search = ${s.search}`
  else await tx.named('code_search.night_later')`update code_search_settings set next_at = ${until} where org_id = ${tx.orgId} and repository_id = ${s.repositoryId} and search = ${s.search}`
}

/** This night, or this push, has had its search. A push that came in the meantime keeps its own. */
async function isOver(tx: OrgTx, s: SettingsRow, reason: Reason, now: number): Promise<void> {
  if (reason === 'night') return void (await tx.named('code_search.next_night')`
    update code_search_settings set next_at = ${s.atNight || s.eachMonth ? nextNight(s.repositoryId, s.timeZone, new Date(now)) : null} where org_id = ${tx.orgId} and repository_id = ${s.repositoryId} and search = ${s.search}`)
  await tx.named('code_search.version_done')`
    update code_search_settings set version_due_at = null, version_due_branch = null where org_id = ${tx.orgId} and repository_id = ${s.repositoryId} and search = ${s.search} and version_due_branch = ${s.versionDueBranch}`
}

/** A push to a branch of a version: what changed is searched in some minutes. */
export async function followPush(env: Pick<SearchEnv, 'db' | 'now' | 'enabled'>, event: GitEvent): Promise<void> {
  const { orgId, repositoryId } = event
  if (!repositoryId || !env.enabled(orgId)) return
  const push = pushOf(event)
  const branch = push?.branch ?? null
  if (!push || branch === null || push.change === 'deleted' || push.again) return
  await env.db.withOrg(
    orgId,
    async (tx) => {
      const rows = await tx.named('code_search.versions')<{ search: string; versionBranches: string }>`
        select search, version_branches as "versionBranches" from code_search_settings where org_id = ${tx.orgId} and repository_id = ${repositoryId} and before_version`
      for (const row of rows) {
        if (!row.versionBranches.split(',').some((glob) => branchMatches(glob.trim(), branch))) continue
        await tx.named('code_search.version_due')`
          update code_search_settings set version_due_at = ${new Date(env.now() + AFTER_PUSH_MS)}, version_due_branch = ${branch} where org_id = ${tx.orgId} and repository_id = ${repositoryId} and search = ${row.search}`
      }
    },
    { name: 'code_search.push' },
  )
}

const registered = new WeakMap<GitEventBus, () => void>()

/** Subscribes to the bus; again on the same bus it takes the place of the first. Returns the function that ends it. */
export function subscribeSearchPushes(bus: GitEventBus, env: SearchEnv): () => void {
  registered.get(bus)?.()
  const off = bus.subscribe(PUSH_SUBSCRIBER, { events: [...PUSH_EVENTS] }, (event) => followPush(env, event))
  const remove = () => {
    if (registered.get(bus) !== remove) return
    off()
    registered.delete(bus)
  }
  registered.set(bus, remove)
  return remove
}

export function registerDueJob(registry: JobRegistry, envOf: () => SearchEnv | null): void {
  registry.register(DUE_JOB, {
    maxAttempts: 1,
    samplePayload: {},
    schedule: { everySeconds: EVERY_SECONDS },
    async handler(_payload, ctx) {
      const env = envOf()
      if (!env) return
      const lost = await callLostSearches(env, ctx.signal)
      if (lost > 0) ctx.log.warn('Searches that nobody worked at were called again', { event: 'code_search.lost', searches: lost })
      const begun = await beginDueSearches(env, ctx.signal)
      if (begun > 0) ctx.log.info('Searches began by themselves', { event: 'code_search.begun', searches: begun })
    },
  })
}
