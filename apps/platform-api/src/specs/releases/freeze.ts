/**
 * Freezing a release (SCP-4 steps 2 to 4 and 7): one transaction that names, for every document in the scope, the
 * version it holds, and writes the states beside the text, all as they are in one moment.
 *
 * 0. The project's row is held (`for key share`), and nobody adds to it (`waitForFreeze`): whoever makes a spec or a
 *    document of the project asks for the same lock first, so a new one waits until the freeze is through, or the freeze
 *    waits for it.
 * 1. The documents of the scope are locked in the order of their ids (`for no key update`, the lock a group commit of
 *    typed text takes): from then on nobody stores a change of them until the freeze is through. People keep typing;
 *    what they typed since goes to the database, and so to the live document, right after.
 * 2. Every locked document whose text is newer than its last version gets a `baseline` version of what is stored, as an
 *    approval writes one (`writeDocumentVersion`: the stored updates are materialized first). A document nobody edited
 *    since its last version keeps that version: `upto_update_id` says so without loading it. Documents never opened in
 *    an editor and never versioned get their version in one statement.
 * 3. A document that joined the scope meanwhile another way (a spec linked to a feature) is locked and settled too,
 *    until a round finds none.
 * 4. One statement then reads everything else and writes it down: the documents with their versions, the open
 *    approvals, work items, test cases with their last result, the features' links, the sources of the requirements and
 *    the open points. A statement sees
 *    one state of the database, the documents cannot change under it, and its time is `frozen_at`. When a document
 *    joined the scope between the last round and this statement, it writes nothing and step 1 starts again.
 *    Of the whole project, the controls of its regulations with what proves them follow (SCP-7, `controls/frozen.ts`).
 * 5. The project's policy is asked with the numbers of that statement (409 `release_blocked`), and the release becomes
 *    `frozen`.
 *
 * Whatever fails on the way, the transaction rolls back: no version, no row and no state of it stays. A deadlock with
 * another change of several documents (an import, reopened phases) runs the whole transaction again, three times at most.
 * After the commit, the new revisions the versions made go to the materialized-document handlers, as everywhere, and the
 * commits of the branches that the release names are asked for (frozen-commits.ts).
 */
import { sqlState, type Db, type OrgTx } from '@nexgile/db'
import { type CreateReleaseBody, type ReleaseCounts } from '@nexgile/platform-client'
import { ApiError } from '../../http/errors.ts'
import type { Logger } from '../../observability/logger.ts'
import { eventActor, recordSpecsEvent } from '../activity.ts'
import { runMaterializedHandlers, type DocumentMaterialized } from '../collab/materialize.ts'
import { afterEveryVersion, writeDocumentVersion, type DocumentVersionKind } from '../collab/versions.ts'
import { dayOf } from '../controls/chain.ts'
import { recordControls } from '../controls/frozen.ts'
import { decisionEntries } from '../scope/decisions.ts'
import { activeSourcesOf } from '../source-rows.ts'
import { rootsOf } from '../repo-sync/archive.ts'
import { waitForFreeze, type SpecsChangeActor } from '../store.ts'
import { productRun } from '../../testing/store.ts'
import { phasesOf, readReleasePolicy, refuseBlocked, requireKnownScope, scopeTables, type WarningCounts } from './scope.ts'
import { createRelease, lockReleases, readRelease, requirePlanned, requireRoom, type ReleaseRow, type ReleasesEnv } from './store.ts'
import { ofToday } from '../past-work/today.ts'

export interface FreezeEnv extends ReleasesEnv {
  db: Db
  logger: Logger
  /** SPECS_MAX_DOCUMENT_BYTES. */
  maxDocumentBytes: number
  /** SCP-7: the controls of a regulation are on (`specs.controls`), so a release of the whole project holds them. */
  controlsOn?: (orgId: string, userId: string | null) => boolean
  onVersionWritten?: (kind: DocumentVersionKind) => void
  /** After the commit: keeps the commits of the branches that these releases name (frozen-commits.ts). Never throws. */
  keepCommits?: (orgId: string, releaseIds: readonly string[]) => Promise<void>
  /** Tests: called inside the transaction, before each round and before the last statement. */
  onStep?: (step: 'round' | 'record' | 'end') => Promise<void>
}

