/**
 * A project's releases as rows (SCP-4): reading and listing them, planning, changing and deleting one, and the policy
 * of what stops a freeze. Freezing is freeze.ts.
 *
 * - A planned release can change; a frozen one cannot (409 `release_frozen`). Its name is unique among the project's
 *   releases whatever its case (409 `release_name_taken`), and free again once it is deleted.
 * - Deleting takes a reason and leaves the row with who, when and why. What it held goes in the same transaction: the
 *   documents' rows, the approvals and the record. Versions only it held are ordinary history from then on: those a
 *   freeze wrote become `auto` versions, which `specs.versions.prune` thins by age, and the text of a document purged
 *   meanwhile goes with the next `specs.purge`.
 * - A release that something else stands on is not deleted (`registerReleaseGuard`): a signed approval names it (409
 *   `release_signed`; the SGN stories register it).
 */
import type { OrgTx } from '@nexgile/db'
import {
  RELEASE_LIMITS,
  type CreateReleaseBody,
  type DeletedRelease,
  type Release,
  type ReleaseCounts,
  type ReleaseKind,
  type ReleaseListQuery,
  type ReleasePolicy,
  type SetReleasePolicyBody,
  type ReleaseRepository,
  type ReleaseRepositoryInput,
  type ReleaseScope,
  type ReleaseState,
  type UpdateReleaseBody,
} from '@nexgile/platform-client'
import { ApiError } from '../../http/errors.ts'
import { requireUnchanged } from '../../http/unchanged.ts'
import type { AuditSink } from '../../audit/sink.ts'
import { eventActor, recordSpecsEvent, type SpecsEventContext } from '../activity.ts'
import { databaseCopySql } from '../code-imports/kinds.ts'
import { deciderName } from '../decider-names.ts'
import { checkDocumentsOfRelease } from '../design-docs/document-release.ts'
import type { SpecsChangeActor } from '../store.ts'
import { cleanScope, releasePolicyOf, requireKnownScope, scopesOfDocument } from './scope.ts'
import { nameOrder } from '../../text-search/name-order.ts'

export interface ReleasesEnv extends SpecsEventContext {
  audit: AuditSink
  now: () => number
}

export interface ReleaseRow {
  id: string
  projectId: string
  name: string
  kind: ReleaseKind
  state: ReleaseState
  date: string | null
  note: string
  scope: ReleaseScope
  counts: ReleaseCounts | null
  version: number
  createdAt: Date
  createdBy: string | null
  createdByName: string | null
  updatedAt: Date
  frozenAt: Date | null
  frozenBy: string | null
  frozenByName: string | null
  repositories: ReleaseRepository[]
}

const COLUMNS = (tx: OrgTx) => tx.fragment`
  r.id, r.project_id as "projectId", r.name, r.kind, r.state, r.release_date::text as date, r.note, r.scope, r.counts, r.version,
  r.created_at as "createdAt", r.created_by as "createdBy", ${deciderName(tx, tx.fragment`uc.display_name`, tx.fragment`r.created_by`)} as "createdByName", r.updated_at as "updatedAt",
  r.frozen_at as "frozenAt", r.frozen_by as "frozenBy", ${deciderName(tx, tx.fragment`uf.display_name`, tx.fragment`r.frozen_by`)} as "frozenByName",
  (select coalesce(jsonb_agg(jsonb_build_object('repositoryId', g.repository_id, 'fullName', g.full_name, 'refType', g.ref_type, 'ref', g.ref, 'commit', g.frozen_commit) order by ${nameOrder(tx, tx.fragment`g.full_name`)}, g.id), '[]'::jsonb)
     from spec_release_repositories g where g.org_id = r.org_id and g.release_id = r.id) as repositories`

const FROM = (tx: OrgTx) => tx.fragment`spec_releases r left join users uc on uc.id = r.created_by left join users uf on uf.id = r.frozen_by`

export function releaseJson(r: ReleaseRow): Release {
  return {
    id: r.id,
    projectId: r.projectId,
    name: r.name,
    kind: r.kind,
    state: r.state,
    date: r.date,
    note: r.note,
    scope: r.scope,
    repositories: r.repositories,
    counts: r.counts,
    version: r.version,
    createdAt: r.createdAt.toISOString(),
    createdBy: r.createdBy,
    createdByName: r.createdByName,
    updatedAt: r.updatedAt.toISOString(),
    frozenAt: r.frozenAt?.toISOString() ?? null,
    frozenBy: r.frozenBy,
    frozenByName: r.frozenByName,
  }
}

