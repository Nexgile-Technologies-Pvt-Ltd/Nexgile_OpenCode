/**
 * The builds that begin by themselves (MCH-3): in the night, after a change on a default branch (pushes.ts), and the next try of one that failed
 * because an address did not answer. At most one build of an environment runs: what comes meanwhile waits in the environment's row (`wanted_*`), and
 * however much comes, it becomes one build.
 */
import type { OrgTx } from '@nexgile/db'
import type { EnvironmentBuildCause } from '@nexgile/platform-client'
import type { AuditActorType } from '../audit/sink.ts'
import { orgSuspended } from '../modules/runners/store.ts'
import { ENVIRONMENTS_ACTOR, type EnvironmentsEnv } from './env.ts'
import { insertBuild, readEnvironmentRow, type BuildRow, type NewBuild } from './store.ts'
import { nextNight } from './times.ts'

const NOT_NOW_MS = 15 * 60_000

/** Begins every build whose time has come. */
export async function beginDueBuilds(env: EnvironmentsEnv, limit = 100): Promise<number> {
  const at = new Date(env.now())
  const due = await env.db.system(
    'environments',
    (tx) => tx.named('environments.due')<{ orgId: string; id: string }>`
      select e.org_id as "orgId", e.id from environments e join organizations o on o.id = e.org_id
      where e.deleted_at is null and (e.next_night_at is not null or e.wanted_at is not null) and least(e.next_night_at, e.wanted_at) <= ${at}
        and o.suspended_at is null and o.deleted_at is null and not exists (select 1 from environment_builds b where b.org_id = e.org_id and b.environment_id = e.id and b.is_active)
      order by least(e.next_night_at, e.wanted_at) limit ${limit}`,
    { name: 'environments.due' },
  )
  let begun = 0
  for (const { orgId, id } of due) {
    try {
      if (await env.db.withOrg(orgId, (tx) => beginDue(env, tx, id, at), { name: 'environments.begin_due' })) begun++
    } catch (error) {
      env.logger.error('A build that was due could not begin', { event: 'environment_due_failed', org_id: orgId, environment_id: id, error_message: error instanceof Error ? error.message.slice(0, 500) : 'error' })
    }
  }
  return begun
}

async function beginDue(env: EnvironmentsEnv, tx: OrgTx, environmentId: string, at: Date): Promise<boolean> {
  const e = await readEnvironmentRow(tx, environmentId, { lock: true })
  if (!e) return false
  const isNight = e.nextNightAt !== null && e.nextNightAt <= at
  const isWanted = e.wantedAt !== null && e.wantedAt <= at
  if (!isNight && !isWanted) return false
  if (isNight) await tx.named('environments.next_night')`update environments set next_night_at = ${nextNight(e.id, e.timeZone, at)} where org_id = ${tx.orgId} and id = ${e.id}`
  const [removed] = await tx.named('environments.removed_repository')`
    select 1 from environment_repositories er join repositories r on r.org_id = er.org_id and r.id = er.repository_id where er.org_id = ${tx.orgId} and er.environment_id = ${e.id} and r.removed_at is not null`
  // Switched off, or without a repository that can be read: nothing fails night after night. What was wanted is kept for when it can be done.
  if (!env.machines || !env.flagOn(tx.orgId) || removed || (await orgSuspended(tx))) {
    if (isWanted) await tx.named('environments.wanted_later')`update environments set wanted_at = ${new Date(at.getTime() + NOT_NOW_MS)} where org_id = ${tx.orgId} and id = ${e.id}`
    return false
  }
  const build = await startBuild(env, tx, e.id, isWanted && e.wantedCause
    ? { cause: e.wantedCause, causeRepository: e.wantedRepository, causePath: e.wantedPath, causeCommit: e.wantedCommit, at }
    : { cause: 'nightly', at })
  return build !== null
}

/** Who asked, for the audit log: a person's request, or the platform itself. */
export interface BuildAsker {
  actor: { type: AuditActorType; id: string | null }
  requestId?: string | null
  ip?: string | null
  userAgent?: string | null
}

/** The next build with its audit row; null while one runs. The caller has locked the environment's row. */
export async function startBuild(env: Pick<EnvironmentsEnv, 'audit' | 'logger'>, tx: OrgTx, environmentId: string, build: NewBuild, by: BuildAsker = { actor: ENVIRONMENTS_ACTOR }): Promise<BuildRow | null> {
  const row = await insertBuild(tx, environmentId, build)
  if (!row) return null
  await env.audit.record({ action: 'environment.build_started', orgId: tx.orgId, ...by, target: { type: 'environment', id: environmentId }, outcome: 'success', details: { number: row.number, cause: row.cause } }, tx)
  env.logger.info('A build of an environment was asked for', { event: 'environment_build_asked', org_id: tx.orgId, environment_id: environmentId, build_id: row.id, number: row.number, cause: row.cause })
  return row
}

export interface Wanted {
  cause: Extract<EnvironmentBuildCause, 'description' | 'lock_file' | 'watched' | 'pushed'>
  repositoryId: string | null
  path: string | null
  commit: string | null
}

/** Notes that the environment has to be built again. The next look begins it, or as soon as the build that runs is over. */
export async function wantBuild(tx: OrgTx, environmentId: string, wanted: Wanted, at: Date): Promise<void> {
  await tx.named('environments.want')`
    update environments set wanted_at = ${at}, wanted_cause = ${wanted.cause}, wanted_repository = ${wanted.repositoryId}, wanted_path = ${wanted.path?.slice(0, 1_024) || null}, wanted_commit = ${wanted.commit}
    where org_id = ${tx.orgId} and id = ${environmentId} and deleted_at is null`
}