/** Entries of one `spec_release_records` row. */
export const RECORD_PART = 1000
/** Rounds of locking before the freeze gives up on a project whose documents keep joining the scope. */
const MAX_ROUNDS = 5
const MAX_ATTEMPTS = 3

const uuidArray = (ids: readonly string[]) => `{${ids.join(',')}}`

/**
 * `latest`: every document in scope with its newest version, and `settled`: whether that version holds its text and no
 * update was stored after it. Follows `scopeTables`.
 */
const latestTable = (tx: OrgTx) => tx.fragment`,
    latest as (
      select d.*, v.id as version_id, v.kind as version_kind,
             (v.id is not null and v.sha = v.document_sha and (stored.upto = 0 or stored.upto <= v.upto)) is true as settled,
             stored.opened
      from scope_documents d
      left join lateral (
        select x.id, x.kind, x.markdown_sha256 as sha, x.upto_update_id as upto, t.markdown_sha256 as document_sha
        from spec_documents t join spec_document_versions x on x.org_id = t.org_id and x.document_id = t.id
        where t.id = d.id order by x.created_at desc, x.id desc limit 1
      ) v on true
      cross join lateral (
        select greatest(coalesce((select max(u.id) from spec_document_updates u where u.org_id = ${tx.orgId} and u.document_id = d.id), 0),
                        coalesce((select max(s.upto_update_id) from spec_document_snapshots s where s.org_id = ${tx.orgId} and s.document_id = d.id), 0)) as upto,
               exists (select 1 from spec_document_snapshots s where s.org_id = ${tx.orgId} and s.document_id = d.id)
                 or exists (select 1 from spec_document_updates u where u.org_id = ${tx.orgId} and u.document_id = d.id) as opened
      ) stored
    )`

export interface Written {
  versions: string[]
  materialized: DocumentMaterialized[]
  kinds: DocumentVersionKind[]
  /** The releases that became frozen. */
  releases: string[]
}

