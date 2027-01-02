/**
 * SRC-17 (#920): the rows of `publish_projects`, `spec_publications` and `published_pages`, in the organisation's transaction.
 */
import { createHash } from 'node:crypto'
import type { OrgTx } from '@nexgile/db'
import type { ProjectPublishing, PublicationProblem, PublishedSpecs, PublishTargetProblem, SpecPublication } from '@nexgile/platform-client'
import { isOpenTo, NOBODY } from '../../knowledge/authz.ts'
import { isShared } from '../../knowledge/shared/rule.ts'
import { restrictedUnder } from '../restricted/marks.ts'
import { versionSignatures, type PrintedSignature } from '../signatures/print.ts'
import { isStarterText, type FirstText } from '../starter-text.ts'

type Phase = SpecPublication['documents'][number]['kind']

// ── what a project publishes ─────────────────────────────────────────────────

export interface ProjectRow {
  targetId: string
  specs: PublishedSpecs
  timeZone: string
}

export async function publishingOf(tx: OrgTx, projectId: string): Promise<ProjectRow | null> {
  const [row] = await tx.named('specs.publishing.project')<ProjectRow>`
    select target_id as "targetId", specs, time_zone as "timeZone" from publish_projects where org_id = ${tx.orgId} and project_id = ${projectId}`
  return row ?? null
}

export async function storePublishing(tx: OrgTx, projectId: string, set: ProjectRow & { by: string; at: Date }): Promise<void> {
  await tx.named('specs.publishing.project_set')`
    insert into publish_projects (project_id, org_id, target_id, specs, time_zone, set_by, created_at, updated_at)
    values (${projectId}, ${tx.orgId}, ${set.targetId}, ${set.specs}, ${set.timeZone}, ${set.by}, ${set.at}, ${set.at})
    on conflict (project_id) do update set target_id = excluded.target_id, specs = excluded.specs, time_zone = excluded.time_zone, set_by = excluded.set_by, updated_at = excluded.updated_at`
}

export async function deletePublishing(tx: OrgTx, projectId: string): Promise<void> {
  await tx.named('specs.publishing.project_off')`delete from publish_projects where org_id = ${tx.orgId} and project_id = ${projectId}`
}

/** Specs of the project that are in its target, and those that somebody should look at. */
export async function countsOf(tx: OrgTx, projectId: string, targetId: string): Promise<{ published: number; toLookAt: number }> {
  const [row] = await tx.named('specs.publishing.counts')<{ published: number; toLookAt: number }>`
    select (select count(distinct w.spec_id) from published_pages w join specs s on s.org_id = w.org_id and s.id = w.spec_id
        where w.org_id = ${tx.orgId} and w.target_id = ${targetId} and w.document_id is not null and s.project_id = ${projectId})::int as published,
      (select count(*) from spec_publications u join specs s on s.org_id = u.org_id and s.id = u.spec_id
        where u.org_id = ${tx.orgId} and u.project_id = ${projectId} and u.state in ('asks', 'edited', 'failed') and s.deleted_at is null and ${isWanted(tx)})::int as "toLookAt"`
  return row!
}

export async function needAttention(tx: OrgTx, projectId: string, limit: number): Promise<ProjectPublishing['attention']> {
  return tx.named('specs.publishing.attention')<ProjectPublishing['attention'][number]>`
    select s.slug, s.title, u.state from spec_publications u join specs s on s.org_id = u.org_id and s.id = u.spec_id
    where u.org_id = ${tx.orgId} and u.project_id = ${projectId} and u.state in ('asks', 'edited', 'failed') and s.deleted_at is null and ${isWanted(tx)} order by u.updated_at desc, s.id limit ${limit}`
}

/** Whether an approval publishes the spec of `u`: as somebody said by hand, else as its project says. */
const isWanted = (tx: OrgTx) => tx.fragment`coalesce(u.wanted, exists (select 1 from publish_projects p where p.org_id = u.org_id and p.project_id = u.project_id and p.specs = 'all'))`

// ── a spec ───────────────────────────────────────────────────────────────────

export interface PublicationRow {
  wanted: boolean | null
  state: Exclude<SpecPublication['state'], 'off'>
  problem: PublicationProblem | null
  targetProblem: PublishTargetProblem | null
  limitedSources: number
  acceptedSources: string | null
  remake: boolean
  dueAt: Date | null
  failures: number
  publishedAt: Date | null
}

