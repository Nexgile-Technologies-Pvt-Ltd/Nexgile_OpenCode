/**
 * What people do with environments (MCH-3), in the transaction of the caller, who has checked the right (`environment.manage`). Every change writes its
 * audit row there too. The jobs do the rest: a build that is asked for here begins with their next look, some seconds later.
 */
import type { OrgTx } from '@nexgile/db'
import { ENVIRONMENTS_LIMITS, isActiveBuild, type CreateEnvironmentBody, type UpdateEnvironmentBody } from '@nexgile/platform-client'
import { readOrganisationEnvironment, sameRepository } from '@nexgile/shared/environments'
import type { z } from 'zod'
import { ApiError } from '../http/errors.ts'
import { repositoriesOf } from '../modules/runners/store.ts'
import { letOldCopiesGo } from './copy.ts'
import { startBuild, wantBuild, type BuildAsker } from './due.ts'
import type { EnvironmentsEnv } from './env.ts'
import { putRepositories, readBuildOfNumber, readEnvironmentRow, type BuildRow, type EnvironmentRow } from './store.ts'
import { nextNight } from './times.ts'

/** A person, or a token that acts for one. */
export interface EnvironmentActor extends BuildAsker {
  userId: string
}
/** Without the person: the columns of an audit row. */
const auditOf = ({ userId: _userId, ...by }: EnvironmentActor): BuildAsker => by

const conflict = (reason: string, message: string, more: Record<string, unknown> = {}) => new ApiError('conflict', message, { details: { reason, ...more } })
const invalid = (messages: readonly string[]) => new ApiError('validation_failed', undefined, { details: messages.map((message) => ({ path: 'body.description', message })) })

/** The repositories that a description of the organisation names, the main one first. */
async function repositoriesNamed(tx: OrgTx, text: string): Promise<string[]> {
  const { description, problems } = readOrganisationEnvironment(text)
  if (problems.length > 0) throw invalid(problems.map((p) => `${p.line ? `line ${p.line}: ` : ''}${p.field ? `${p.field}: ` : ''}${p.message}`))
  const rows = await tx.named('environments.repositories_named')<{ id: string; fullName: string }>`
    select id, full_name as "fullName" from repositories where org_id = ${tx.orgId} and removed_at is null and provider <> 'import' order by id`
  const missing: string[] = []
  const ids = description.repositories.map((name) => {
    const found = rows.filter((r) => sameRepository(r.fullName, name))
    if (found.length === 0) missing.push(`repositories: ${name} is not connected to this organisation.`)
    if (found.length > 1) missing.push(`repositories: ${name} is connected ${found.length} times, so nobody can tell which one is meant.`)
    return found[0]?.id ?? ''
  })
  if (missing.length > 0) throw invalid(missing)
  if (ids.length === 0) throw invalid(['repositories: name at least one repository, as owner/name.'])
  return [...new Set(ids)]
}

export async function createEnvironment(env: EnvironmentsEnv, tx: OrgTx, by: EnvironmentActor, body: z.output<typeof CreateEnvironmentBody>): Promise<EnvironmentRow> {
  if (!env.machines) throw conflict('not_supported', 'The machines of this installation cannot be copied, so nothing can be built ahead.')
  const at = new Date(env.now())
  const folder = body.folder ?? ''
  let repositoryIds: string[]
  if (body.repositoryId) {
    const id = body.repositoryId.toLowerCase()
    const [repository] = await repositoriesOf(tx, [id], { hosts: true })
    if (!repository) throw new ApiError('not_found', 'The repository was not found.')
    if (repository.removed) throw conflict('repository_removed', 'The repository is not connected any more.', { repositoryId: id })
    repositoryIds = [id]
  } else repositoryIds = await repositoriesNamed(tx, body.description!)
  // Two requests at once: the second sees what the first one added
  await tx.named('environments.lock')`select pg_advisory_xact_lock(hashtextextended(${`environments:${tx.orgId}`}, 0))`
  const same = await tx.named('environments.same')<{ id: string; isSame: boolean }>`
    select e.id, e.folder = ${folder} and array(select er.repository_id from environment_repositories er where er.org_id = e.org_id and er.environment_id = e.id order by er.repository_id)
        = array(select value::uuid from jsonb_array_elements_text(${JSON.stringify(repositoryIds)}::text::jsonb) order by value::uuid) as "isSame"
    from environments e where e.org_id = ${tx.orgId} and e.deleted_at is null and not e.is_trial`
  const there = same.find((e) => e.isSame)
  if (there) throw conflict('exists', folder === '' ? 'There is an environment of the same repositories already.' : 'There is an environment of this folder already.', { environmentId: there.id })
  if (same.length >= ENVIRONMENTS_LIMITS.perOrg) throw conflict('too_many', `An organisation has at most ${ENVIRONMENTS_LIMITS.perOrg} environments.`, { max: ENVIRONMENTS_LIMITS.perOrg })
  const id = Bun.randomUUIDv7()
  await tx.named('environments.insert')`
    insert into environments (org_id, id, name, folder, description, resource_class, time_zone, next_night_at, created_by, created_at, changed_at)
    values (${tx.orgId}, ${id}, ${body.name ?? null}, ${folder}, ${body.description ?? null}, ${body.resourceClass}, ${body.timeZone}, ${nextNight(id, body.timeZone, at)}, ${by.userId}, ${at}, ${at})`
  await putRepositories(tx, id, repositoryIds)
  await env.audit.record({
    action: 'environment.created', orgId: tx.orgId, ...auditOf(by), target: { type: 'environment', id }, outcome: 'success',
    details: { repositories: repositoryIds, described_by: body.description === undefined ? 'repository' : 'organisation', resource_class: body.resourceClass },
  }, tx)
  await startBuild(env, tx, id, { cause: 'added', askedBy: by.userId, at }, auditOf(by))
  return (await readEnvironmentRow(tx, id))!
}