/** Step 1 and 2 of the file comment for the documents not locked yet; false when there was none. */
async function settleRound(tx: OrgTx, env: FreezeEnv, actor: SpecsChangeActor, release: ReleaseRow, locked: Set<string>, written: Written): Promise<boolean> {
  const inScope = await tx.named('specs.releases.freeze.scope')<{ id: string }>`${scopeTables(tx, release.projectId, release.scope)} select id from scope_documents order by id`
  const fresh = inScope.map((d) => d.id).filter((id) => !locked.has(id))
  if (fresh.length === 0) return false
  await tx.named('specs.releases.freeze.lock')`
    select 1 from spec_documents where org_id = ${tx.orgId} and id = any(${uuidArray(fresh)}::uuid[]) order by id for no key update`
  for (const id of fresh) locked.add(id)
  const unsettled = await tx.named('specs.releases.freeze.unsettled')<{ id: string; title: string; opened: boolean; versioned: boolean }>`
    ${scopeTables(tx, release.projectId, release.scope)}${latestTable(tx)}
    select id, title, opened, version_id is not null as versioned from latest where not settled and id = any(${uuidArray(fresh)}::uuid[]) order by id`
  // never opened in an editor: the text is the document's own, so its version needs no live state (as an import's first one)
  const plain = unsettled.filter((d) => !d.opened)
  if (plain.length > 0) {
    const ids = plain.map((d) => ({ d: d.id, v: Bun.randomUUIDv7() }))
    const rows = await tx.named('specs.releases.freeze.plain_versions')<{ id: string }>`
      insert into spec_document_versions (id, org_id, document_id, project_id, kind, markdown, markdown_sha256, created_by, revision, size_bytes, authors, sources, agent_chats, requirement_sources, upto_update_id, created_at)
      select n.v, d.org_id, d.id, d.project_id, 'baseline', d.markdown, d.markdown_sha256, ${actor.userId}, d.revision, d.size_bytes, d.authors_since_version, d.sources_since_version, d.agent_chats_since_version, ${activeSourcesOf(tx, tx.fragment`d.id`)}, 0, ${afterEveryVersion(tx)}
      from jsonb_to_recordset((${{ v: ids }}::jsonb) -> 'v') as n(d uuid, v uuid) join spec_documents d on d.org_id = ${tx.orgId} and d.id = n.d and d.deleted_at is null
      returning id`
    await tx.named('specs.releases.freeze.plain_authors')`
      update spec_documents set authors_since_version = '{}', sources_since_version = '{}', agent_chats_since_version = '{}'
      where org_id = ${tx.orgId} and id = any(${uuidArray(plain.map((d) => d.id))}::uuid[])
        and (cardinality(authors_since_version) > 0 or cardinality(sources_since_version) > 0 or cardinality(agent_chats_since_version) > 0)`
    for (const r of rows) {
      written.versions.push(r.id)
      written.kinds.push('baseline')
    }
  }
  for (const d of unsettled.filter((u) => u.opened)) {
    try {
      const v = await writeDocumentVersion(tx, d.id, { kind: 'baseline', createdBy: actor.userId }, { audit: env.audit, onActivityJob: env.onActivityJob, maxDocumentBytes: env.maxDocumentBytes })
      if (v.written) {
        written.versions.push(v.versionId)
        written.kinds.push('baseline')
      }
      if (v.materialized) written.materialized.push(v.materialized)
    } catch (err) {
      // deleted with its spec since the scope was read: the next round's scope does not hold it
      if (err instanceof ApiError && err.code === 'not_found') continue
      if (err instanceof ApiError && err.code === 'limit_reached') throw new ApiError('limit_reached', `The document "${d.title}" is larger than the limit. Make it smaller, then freeze again.`, { details: { ...(err.details as object), documentId: d.id } })
      throw err
    }
  }
  return true
}

interface Recorded {
  at: Date
  missing: number
  documents: number
  features: number
  approvals: number
  workItems: number
  testCases: number
  openPoints: number
  pendingSuggestions: number
  specs: Array<{ specId: string; slug: string; title: string; type: string; finishedAt: string | null; workflow: unknown }> | null
}