export async function publicationOf(tx: OrgTx, specId: string): Promise<PublicationRow | null> {
  const [row] = await tx.named('specs.publishing.spec')<PublicationRow>`
    select wanted, state, problem, target_problem as "targetProblem", limited_sources as "limitedSources", accepted_sources as "acceptedSources", remake, due_at as "dueAt", failures,
      published_at as "publishedAt"
    from spec_publications where org_id = ${tx.orgId} and spec_id = ${specId}`
  return row ?? null
}

/** The spec is published as soon as the job comes by. `wanted`, `accepted` and `remake`: only when a person says so. */
export async function markDue(tx: OrgTx, spec: { id: string; projectId: string }, at: Date, by: { wanted?: boolean; accepted?: string; remake?: boolean } = {}): Promise<void> {
  await tx.named('specs.publishing.due_spec')`
    insert into spec_publications (spec_id, org_id, project_id, wanted, state, accepted_sources, remake, due_at, updated_at)
    values (${spec.id}, ${tx.orgId}, ${spec.projectId}, ${by.wanted ?? null}, 'waiting', ${by.accepted ?? null}, ${by.remake ?? false}, ${at}, ${at})
    on conflict (spec_id) do update set state = 'waiting', problem = null, target_problem = null, failures = 0, due_at = excluded.due_at, updated_at = excluded.updated_at,
      wanted = coalesce(excluded.wanted, spec_publications.wanted), accepted_sources = coalesce(excluded.accepted_sources, spec_publications.accepted_sources),
      remake = spec_publications.remake or excluded.remake`
}

/** No approval publishes the spec any more; what is there stays. */
export async function stopPublishing(tx: OrgTx, spec: { id: string; projectId: string }, at: Date): Promise<boolean> {
  const rows = await tx.named('specs.publishing.stop_spec')`
    insert into spec_publications (spec_id, org_id, project_id, wanted, state, updated_at) values (${spec.id}, ${tx.orgId}, ${spec.projectId}, false, 'nothing', ${at})
    on conflict (spec_id) do update set wanted = false, due_at = null, state = case when spec_publications.published_at is null then 'nothing' else 'published' end, problem = null, target_problem = null, updated_at = ${at}
      where spec_publications.wanted is distinct from false
    returning 1`
  return rows.length > 0
}

/** The approval that a phase of a spec had last: the version is what is published. */
export interface ApprovedPhase {
  phase: Phase
  documentId: string
  versionId: string
  /** The number of the version that people see. */
  revision: number
  markdown: string
  approvedAt: Date
  approvals: number
  /** It is approved now; else it was reopened since. */
  current: boolean
  /** SGN-11: who signed this version. */
  signatures?: PrintedSignature[]
}

/**
 * Of each phase of a spec, the last time that all its approvals were there, with how many people had approved it then:
 * what came later, a reopened phase or its next approvals, does not change that. An activity from before that number was
 * kept is counted by the approvals of its version. A phase that was skipped has no document to read: nobody wrote it, and
 * the headings and hints of its template are for the people who write.
 */
export async function approvedPhases(tx: OrgTx, specId: string): Promise<ApprovedPhase[]> {
  const rows = await tx.named('specs.publishing.approved')<Omit<ApprovedPhase, 'revision' | 'approvals'> & Omit<FirstText, 'markdown'> & { revision: number | null; approvals: number }>`
    select x.phase, s.project_id as "projectId", s.title, s.type, v.document_id as "documentId", v.id as "versionId", v.markdown, x.at as "approvedAt", (s.workflow -> 'approvals' ->> x.phase) is not null as current,
      coalesce(v.revision, a.revision)::float8 as revision,
      coalesce(x.people, (select count(distinct coalesce(b.user_id, b.id)) from spec_phase_approvals b
        where b.org_id = s.org_id and b.spec_id = s.id and b.phase = x.phase and b.revision = coalesce(v.revision, a.revision) and (b.withdrawn_at is null or b.withdraw_reason = 'reopened')))::int as approvals
    from specs s
      cross join lateral (
        select distinct on (t.data ->> 'phase') t.data ->> 'phase' as phase, (t.data ->> 'versionId')::uuid as version_id, (t.data ->> 'people')::int as people, t.at
        from spec_activity t where t.org_id = s.org_id and t.spec_id = s.id and t.verb = 'specs.phase.approved' order by t.data ->> 'phase', t.id desc
      ) x
      join spec_document_versions v on v.org_id = s.org_id and v.id = x.version_id
      join spec_documents d on d.org_id = v.org_id and d.id = v.document_id and d.deleted_at is null
      left join lateral (select b.revision from spec_phase_approvals b where b.org_id = s.org_id and b.spec_id = s.id and b.version_id = v.id order by b.revision desc limit 1) a on true
    where s.org_id = ${tx.orgId} and s.id = ${specId} and s.deleted_at is null
    order by array_position(array['requirements', 'bugfix', 'design', 'tasks'], x.phase)`
  const written: typeof rows = []
  for (const row of rows) if (Number(row.revision) !== 1 || !(await isStarterText(tx, row.phase, row))) written.push(row)
  const signatures = await versionSignatures(tx, written.map((r) => r.versionId))
  return written.map(({ projectId: _projectId, title: _title, type: _type, ...r }) => ({ ...r, revision: Number(r.revision ?? 0), approvals: Number(r.approvals), signatures: signatures.get(r.versionId) }))
}