export async function updateEnvironment(env: EnvironmentsEnv, tx: OrgTx, by: EnvironmentActor, environmentId: string, body: z.output<typeof UpdateEnvironmentBody>): Promise<EnvironmentRow> {
  const at = new Date(env.now())
  const e = await locked(tx, environmentId)
  if (body.version !== undefined && body.version !== e.version) throw new ApiError('version_conflict', undefined, { details: { version: e.version } })
  if (body.description !== undefined && e.description === null) throw conflict('described_by_repository', 'The files of the repository describe this environment: change them there.')
  const changed: Array<'name' | 'description' | 'resource_class' | 'time_zone'> = []
  if (body.name !== undefined && body.name !== e.name) changed.push('name')
  if (body.description !== undefined && body.description !== e.description) changed.push('description')
  if (body.resourceClass !== undefined && body.resourceClass !== e.resourceClass) changed.push('resource_class')
  if (body.timeZone !== undefined && body.timeZone !== e.timeZone) changed.push('time_zone')
  if (changed.length === 0) return e
  if (changed.includes('description')) await putRepositories(tx, e.id, await repositoriesNamed(tx, body.description!))
  const timeZone = body.timeZone ?? e.timeZone
  await tx.named('environments.update')`
    update environments set name = ${changed.includes('name') ? tx.fragment`${body.name ?? null}` : tx.fragment`name`}, description = ${body.description ?? e.description}, resource_class = ${body.resourceClass ?? e.resourceClass}, time_zone = ${timeZone},
      next_night_at = ${changed.includes('time_zone') && e.nextNightAt ? nextNight(e.id, timeZone, at) : e.nextNightAt}, version = version + 1, changed_at = ${at}
    where org_id = ${tx.orgId} and id = ${e.id}`
  if (changed.includes('description')) await wantBuild(tx, e.id, { cause: 'description', repositoryId: null, path: null, commit: null }, at)
  await env.audit.record({ action: 'environment.updated', orgId: tx.orgId, ...auditOf(by), target: { type: 'environment', id: e.id }, outcome: 'success', details: { fields: changed } }, tx)
  return (await readEnvironmentRow(tx, e.id))!
}

/** It is gone for people at once. Its machine, its copies and its rows go with the next looks (clean.ts); workspaces that began with it go on. */
export async function deleteEnvironment(env: EnvironmentsEnv, tx: OrgTx, by: EnvironmentActor, environmentId: string): Promise<void> {
  const at = new Date(env.now())
  const e = await locked(tx, environmentId)
  await tx.named('environments.delete')`
    update environments set deleted_at = ${at}, next_night_at = null, wanted_at = null, wanted_cause = null, wanted_repository = null, wanted_path = null, wanted_commit = null where org_id = ${tx.orgId} and id = ${e.id}`
  await tx.named('environments.delete_stops')`update environment_builds set stop_asked_at = coalesce(stop_asked_at, ${at}), look_at = ${at} where org_id = ${tx.orgId} and environment_id = ${e.id} and is_active`
  await env.audit.record({ action: 'environment.deleted', orgId: tx.orgId, ...auditOf(by), target: { type: 'environment', id: e.id }, outcome: 'success', details: { builds: await countBuilds(tx, e.id) } }, tx)
}