/** Step 4 of the file comment: everything of the release from one state of the database. Writes nothing while a document is not settled. */
async function record(tx: OrgTx, release: ReleaseRow, written: readonly string[]): Promise<Recorded> {
  // the entries of one section, in their order, at most RECORD_PART in a row
  const part = (section: string, entries: ReturnType<typeof tx.fragment>) => tx.fragment`
    select ${tx.orgId}::uuid, ${release.id}::uuid, ${section}::text, p, jsonb_agg(entry order by n)
    from (select entry, n, ((n - 1) / ${RECORD_PART}::int)::int as p from (${entries}) numbered) parts cross join ready
    group by p`
  const project = release.scope.type === 'project'
  const [row] = await tx.named('specs.releases.freeze.record')<Recorded>`
    ${scopeTables(tx, release.projectId, release.scope)}${latestTable(tx)},
    ready as (select 1 as one where not exists (select 1 from latest where not settled)),
    held as (
      insert into spec_release_documents (org_id, release_id, document_id, version_id, revision, kind, name, title, parent_id, position, approved, export_path, spec_id, spec_slug, spec_title, spec_type, written)
      select ${tx.orgId}, ${release.id}, l.id, l.version_id, l.revision, l.kind, l.name, l.title, l.parent_id, l.position, l.lock = 'approved', l.export_path, s.id, s.slug, s.title, s.type, l.version_id = any(${uuidArray(written)}::uuid[])
      from latest l cross join ready left join scope_specs s on s.id = l.spec_id
      returning kind
    ),
    approved as (
      insert into spec_release_approvals (org_id, release_id, approval_id, spec_id, phase, step_name, user_id, source, revision, approved_at)
      select a.org_id, ${release.id}, a.id, a.spec_id, a.phase, nullif(a.step_name, ''), a.user_id, a.source, a.revision, a.created_at
      from spec_phase_approvals a cross join ready where a.org_id = ${tx.orgId} and a.withdrawn_at is null and a.spec_id in (select id from scope_specs)
      returning 1 as one
    ),
    items as (
      select w.number as ord, jsonb_strip_nulls(jsonb_build_object('id', w.id, 'key', p.key || '-' || w.number, 'title', w.title, 'type', w.type, 'status', w.status, 'statusName', st.name, 'specId', w.spec_id,
               'requirementIds', case when cardinality(w.requirement_ids) > 0 then to_jsonb(w.requirement_ids) end)) as entry
      from work_items w join spec_projects p on p.id = w.project_id left join spec_work_item_statuses st on st.org_id = w.org_id and st.id = w.status_id
      where w.org_id = ${tx.orgId} and w.project_id = ${release.projectId} and ${ofToday(tx)}
        and (w.spec_id in (select id from scope_specs) or (${project}::boolean and w.spec_id is null))
    ),
    cases as (
      select c.number as ord, jsonb_strip_nulls(jsonb_build_object('id', c.id, 'number', c.number, 'title', c.title, 'status', c.status, 'version', c.version,
               'criteria', (select jsonb_agg(jsonb_build_object('specId', k.spec_id, 'criterion', k.criterion_id) order by k.spec_id, k.criterion_id) from test_case_criteria k where k.org_id = c.org_id and k.case_id = c.id),
               'result', r.result, 'resultAt', r.finished_at, 'runId', r.run_id)) as entry
      from test_cases c
      left join lateral (
        select e.result, e.finished_at, e.run_id from test_executions e join test_runs t on t.org_id = e.org_id and t.id = e.run_id
        where e.org_id = c.org_id and e.case_id = c.id and e.result <> 'untested' and t.deleted_at is null and ${productRun(tx)}
        order by e.finished_at desc nulls last, e.id desc limit 1
      ) r on true
      where c.org_id = ${tx.orgId} and c.project_id = ${release.projectId} and c.deleted_at is null
        and (${project}::boolean or exists (select 1 from test_case_criteria k where k.org_id = c.org_id and k.case_id = c.id and k.spec_id in (select id from scope_specs)))
    ),
    links as (
      select l.spec_id::text || l.document_id::text as ord, jsonb_build_object('specId', l.spec_id, 'documentId', l.document_id) as entry
      from spec_feature_links l where l.org_id = ${tx.orgId} and l.spec_id in (select id from scope_specs) and l.document_id in (select id from scope_documents)
    ),
    sources as (
      select d.id::text as ord, jsonb_build_object('documentId', d.id, 'sources', d.list) as entry
      from (select x.id, ${activeSourcesOf(tx, tx.fragment`x.id`)} as list from scope_documents x) d where d.list <> '[]'::jsonb
    ),
    points as (
      select t.id as ord, jsonb_strip_nulls(jsonb_build_object('id', t.id, 'kind', 'comment', 'documentId', t.document_id, 'specId', d.spec_id, 'openedAt', t.created_at)) as entry
      from spec_comment_threads t join scope_documents d on d.id = t.document_id where t.org_id = ${tx.orgId} and t.status = 'open'
    ),
    decided as (select ord, entry from (${decisionEntries(tx, tx.fragment`select id from scope_documents`)}) e where said),
    recorded as (
      insert into spec_release_records (org_id, release_id, section, part, entries)
      ${part('workItems', tx.fragment`select entry, row_number() over (order by ord) as n from items`)}
      union all ${part('testCases', tx.fragment`select entry, row_number() over (order by ord) as n from cases`)}
      union all ${part('featureLinks', tx.fragment`select entry, row_number() over (order by ord) as n from links`)}
      union all ${part('sources', tx.fragment`select entry, row_number() over (order by ord) as n from sources`)}
      union all ${part('openPoints', tx.fragment`select entry, row_number() over (order by ord) as n from points`)}
      union all ${part('requirementScope', tx.fragment`select entry, row_number() over (order by ord) as n from decided`)}
      returning 1 as one
    )
    select statement_timestamp() as at,
           (select count(*)::int from latest where not settled) as missing,
           (select count(*)::int from held) as documents,
           (select count(*)::int from held where kind = 'feature') as features,
           (select count(*)::int from approved) as approvals,
           (select count(*)::int from items) as "workItems",
           (select count(*)::int from cases) as "testCases",
           (select count(*)::int from points) as "openPoints",
           (select count(*)::int from spec_suggestions g where g.org_id = ${tx.orgId} and g.status = 'pending' and g.document_id in (select id from scope_documents)) as "pendingSuggestions",
           (select jsonb_agg(jsonb_build_object('specId', s.id, 'slug', s.slug, 'title', s.title, 'type', s.type, 'finishedAt', s.finished_at, 'workflow', s.workflow) order by s.slug) from scope_specs s) as specs,
           (select count(*)::int from recorded) as parts`
  if (!row) throw new Error('releases: the record returned no row')
  return row
}