/** Whether something of the spec was ever approved. */
export async function wasApproved(tx: OrgTx, specId: string): Promise<boolean> {
  const [row] = await tx.named('specs.publishing.was_approved')<{ yes: boolean }>`
    select exists (select 1 from spec_activity where org_id = ${tx.orgId} and spec_id = ${specId} and verb = 'specs.phase.approved') as yes`
  return row?.yes === true
}

/** With `all`: every spec of the project of which something was approved, but those that somebody took out by hand. */
export async function markProjectDue(tx: OrgTx, projectId: string, specs: PublishedSpecs, at: Date): Promise<number> {
  const rows = await tx.named('specs.publishing.due_project')`
    insert into spec_publications as u (spec_id, org_id, project_id, state, due_at, updated_at)
    select s.id, s.org_id, s.project_id, 'waiting', ${at}, ${at} from specs s
    where s.org_id = ${tx.orgId} and s.project_id = ${projectId} and s.deleted_at is null
      and exists (select 1 from spec_activity t where t.org_id = s.org_id and t.spec_id = s.id and t.verb = 'specs.phase.approved')
      and (${specs === 'all'} or exists (select 1 from spec_publications o where o.org_id = s.org_id and o.spec_id = s.id and o.wanted))
    on conflict (spec_id) do update set state = 'waiting', problem = null, target_problem = null, failures = 0, due_at = excluded.due_at, updated_at = excluded.updated_at
      where u.wanted is distinct from false
    returning 1`
  return rows.length
}

/** The project publishes to another place: other people read it there, so a yes to limited sources is asked for again. */
export async function forgetYes(tx: OrgTx, projectId: string): Promise<void> {
  await tx.named('specs.publishing.forget_yes')`update spec_publications set accepted_sources = null where org_id = ${tx.orgId} and project_id = ${projectId} and accepted_sources is not null`
}

/**
 * A target works again: what failed because of it, or waits for it (`targetWaits`), is tried again. So is what is being published now: it may have
 * begun with what did not work, and would end as failed with nobody to try it again. One that gets through all the same is found as it is.
 */
export async function targetMended(tx: OrgTx, targetId: string, at: Date): Promise<void> {
  await tx.named('specs.publishing.mended')`
    update spec_publications u set state = 'waiting', problem = null, target_problem = null, failures = 0, due_at = ${at}, updated_at = ${at}
    from publish_projects p where p.org_id = u.org_id and p.project_id = u.project_id and p.target_id = ${targetId} and u.org_id = ${tx.orgId}
      and (u.problem in ('target_failing', 'place_closed', 'unreachable') or (u.state = 'waiting' and u.due_at > ${at}) or (u.due_at <= ${at} and u.lease_until > ${at}))`
}

// ── a run ────────────────────────────────────────────────────────────────────

export interface HeldPublication {
  wanted: boolean | null
  dueAt: Date | null
  /** Nothing is to be published: only what somebody changed there is looked for (SRC-18). */
  look: boolean
  failures: number
  remake: boolean
  acceptedSources: string | null
}

/** Holds a spec that is due, or to be looked at, so that one run at a time is at it; null when another one is, or neither is so. */
export async function holdPublication(tx: OrgTx, specId: string, now: Date, leaseMs: number): Promise<HeldPublication | null> {
  const [row] = await tx.named('specs.publishing.hold')<HeldPublication>`
    update spec_publications set lease_until = ${new Date(now.getTime() + leaseMs)}
    where org_id = ${tx.orgId} and spec_id = ${specId} and (due_at <= ${now} or look_at <= ${now}) and (lease_until is null or lease_until <= ${now})
    returning wanted, due_at as "dueAt", (due_at is null or due_at > ${now}) as look, failures, remake, accepted_sources as "acceptedSources"`
  return row ?? null
}