/** A release that is not deleted, or null. `forUpdate` locks its row; what only names the release (a page of its code, a theme) does not wait for it. */
export async function readRelease(tx: OrgTx, releaseId: string, opts: { forUpdate?: boolean } = {}): Promise<ReleaseRow | null> {
  if (opts.forUpdate) await tx.named('specs.releases.lock')`select 1 from spec_releases where org_id = ${tx.orgId} and id = ${releaseId} for no key update`
  const rows = await tx.named('specs.releases.get')<ReleaseRow>`select ${COLUMNS(tx)} from ${FROM(tx)} where r.org_id = ${tx.orgId} and r.id = ${releaseId} and r.deleted_at is null`
  return rows[0] ?? null
}

// ---- lists ----

const badCursor = () => new ApiError('validation_failed', undefined, { details: [{ path: 'query.cursor', message: 'is not a cursor of this list' }] })
const CURSOR = /^r\.(\d{1,16})\.([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/

/** The list's order: planned ones first (by when they were made), then the frozen ones by when they were frozen, newest first. */
const ORDER_KEY = (tx: OrgTx) => tx.fragment`(case when r.state = 'planned' then 4102444800000 else 0 end + floor(extract(epoch from coalesce(r.frozen_at, r.created_at)) * 1000))::bigint`

export async function listReleases(tx: OrgTx, projectId: string, query: Required<Pick<ReleaseListQuery, never>> & { limit: number; cursor?: string; state?: ReleaseState; documentId?: string }): Promise<{ items: Release[]; nextCursor: string | null; deleted: DeletedRelease[] }> {
  let after: { key: string; id: string } | null = null
  if (query.cursor !== undefined) {
    const m = /^[A-Za-z0-9_-]{1,200}$/.test(query.cursor) ? CURSOR.exec(Buffer.from(query.cursor, 'base64url').toString('utf8')) : null
    if (!m) throw badCursor()
    after = { key: m[1]!, id: m[2]! }
  }
  const { documentId } = query
  const taken = documentId === undefined ? null : await scopesOfDocument(tx, projectId, documentId)
  const ofDocument =
    documentId === undefined || taken === null
      ? tx.fragment``
      : tx.fragment`and case r.state
          when 'frozen' then exists (select 1 from spec_release_documents d where d.org_id = r.org_id and d.release_id = r.id and d.document_id = ${documentId})
          else case r.scope->>'type'
            when 'features' then jsonb_exists_any(r.scope->'featureIds', ${`{${taken.featureIds.join(',')}}`}::text[])
            when 'specs' then jsonb_exists_any(r.scope->'specIds', ${`{${taken.specIds.join(',')}}`}::text[])
            else ${taken.byProject}::boolean
          end
        end`
  const rows = await tx.named('specs.releases.list')<ReleaseRow & { orderKey: string }>`
    select ${COLUMNS(tx)}, ${ORDER_KEY(tx)}::text as "orderKey" from ${FROM(tx)}
    where r.org_id = ${tx.orgId} and r.project_id = ${projectId} and r.deleted_at is null
      and (${query.state ?? null}::text is null or r.state = ${query.state ?? null}::text)
      and (${after?.key ?? null}::bigint is null or (${ORDER_KEY(tx)}, r.id) < (${after?.key ?? null}::bigint, ${after?.id ?? null}::uuid))
      ${ofDocument}
    order by ${ORDER_KEY(tx)} desc, r.id desc
    limit ${query.limit + 1}`
  const items = rows.slice(0, query.limit)
  const last = items[items.length - 1]
  const deleted = after || documentId !== undefined
    ? []
    : await tx.named('specs.releases.list_deleted')<Omit<DeletedRelease, 'frozenAt' | 'deletedAt'> & { frozenAt: Date | null; deletedAt: Date }>`
        select r.id, r.name, r.kind, r.state, r.frozen_at as "frozenAt", r.deleted_at as "deletedAt", ${deciderName(tx, tx.fragment`u.display_name`, tx.fragment`r.deleted_by`)} as "deletedByName", r.delete_reason as reason
        from spec_releases r left join users u on u.id = r.deleted_by
        where r.org_id = ${tx.orgId} and r.project_id = ${projectId} and r.deleted_at is not null
        order by r.deleted_at desc, r.id desc limit ${RELEASE_LIMITS.deletedListed}`
  return {
    items: items.map(releaseJson),
    nextCursor: rows.length > query.limit && last ? Buffer.from(`r.${last.orderKey}.${last.id}`, 'utf8').toString('base64url') : null,
    deleted: deleted.map((d) => ({ ...d, frozenAt: d.frozenAt?.toISOString() ?? null, deletedAt: d.deletedAt.toISOString() })),
  }
}

// ---- writing ----

/** One change of a project's releases at a time (creates and freezes), so the limits and names are exact. */
export async function lockReleases(tx: OrgTx, projectId: string): Promise<void> {
  await tx.named('specs.releases.project_lock')`select pg_advisory_xact_lock(hashtextextended(${`specs.releases:${projectId}`}, 0))`
}

async function requireFreeName(tx: OrgTx, projectId: string, name: string, except: string | null): Promise<void> {
  const taken = await tx.named('specs.releases.name_taken')<{ one: number }>`
    select 1 as one from spec_releases where org_id = ${tx.orgId} and project_id = ${projectId} and lower(name) = lower(${name}) and deleted_at is null
      and (${except}::uuid is null or id <> ${except}::uuid) limit 1`
  if (taken.length > 0) throw new ApiError('release_name_taken', undefined, { details: { name } })
}

/** 422 `limit_reached` when the project has `RELEASE_LIMITS` releases of this state already. */
export async function requireRoom(tx: OrgTx, projectId: string, state: ReleaseState): Promise<void> {
  const [{ n }] = (await tx.named('specs.releases.count')<{ n: number }>`
    select count(*)::int as n from spec_releases where org_id = ${tx.orgId} and project_id = ${projectId} and deleted_at is null and state = ${state}`) as [{ n: number }]
  const max = state === 'frozen' ? RELEASE_LIMITS.frozenPerProject : RELEASE_LIMITS.plannedPerProject
  if (n >= max) throw new ApiError('limit_reached', `A project keeps at most ${max} ${state} releases.`, { details: { limit: state === 'frozen' ? 'frozen_releases_per_project' : 'planned_releases_per_project', max } })
}

/** Writes the release's repositories anew; each must be connected to the project (400 naming the entry otherwise). */
async function putRepositories(tx: OrgTx, projectId: string, releaseId: string, repositories: readonly ReleaseRepositoryInput[]): Promise<void> {
  await tx.named('specs.releases.repositories_clear')`delete from spec_release_repositories where org_id = ${tx.orgId} and release_id = ${releaseId}`
  const seen = new Set<string>()
  for (const [i, r] of repositories.entries()) {
    const refuse = (message: string) => new ApiError('validation_failed', undefined, { details: [{ path: `body.repositories.${i}.repositoryId`, message }] })
    if (seen.has(r.repositoryId)) throw refuse('is named twice')
    seen.add(r.repositoryId)
    const added = await tx.named('specs.releases.repository_add')<{ id: string }>`
      insert into spec_release_repositories (id, org_id, release_id, repository_id, full_name, ref_type, ref)
      select ${Bun.randomUUIDv7()}, ${tx.orgId}, ${releaseId}, p.id, left(g.full_name, 300), ${r.refType}, ${r.ref}
      from spec_project_repositories p join repositories g on g.org_id = p.org_id and g.id = p.git_repository_id
      where p.org_id = ${tx.orgId} and p.project_id = ${projectId} and p.id = ${r.repositoryId} and not ${databaseCopySql(tx, tx.fragment`g`)}
      returning id`
    if (added.length === 0) throw refuse('is not a repository connected to the project')
  }
}

/** A planned release. Its scope may name specs and features of the project only (422 `release_scope_invalid`). */
export async function createRelease(tx: OrgTx, env: ReleasesEnv, actor: SpecsChangeActor, projectId: string, body: CreateReleaseBody, opts: { freezing: boolean }): Promise<ReleaseRow> {
  await lockReleases(tx, projectId)
  await requireFreeName(tx, projectId, body.name, null)
  await requireRoom(tx, projectId, opts.freezing ? 'frozen' : 'planned')
  const scope = cleanScope((body.scope ?? { type: 'project' }) as ReleaseScope)
  await requireKnownScope(tx, projectId, scope)
  const id = Bun.randomUUIDv7()
  const at = new Date(env.now())
  await tx.named('specs.releases.insert')`
    insert into spec_releases (id, org_id, project_id, name, kind, release_date, note, scope, created_by, created_at, updated_at)
    values (${id}, ${tx.orgId}, ${projectId}, ${body.name}, ${body.kind}, ${body.date ?? null}::date, ${body.note ?? ''}, ${scope}::jsonb, ${actor.userId}, ${at}, ${at})`
  await putRepositories(tx, projectId, id, body.repositories ?? [])
  await recordSpecsEvent(tx, env, {
    projectId,
    verb: 'specs.release.created',
    objectType: 'release',
    objectId: id,
    ...eventActor(actor),
    data: { projectId, releaseId: id, kind: body.kind, scope: scope.type, repositories: body.repositories?.length ?? 0 },
    meta: actor.meta,
  })
  const row = await readRelease(tx, id)
  if (!row) throw new Error('releases: the new release was not found')
  return row
}

/** The planned release at `version`, its row locked: 404, 409 `release_frozen` or `version_conflict`. */
export async function requirePlanned(tx: OrgTx, releaseId: string, version: number): Promise<ReleaseRow> {
  const row = await readRelease(tx, releaseId, { forUpdate: true })
  if (!row) throw new ApiError('not_found')
  if (row.state === 'frozen') throw new ApiError('release_frozen')
  if (row.version !== version) throw new ApiError('version_conflict', 'The release was changed since you opened it.', { details: { current: releaseJson(row) } })
  return row
}

const RELEASE_FIELDS = ['name', 'kind', 'date', 'note', 'scope', 'repositories'] as const
type ReleaseField = (typeof RELEASE_FIELDS)[number]

export async function updateRelease(tx: OrgTx, env: ReleasesEnv, actor: SpecsChangeActor, releaseId: string, body: UpdateReleaseBody): Promise<ReleaseRow> {
  const found = await readRelease(tx, releaseId)
  if (!found) throw new ApiError('not_found')
  await lockReleases(tx, found.projectId)
  const row = await requirePlanned(tx, releaseId, body.version)
  const scope = body.scope === undefined ? row.scope : cleanScope(body.scope as ReleaseScope)
  const next = { name: body.name ?? row.name, kind: body.kind ?? row.kind, date: body.date === undefined ? row.date : body.date, note: body.note ?? row.note, scope }
  const fields: ReleaseField[] = RELEASE_FIELDS.filter((f) =>
    f === 'repositories'
      ? body.repositories !== undefined &&
        JSON.stringify(body.repositories.map((r) => [r.repositoryId, r.refType, r.ref]).sort()) !== JSON.stringify(row.repositories.map((r) => [r.repositoryId, r.refType, r.ref]).sort())
      : JSON.stringify(next[f]) !== JSON.stringify(row[f]),
  )
  if (fields.length === 0) return row
  if (fields.includes('name')) await requireFreeName(tx, row.projectId, next.name, row.id)
  if (fields.includes('scope')) await requireKnownScope(tx, row.projectId, scope)
  await tx.named('specs.releases.update')`
    update spec_releases set name = ${next.name}, kind = ${next.kind}, release_date = ${next.date}::date, note = ${next.note}, scope = ${scope}::jsonb,
      version = version + 1, updated_at = ${new Date(env.now())}
    where org_id = ${tx.orgId} and id = ${row.id}`
  if (fields.includes('repositories')) {
    await putRepositories(tx, row.projectId, row.id, body.repositories ?? [])
    // RPO-10: the documents about the release have their links somewhere else now
    await checkDocumentsOfRelease(tx, row.id, new Date(env.now()))
  }
  await recordSpecsEvent(tx, env, {
    projectId: row.projectId,
    verb: 'specs.release.updated',
    objectType: 'release',
    objectId: row.id,
    ...eventActor(actor),
    data: { projectId: row.projectId, releaseId: row.id, fields },
    meta: actor.meta,
  })
  return (await readRelease(tx, row.id)) as ReleaseRow
}

// ---- deleting ----

/** Throws when something else stands on the release (an `ApiError` such as 409 `release_signed`), in the delete's transaction. */
export type ReleaseGuard = (tx: OrgTx, release: { id: string; projectId: string }) => Promise<void>

const GUARDS = new Map<string, ReleaseGuard>()

/** Registers what must be asked before a release is deleted, once per name. Returns a function that removes it (tests). */
export function registerReleaseGuard(name: string, guard: ReleaseGuard): () => void {
  if (GUARDS.has(name)) throw new Error(`registerReleaseGuard: "${name}" is registered twice`)
  GUARDS.set(name, guard)
  return () => {
    if (GUARDS.get(name) === guard) GUARDS.delete(name)
  }
}

/**
 * Deletes a release with a reason (see the file comment). 404; 409 `version_conflict` when the person deletes a plan (`seen`) that somebody
 * froze meanwhile, because its documents would go for good; whatever a guard throws.
 */
export async function deleteRelease(tx: OrgTx, env: ReleasesEnv, actor: SpecsChangeActor, releaseId: string, reason: string, seen?: ReleaseRow['state']): Promise<void> {
  const row = await readRelease(tx, releaseId, { forUpdate: true })
  if (!row) throw new ApiError('not_found')
  if (seen === 'planned' && row.state === 'frozen') throw new ApiError('version_conflict', 'The release was frozen since you opened it.', { details: { current: releaseJson(row) } })
  for (const guard of GUARDS.values()) await guard(tx, { id: row.id, projectId: row.projectId })
  const held = await tx.named('specs.releases.delete_documents')<{ versionId: string }>`
    delete from spec_release_documents where org_id = ${tx.orgId} and release_id = ${row.id} returning version_id as "versionId"`
  await tx.named('specs.releases.release_versions')`
    update spec_document_versions v set kind = 'auto'
    where v.org_id = ${tx.orgId} and v.id = any(${`{${held.map((h) => h.versionId).join(',')}}`}::uuid[]) and v.kind = 'baseline'
      and not exists (select 1 from spec_release_documents d where d.version_id = v.id)`
  await tx.named('specs.releases.delete_approvals')`delete from spec_release_approvals where org_id = ${tx.orgId} and release_id = ${row.id}`
  await tx.named('specs.releases.delete_records')`delete from spec_release_records where org_id = ${tx.orgId} and release_id = ${row.id}`
  const at = new Date(env.now())
  await tx.named('specs.releases.delete')`
    update spec_releases set deleted_at = ${at}, deleted_by = ${actor.userId}, delete_reason = ${reason}, updated_at = ${at}, version = version + 1
    where org_id = ${tx.orgId} and id = ${row.id}`
  // RPO-10: their links say that the release is gone
  await checkDocumentsOfRelease(tx, row.id, at)
  await recordSpecsEvent(tx, env, {
    projectId: row.projectId,
    verb: 'specs.release.deleted',
    objectType: 'release',
    objectId: row.id,
    ...eventActor(actor),
    data: { projectId: row.projectId, releaseId: row.id, state: row.state, documents: held.length, reason_chars: [...reason].length },
    objectName: row.name,
    meta: actor.meta,
  })
}

// ---- the policy ----

export async function setReleasePolicy(tx: OrgTx, env: ReleasesEnv, actor: SpecsChangeActor, projectId: string, { expected, ...policy }: SetReleasePolicyBody): Promise<ReleasePolicy> {
  const [row] = await tx.named('specs.releases.policy_lock')<{ policy: unknown }>`
    select release_policy as policy from spec_projects where org_id = ${tx.orgId} and id = ${projectId} and archived_at is null for no key update`
  if (!row) throw new ApiError('not_found')
  const before = releasePolicyOf(row.policy)
  requireUnchanged(expected, before)
  if (JSON.stringify(before) === JSON.stringify(releasePolicyOf(policy))) return before
  await tx.named('specs.releases.policy_set')`update spec_projects set release_policy = ${policy}::jsonb where org_id = ${tx.orgId} and id = ${projectId}`
  await recordSpecsEvent(tx, env, {
    projectId,
    verb: 'specs.release_policy.changed',
    objectType: 'spec_project',
    objectId: projectId,
    eventType: 'release.changed',
    ...eventActor(actor),
    data: { projectId, ...policy },
    meta: actor.meta,
  })
  return releasePolicyOf(policy)
}