/** A spec in the record: what it was called, its flow, its phases and which of them were approved. */
function specEntry(s: NonNullable<Recorded['specs']>[number]) {
  const w = (s.workflow ?? {}) as { flow?: unknown }
  return {
    id: s.specId,
    slug: s.slug,
    title: s.title,
    type: s.type,
    ...(typeof w.flow === 'string' ? { flow: w.flow.slice(0, 40) } : {}),
    phases: phasesOf(s.workflow),
    ...(s.finishedAt ? { finishedAt: new Date(s.finishedAt).toISOString() } : {}),
  }
}

/** Freezes a planned release whose row this transaction holds. Throws what stops it; the caller's transaction rolls back. */
export async function freezeInTx(tx: OrgTx, env: FreezeEnv, actor: SpecsChangeActor, release: ReleaseRow, written: Written): Promise<ReleaseRow> {
  const started = performance.now()
  await waitForFreeze(tx, release.projectId, 'all')
  const project = await tx.named('specs.releases.freeze.project')`select 1 from spec_projects where org_id = ${tx.orgId} and id = ${release.projectId} and archived_at is null for key share`
  if (project.length === 0) throw new ApiError('not_found')
  await requireKnownScope(tx, release.projectId, release.scope)
  const locked = new Set<string>()
  let out: Recorded | null = null
  for (let round = 0; round < MAX_ROUNDS && !out; round++) {
    await env.onStep?.('round')
    while (await settleRound(tx, env, actor, release, locked, written)) await env.onStep?.('round')
    await env.onStep?.('record')
    const recorded = await record(tx, release, written.versions)
    if (recorded.missing === 0) out = recorded
  }
  if (!out) throw new ApiError('conflict', 'Documents of the project keep being added while it is frozen. Try again in a moment.', { details: { reason: 'scope_changing' } })
  if (out.documents === 0) throw new ApiError('release_scope_invalid', undefined, { details: { reason: 'empty' } })
  const specs = (out.specs ?? []).map(specEntry)
  const warnings: WarningCounts = {
    pendingSuggestions: out.pendingSuggestions,
    openPoints: out.openPoints,
    unapprovedPhases: specs.reduce((n, s) => n + s.phases.filter((p) => !p.approved).length, 0),
  }
  refuseBlocked(await readReleasePolicy(tx, release.projectId), warnings)
  for (let part = 0; part * RECORD_PART < specs.length; part++) {
    await tx.named('specs.releases.freeze.specs')`
      insert into spec_release_records (org_id, release_id, section, part, entries)
      values (${tx.orgId}, ${release.id}, 'specs', ${part}, (${{ v: specs.slice(part * RECORD_PART, (part + 1) * RECORD_PART) }}::jsonb) -> 'v')`
  }
  // read right after the one statement, so that something recorded in between may be in them; the documents are locked
  if (release.scope.type === 'project' && env.controlsOn?.(tx.orgId, actor.userId)) await recordControls(tx, release, dayOf(new Date(env.now())))
  const counts: ReleaseCounts = { documents: out.documents, specs: specs.length, features: out.features, approvals: out.approvals, workItems: out.workItems, testCases: out.testCases, ...warnings }
  const roots = await rootsOf(tx, release.projectId)
  await tx.named('specs.releases.freeze.done')`
    update spec_releases set state = 'frozen', frozen_at = ${out.at}, frozen_by = ${actor.userId}, counts = ${counts}::jsonb, specs_root = ${roots.specsRoot}, steering_root = ${roots.steeringRoot}, updated_at = ${new Date(env.now())}, version = version + 1
    where org_id = ${tx.orgId} and id = ${release.id}`
  await recordSpecsEvent(tx, env, {
    projectId: release.projectId,
    verb: 'specs.release.frozen',
    objectType: 'release',
    objectId: release.id,
    ...eventActor(actor),
    data: { projectId: release.projectId, releaseId: release.id, ...counts, versions_written: written.versions.length },
    meta: actor.meta,
  })
  written.releases.push(release.id)
  await env.onStep?.('end')
  env.logger.info('Release frozen', { event: 'specs.release.frozen', release_id: release.id, project_id: release.projectId, documents: counts.documents, versions_written: written.versions.length, ms: Math.round(performance.now() - started) })
  return (await readRelease(tx, release.id)) as ReleaseRow
}