export interface Outcome {
  state: PublicationRow['state']
  problem?: PublicationProblem
  targetProblem?: PublishTargetProblem | null
  limitedSources?: number
  /** When it is tried again, or, of `edited`, when nobody is waited for any longer. */
  again?: Date
  /** When the pages are looked at next (SRC-18). */
  look?: Date | null
}

/** What a run came to. One that was marked as due meanwhile stays due: what came since is not published yet. */
export async function letPublicationGo(tx: OrgTx, specId: string, held: HeldPublication, o: Outcome, now: Date): Promise<void> {
  const same = tx.fragment`due_at is not distinct from ${held.dueAt}`
  await tx.named('specs.publishing.let_go')`
    update spec_publications set lease_until = null, look_at = ${o.look ?? null}, updated_at = ${now}, due_at = case when ${same} then ${o.again ?? null}::timestamptz else due_at end,
      state = case when ${same} then ${o.state} else state end, problem = case when ${same} then ${o.problem ?? null} else problem end,
      target_problem = case when ${same} then ${o.targetProblem ?? null} else target_problem end, limited_sources = case when ${same} then ${o.limitedSources ?? 0}::int else limited_sources end,
      failures = case when ${same} then ${o.state === 'failed' ? held.failures + 1 : 0}::int else failures end, remake = remake and (${o.state !== 'published'} or not (${same})),
      published_at = case when ${o.state === 'published'} then ${now} else published_at end
    where org_id = ${tx.orgId} and spec_id = ${specId}`
}

/**
 * The pages were looked at, and nothing was written (SRC-18). `until`: somebody has to decide what was changed there, until then at
 * the latest; null: nothing is left to decide; not given: the pages could not be read, so nothing is known.
 */
export async function lookedAt(tx: OrgTx, specId: string, held: HeldPublication, { until, look }: { until?: Date | null; look: Date | null }, now: Date): Promise<void> {
  // what is in the way of a publication, or on its way there, stays as it is
  const mine = tx.fragment`${until !== undefined} and due_at is not distinct from ${held.dueAt} and state in ('published', 'edited')`
  await tx.named('specs.publishing.looked_at')`
    update spec_publications set lease_until = null, look_at = ${look}, due_at = case when ${mine} then ${until ?? null}::timestamptz else due_at end,
      state = case when ${mine} then ${until ? 'edited' : 'published'} else state end, updated_at = case when ${mine} and state <> ${until ? 'edited' : 'published'} then ${now} else updated_at end
    where org_id = ${tx.orgId} and spec_id = ${specId}`
}

/** The document system asked for time, or did not answer: nothing is published to the target until then. */
export async function targetWaits(tx: OrgTx, targetId: string, until: Date): Promise<void> {
  await tx.named('specs.publishing.wait')`
    update spec_publications u set due_at = ${until} from publish_projects p
    where p.org_id = u.org_id and p.project_id = u.project_id and p.target_id = ${targetId} and u.org_id = ${tx.orgId} and u.due_at < ${until} and u.lease_until is null`
}

// ── sources that only some people can read ───────────────────────────────────

/**
 * The sources of a spec that not everybody of the project may read: a copied file with readers of its own (SRC-6), a file of
 * a list for named people (SCP-2), and a comment that Jira shows to some people only (JSY-3).
 *
 * With `withMarks` (TRC-9), also what else the mark of its documents says (restricted/marks.ts): a file with a confidentiality label,
 * and one that an agent's text rests on. What an Admin took the mark away for is not asked about any more.
 */