export async function buildNow(env: EnvironmentsEnv, tx: OrgTx, by: EnvironmentActor, environmentId: string): Promise<BuildRow> {
  if (!env.machines) throw conflict('not_supported', 'The machines of this installation cannot be copied, so nothing can be built ahead.')
  const e = await locked(tx, environmentId)
  const build = await startBuild(env, tx, e.id, { cause: 'person', askedBy: by.userId, at: new Date(env.now()) }, auditOf(by))
  if (build) return build
  const [active] = await tx.named('environments.active_number')<{ number: number }>`select number from environment_builds where org_id = ${tx.orgId} and environment_id = ${e.id} and is_active`
  throw conflict('already_building', `Build ${active?.number ?? ''} is running already.`, { number: active?.number ?? null })
}

export async function stopBuild(env: EnvironmentsEnv, tx: OrgTx, by: EnvironmentActor, environmentId: string, number: number): Promise<BuildRow> {
  const at = new Date(env.now())
  const e = await locked(tx, environmentId)
  const build = await readBuildOfNumber(tx, e.id, number)
  if (!build) throw new ApiError('not_found')
  if (!isActiveBuild(build.state)) throw conflict('not_building', 'This build is over.')
  if (!build.stopAskedAt) {
    await tx.named('environments.stop')`update environment_builds set stop_asked_at = ${at}, look_at = ${at} where org_id = ${tx.orgId} and id = ${build.id} and is_active and stop_asked_at is null`
    await env.audit.record({ action: 'environment.build_stopped', orgId: tx.orgId, ...auditOf(by), target: { type: 'environment', id: e.id }, outcome: 'success', details: { number, state: build.state } }, tx)
  }
  return (await readBuildOfNumber(tx, e.id, number, { whole: true }))!
}

/**
 * "Use this version again": new workspaces start from this build until somebody takes the pin out, however many newer ones are good. Its copy has to
 * be there still; from then on it stays. Both rows are locked, so that the clean-up cannot take it at the same moment.
 */
export async function pinBuild(env: EnvironmentsEnv, tx: OrgTx, by: EnvironmentActor, environmentId: string, number: number): Promise<EnvironmentRow> {
  const at = new Date(env.now())
  const e = await locked(tx, environmentId)
  if (e.pinnedNumber === number) return e
  const [build] = await tx.named('environments.pin_build')<{ state: string; copyState: string | null }>`
    select state, copy_state as "copyState" from environment_builds where org_id = ${tx.orgId} and environment_id = ${e.id} and number = ${number} for update`
  if (!build) throw new ApiError('not_found')
  if (build.state !== 'good') throw conflict('not_good', `Version ${number} did not go well, so nothing can start from it.`, { number })
  if (build.copyState !== 'kept') throw conflict('copy_gone', `Version ${number} is not kept any more, so nothing can start from it.`, { number })
  await tx.named('environments.pin')`
    update environments set pinned_number = ${number}, pinned_by = ${by.userId}, pinned_at = ${at}, version = version + 1, changed_at = ${at} where org_id = ${tx.orgId} and id = ${e.id}`
  await env.audit.record({
    action: 'environment.version_pinned', orgId: tx.orgId, ...auditOf(by), target: { type: 'environment', id: e.id }, outcome: 'success', details: { number, ...(e.pinnedNumber ? { before: e.pinnedNumber } : {}) },
  }, tx)
  return (await readEnvironmentRow(tx, e.id))!
}

/** New workspaces start from the newest good build again. The copy of the one that was pinned goes when it is none of those that stay. */
export async function unpinBuild(env: EnvironmentsEnv, tx: OrgTx, by: EnvironmentActor, environmentId: string): Promise<EnvironmentRow> {
  const at = new Date(env.now())
  const e = await locked(tx, environmentId)
  if (e.pinnedNumber === null) return e
  await tx.named('environments.unpin')`
    update environments set pinned_number = null, pinned_by = null, pinned_at = null, version = version + 1, changed_at = ${at} where org_id = ${tx.orgId} and id = ${e.id}`
  await letOldCopiesGo(tx, e.id)
  await env.audit.record({ action: 'environment.version_unpinned', orgId: tx.orgId, ...auditOf(by), target: { type: 'environment', id: e.id }, outcome: 'success', details: { number: e.pinnedNumber } }, tx)
  return (await readEnvironmentRow(tx, e.id))!
}

async function locked(tx: OrgTx, environmentId: string): Promise<EnvironmentRow> {
  const e = await readEnvironmentRow(tx, environmentId, { lock: true })
  // the hidden one of a proposal is changed only by its proposal
  if (!e || e.isTrial) throw new ApiError('not_found')
  return e
}

async function countBuilds(tx: OrgTx, environmentId: string): Promise<number> {
  const [row] = await tx.named('environments.count_builds')<{ n: number }>`select count(*)::int as n from environment_builds where org_id = ${tx.orgId} and environment_id = ${environmentId}`
  return row?.n ?? 0
}