const RETRIED = new Set(['40P01', '40001'])

/** Runs a transaction that freezes one release or several (SGN-4.2), again after a deadlock; what it wrote is passed on once it is through. */
export async function inFreezeTransaction<T>(env: FreezeEnv, actor: SpecsChangeActor, orgId: string, run: (tx: OrgTx, written: Written) => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    const written: Written = { versions: [], materialized: [], kinds: [], releases: [] }
    let row: T
    try {
      row = await env.db.withOrg(orgId, (tx) => run(tx, written), { userId: actor.userId, name: 'specs.releases.freeze' })
    } catch (err) {
      const state = sqlState(err)
      if (state && RETRIED.has(state) && attempt < MAX_ATTEMPTS) {
        env.logger.info('A freeze ran into another change and starts again', { event: 'specs.release.freeze_retried', attempt, sql_state: state })
        continue
      }
      // the unique index: another request took the name between the check and the insert
      if (state === '23505') throw new ApiError('release_name_taken')
      throw err
    }
    for (const kind of written.kinds) env.onVersionWritten?.(kind)
    for (const m of written.materialized) await runMaterializedHandlers(m, env.logger)
    await env.keepCommits?.(orgId, written.releases)
    return row
  }
}

/** Freezes the planned release at `version`: 404, 409 `release_frozen`, `version_conflict`, `release_blocked` or `conflict`; 422 `limit_reached` or `release_scope_invalid`. */
export function freezeRelease(env: FreezeEnv, actor: SpecsChangeActor, orgId: string, releaseId: string, version: number): Promise<ReleaseRow> {
  return inFreezeTransaction(env, actor, orgId, async (tx, written) => {
    const found = await readRelease(tx, releaseId)
    if (!found) throw new ApiError('not_found')
    await lockReleases(tx, found.projectId)
    const release = await requirePlanned(tx, releaseId, version)
    await requireRoom(tx, release.projectId, 'frozen')
    return freezeInTx(tx, env, actor, release, written)
  })
}

/** Makes a release and freezes it in one transaction: it is there frozen, or not at all. */
export function createFrozenRelease(env: FreezeEnv, actor: SpecsChangeActor, orgId: string, projectId: string, body: CreateReleaseBody): Promise<ReleaseRow> {
  return inFreezeTransaction(env, actor, orgId, async (tx, written) => freezeInTx(tx, env, actor, await createRelease(tx, env, actor, projectId, body, { freezing: true }), written))
}