export async function limitedSources(tx: OrgTx, specId: string, { withMarks }: { withMarks: boolean }): Promise<{ count: number; mark: string }> {
  const rows = await tx.readFilesAs('platform', () => tx.named('specs.publishing.limited')<{ id: string; fileId: string | null }>`
    select r.id, r.file_id as "fileId" from requirement_sources r join spec_documents d on d.org_id = r.org_id and d.id = r.document_id
      left join document_mark_removals m on m.org_id = d.org_id and m.document_id = d.id
    where (m.removed_at is null or r.activated_at > m.removed_at) and r.org_id = ${tx.orgId} and d.spec_id = ${specId} and d.deleted_at is null and r.removed_at is null and r.activated_at is not null
      and (exists (select 1 from knowledge_files f where f.org_id = r.org_id and f.id = r.file_id and (f.access_state <> 'open' or not (${isOpenTo(tx, NOBODY)})
          -- SRC-8: of a source that is not shared with the project any more
          or (f.project_id is null and ${isShared(tx)} and not exists (select 1 from knowledge_source_projects g where g.org_id = f.org_id and g.project_id = r.project_id
            and g.source_id = coalesce(f.source_id, (select m.source_id from knowledge_files m where m.org_id = f.org_id and m.id = f.attached_to))))))
        or exists (select 1 from tracker_comments c where r.kind = 'ticket' and c.org_id = r.org_id and c.id = r.ref_id and c.limited))
    order by r.id`)
  const documents = withMarks ? await tx.named('specs.publishing.documents')<{ id: string }>`select id from spec_documents where org_id = ${tx.orgId} and spec_id = ${specId} and deleted_at is null` : []
  const named = new Set(rows.map((r) => r.fileId))
  const more = (await restrictedUnder(tx, documents.map((d) => d.id), { reach: 'organisation' })).filter((f) => !named.has(f.id))
  const seen = [...rows.map((r) => r.id), ...more.map((f) => `${f.id}:${f.labelId ?? ''}`)]
  return { count: seen.length, mark: createHash('sha256').update(seen.join(',')).digest('hex') }
}

// ── pages ────────────────────────────────────────────────────────────────────

export interface PageRow {
  id: string
  externalId: string
  /** Null: the page of the spec. */
  documentId: string | null
  title: string
  url: string | null
  externalVersion: string | null
  contentHash: string | null
  /** The approved version that it shows; null for the page of the spec, and before it was written. */
  versionId: string | null
  /** The version there whose text was compared last (SRC-18). */
  seenVersion: string | null
  files: string[]
}

/** Whether each approved version is there already: then only the words around it can change. */
export async function areThere(tx: OrgTx, targetId: string, specId: string, phases: readonly ApprovedPhase[]): Promise<boolean> {
  const rows = await tx.named('specs.publishing.there')<{ versionId: string }>`
    select version_id as "versionId" from published_pages where org_id = ${tx.orgId} and target_id = ${targetId} and spec_id = ${specId} and version_id is not null`
  const there = new Set(rows.map((r) => r.versionId))
  return phases.every((p) => there.has(p.versionId))
}

export async function pagesOfSpec(tx: OrgTx, targetId: string, specId: string): Promise<PageRow[]> {
  return tx.named('specs.publishing.pages')<PageRow>`
    select id, external_id as "externalId", document_id as "documentId", title, url, external_version as "externalVersion", content_hash as "contentHash", version_id as "versionId", seen_version as "seenVersion", files
    from published_pages where org_id = ${tx.orgId} and target_id = ${targetId} and spec_id = ${specId}`
}

/** What else the target holds that links can lead to: the title and the address of each document's page. */
export async function documentPages(tx: OrgTx, targetId: string, documentIds: readonly string[]): Promise<Map<string, { title: string; url: string | null }>> {
  const rows = await tx.named('specs.publishing.document_pages')<{ documentId: string; title: string; url: string | null }>`
    select document_id as "documentId", title, url from published_pages where org_id = ${tx.orgId} and target_id = ${targetId} and document_id = any(${`{${documentIds.join(',')}}`}::uuid[])`
  return new Map(rows.map((r) => [r.documentId, r]))
}

/** A page or a file that we asked for: as long as no page of ours came of it, it may be there all the same, with an answer that got lost. */
export interface AskedPage {
  targetId: string
  /** Null: the page of the spec. */
  documentId: string | null
  /** The title, or the name of the file. */
  name: string
  /** What tells that it is the one (`ConfluencePages.lost`, `SharePointFiles.lost`). */
  mark: string
}

/** Before each new page is asked for. */
export async function noteAsked(tx: OrgTx, specId: string, asked: AskedPage): Promise<void> {
  await tx.named('specs.publishing.page_asks')`update spec_publications set asked = ${JSON.stringify(asked)}::text::jsonb where org_id = ${tx.orgId} and spec_id = ${specId}`
}

export async function askedPage(tx: OrgTx, specId: string): Promise<AskedPage | null> {
  const [row] = await tx.named('specs.publishing.page_asked')<{ asked: AskedPage | null }>`select asked from spec_publications where org_id = ${tx.orgId} and spec_id = ${specId}`
  return row?.asked ?? null
}

/** Right after the page was made, before anything else is asked: from now on only this page is ever changed. */
export async function insertPage(tx: OrgTx, p: { system: string; externalId: string; targetId: string; specId: string; documentId: string | null; title: string; url: string | null; version: string | null }): Promise<string> {
  const id = Bun.randomUUIDv7()
  await tx.named('specs.publishing.page_insert')`
    insert into published_pages (id, org_id, system, external_id, target_id, spec_id, document_id, title, url, external_version)
    values (${id}, ${tx.orgId}, ${p.system}, ${p.externalId}, ${p.targetId}, ${p.specId}, ${p.documentId}, ${p.title}, ${p.url}, ${p.version})`
  await tx.named('specs.publishing.page_answered')`update spec_publications set asked = null where org_id = ${tx.orgId} and spec_id = ${p.specId}`
  return id
}

export interface PageWritten {
  title: string
  url: string | null
  version: string | null
  hash: string
  files: readonly string[]
  /** Of a document's page: what it shows. */
  approved: Pick<ApprovedPhase, 'versionId' | 'revision' | 'approvedAt' | 'approvals' | 'current'> | null
  at: Date
}

/** The page says what we wrote again: what somebody changed there before is settled. */
export async function storePage(tx: OrgTx, id: string, w: PageWritten): Promise<void> {
  const a = w.approved
  await tx.named('specs.publishing.page_edits_settled')`delete from published_page_edits where org_id = ${tx.orgId} and page_id = ${id}`
  await tx.named('specs.publishing.page_store')`
    update published_pages set title = ${w.title}, url = ${w.url}, external_version = ${w.version}, content_hash = ${w.hash},
      files = array(select jsonb_array_elements_text(${JSON.stringify(w.files)}::text::jsonb)), version_id = ${a?.versionId ?? null}, revision = ${a?.revision ?? null},
      approved_at = ${a?.approvedAt ?? null}, approvals = ${a?.approvals ?? 0}, newer_version = ${a ? !a.current : false}, seen_version = null, published_at = ${w.at}
    where org_id = ${tx.orgId} and id = ${id}`
}

/** A page of ours that was deleted there: a new one is made in its place. The row stays, for the syncs, but belongs to nothing. */
export async function letPageGo(tx: OrgTx, id: string): Promise<void> {
  await tx.named('specs.publishing.page_gone')`update published_pages set target_id = null, spec_id = null, document_id = null where org_id = ${tx.orgId} and id = ${id}`
}

export async function shownPages(tx: OrgTx, targetId: string, specId: string): Promise<{ url: string | null; documents: SpecPublication['documents'] }> {
  const rows = await tx.named('specs.publishing.shown')<{ kind: Phase | null; title: string; url: string | null; revision: number | null; approvedAt: Date | null; approvals: number; newer: boolean }>`
    select d.kind, w.title, w.url, w.revision::float8 as revision, w.approved_at as "approvedAt", w.approvals, w.newer_version as newer
    from published_pages w left join spec_documents d on d.org_id = w.org_id and d.id = w.document_id
    where w.org_id = ${tx.orgId} and w.target_id = ${targetId} and w.spec_id = ${specId} and w.published_at is not null
    order by array_position(array['requirements', 'bugfix', 'design', 'tasks'], d.kind)`
  return {
    url: rows.find((r) => r.kind === null)?.url ?? null,
    documents: rows.flatMap((r) =>
      r.kind !== null && r.approvedAt !== null ? [{ kind: r.kind, title: r.title, url: r.url ?? '', version: Number(r.revision ?? 0), approvedAt: r.approvedAt.toISOString(), approvals: Number(r.approvals), newerVersion: r.newer }] : [],
    ),
  }
}

/** Of ids of a document system: those that are pages of ours, which a sync leaves out. */
export async function pagesOfOurs(tx: OrgTx, system: string, ids: readonly string[]): Promise<Set<string>> {
  if (ids.length === 0) return new Set()
  const rows = await tx.named('specs.publishing.ours')<{ id: string }>`
    select external_id as id from published_pages where org_id = ${tx.orgId} and system = ${system} and external_id = any(array(select jsonb_array_elements_text(${JSON.stringify(ids)}::text::jsonb)))`
  return new Set(rows.map((r) => r.id))
}

/** How `published_pages.system` names where a page is. */
export const systemOf = {
  confluence: (address: string) => address.toLowerCase(),
  library: (driveId: string) => `sharepoint:${driveId}`,
}
