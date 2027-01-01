/**
 * SRC-19: the report of the files that were removed (`knowledge_removals`), for the organisation's Owners and Admins: which,
 * when, why, how much was stored, and where words of each still stood when it went. Nothing of a file is in it, not even
 * its name. What a place is called and where it opens is read when the report is, so a document that was renamed or
 * deleted since shows as it is now. Whose conversation it is stands there instead of its title, and a restricted finding
 * has none either: an Admin may not see what is in them. Neither has another knowledge file that they may not read (SRC-6).
 */
import { forNobody, type OrgTx } from '@nexgile/db'
import { feedbackKey, openPointKey, type KnowledgeRemoval, type KnowledgeRemovalDetail, type KnowledgeRemovalPlace, type KnowledgeRemovalPlaceKind, type SpecsSearchResult } from '@nexgile/platform-client'
import { ApiError } from '../../http/errors.ts'
import { decodeCursor, encodeCursor } from '../../modules/orgs/store.ts'
import { documentPath } from '../../specs/search/query.ts'

interface RemovalRow {
  id: string
  us: string
  fileId: string
  projectId: string | null
  projectKey: string | null
  projectName: string | null
  reason: string
  sourceId: string | null
  sourceName: string | null
  sourceKind: string | null
  withFileId: string | null
  goneAt: Date | null
  afterDays: number | null
  askedBy: string | null
  askedByName: string | null
  askedAt: Date
  state: KnowledgeRemoval['state']
  removedAt: Date | null
  versions: number
  bytes: number
  quotesCleared: number
  placesState: KnowledgeRemoval['placesState']
  placeCount: number
}

const iso = (d: Date | null) => (d ? d.toISOString() : null)

const removalJson = (r: RemovalRow): KnowledgeRemoval => ({
  id: r.id,
  fileId: r.fileId,
  project: r.projectId && r.projectKey ? { id: r.projectId, key: r.projectKey, name: r.projectName ?? '' } : null,
  reason: r.reason,
  source: r.sourceId && r.sourceName !== null ? { id: r.sourceId, name: r.sourceName } : null,
  sourceKind: r.sourceKind,
  withFileId: r.withFileId,
  goneAt: iso(r.goneAt),
  afterDays: r.afterDays === null ? null : Number(r.afterDays),
  askedBy: r.askedBy ? { id: r.askedBy, name: r.askedByName ?? '' } : null,
  askedAt: r.askedAt.toISOString(),
  state: r.state,
  removedAt: iso(r.removedAt),
  versions: Number(r.versions),
  bytes: Number(r.bytes),
  quotesCleared: Number(r.quotesCleared),
  placesState: r.placesState,
  placeCount: Number(r.placeCount),
})

async function readRemovals(tx: OrgTx, where: { id: string } | { after: { us: string; id: string } | null; limit: number }): Promise<RemovalRow[]> {
  const id = 'id' in where ? where.id : null
  const after = 'id' in where ? null : where.after
  return tx.named('knowledge.removals.list')<RemovalRow>`
    select r.id, (extract(epoch from r.asked_at) * 1000000)::bigint::text as us, r.file_id as "fileId", r.project_id as "projectId", p.key as "projectKey", p.name as "projectName", r.reason,
      r.source_id as "sourceId", s.name as "sourceName", r.source_kind as "sourceKind", r.with_file_id as "withFileId", r.gone_at as "goneAt", r.after_days as "afterDays",
      r.asked_by as "askedBy", u.display_name as "askedByName", r.asked_at as "askedAt", r.state, r.removed_at as "removedAt", r.versions, r.bytes::float8 as bytes,
      r.quotes_cleared as "quotesCleared", r.places_state as "placesState",
      (select count(*)::int from knowledge_removal_places x where x.org_id = r.org_id and x.removal_id = r.id) as "placeCount"
    from knowledge_removals r
      left join spec_projects p on p.id = r.project_id and p.org_id = r.org_id
      left join knowledge_sources s on s.id = r.source_id and s.org_id = r.org_id
      left join users u on u.id = r.asked_by
    where r.org_id = ${tx.orgId} and (${id}::uuid is null or r.id = ${id}::uuid)
      and (${after?.us ?? null}::text is null or (r.asked_at, r.id) < (to_timestamp(0) + ${after?.us ?? '0'}::bigint * interval '1 microsecond', ${after?.id ?? null}::uuid))
    order by r.asked_at desc, r.id desc limit ${'id' in where ? 1 : where.limit + 1}`
}

/** The files that were removed, the last first. */
export async function listRemovals(tx: OrgTx, q: { limit: number; cursor?: string }): Promise<{ items: KnowledgeRemoval[]; nextCursor: string | null }> {
  const rows = await readRemovals(tx, { after: decodeCursor(q.cursor), limit: q.limit })
  const page = rows.slice(0, q.limit)
  const last = page[page.length - 1]
  return { items: page.map(removalJson), nextCursor: rows.length > q.limit && last ? encodeCursor(last.us, last.id) : null }
}

interface PlaceRow {
  kind: KnowledgeRemovalPlaceKind
  objectId: string
  documentId: string | null
  projectName: string | null
  projectKey: string | null
  passages: number
  chars: number
  current: boolean
}

/** What a place is now: `path` below its project's address, or below `/o/<slug>/` when it starts with `/`. */
interface Named {
  id: string
  title: string | null
  path: string | null
  gone?: boolean
  person?: string | null
}

const uuids = (ids: readonly string[]) => `{${ids.join(',')}}`
type NamesOf = (tx: OrgTx, ids: readonly string[], viewerId: string) => Promise<Named[]>

/** How each kind is called and where it opens. A row that is not found is gone. The document's own kinds are below. */
const NAMES: Partial<Record<KnowledgeRemovalPlaceKind, NamesOf>> = {
  spec: (tx, ids) => tx.named('knowledge.removals.specs')<Named>`select id::text as id, title, 's/' || slug as path, deleted_at is not null as gone from specs where org_id = ${tx.orgId} and id = any(${uuids(ids)}::uuid[])`,
  // KNW-5: one that nobody kept yet is there for who asked the agent for it alone
  drawing: (tx, ids, viewerId) => tx.named('knowledge.removals.drawings')<Named>`
    select w.id::text as id, case when o.open then w.title end as title, case when o.open then 'knowledge/drawings/' || w.id end as path, d.deleted_at is not null or s.deleted_at is not null as gone
    from spec_drawings w cross join lateral (select exists (select 1 from spec_drawing_versions v where v.org_id = w.org_id and v.drawing_id = w.id and (v.kept_at is not null or v.made_by = ${viewerId}::uuid)) as open) o
      left join spec_documents d on d.org_id = w.org_id and d.id = w.document_id left join specs s on s.org_id = d.org_id and s.id = d.spec_id
    where w.org_id = ${tx.orgId} and w.id = any(${uuids(ids)}::uuid[])`,
  // only its own person may open a conversation
  chat: async (tx, ids, viewerId) => [...(await tx.named('knowledge.removals.chats')<Named>`
    select c.id::text as id, case when c.user_id = ${viewerId} then c.title end as title, case when c.user_id = ${viewerId} then 'ask?chat=' || c.id end as path, c.deleted_at is not null as gone, u.display_name as person
    from spec_agent_chats c left join users u on u.id = c.user_id where c.org_id = ${tx.orgId} and c.id = any(${uuids(ids)}::uuid[])`),
  // one in a project that is shut to the viewer (ORG-1) is there all the same
  ...(await forNobody(tx, () => tx.named('knowledge.removals.studio_chats')<Named>`
    select c.id::text as id, case when o.own then c.title end as title, case when o.own then '/studio/projects/' || c.project_id || '/assistant?chat=' || c.id end as path, c.deleted_at is not null as gone, u.display_name as person
    from studio_chats c cross join lateral (select c.user_id = ${viewerId} and not studio_project_shut_to(c.org_id, c.project_id::text, ${viewerId}) as own) o
      left join users u on u.id = c.user_id where c.org_id = ${tx.orgId} and c.id = any(${uuids(ids)}::uuid[])`))],
  work_item: (tx, ids) => tx.named('knowledge.removals.items')<Named>`
    select w.id::text as id, w.title, 'items/' || p.key || '-' || w.number as path from work_items w join spec_projects p on p.id = w.project_id and p.org_id = w.org_id where w.org_id = ${tx.orgId} and w.id = any(${uuids(ids)}::uuid[])`,
  test_case: (tx, ids) => tx.named('knowledge.removals.cases')<Named>`select id::text as id, title, 'tests/cases/' || number as path, deleted_at is not null as gone from test_cases where org_id = ${tx.orgId} and id = any(${uuids(ids)}::uuid[])`,
  test_run: (tx, ids) => tx.named('knowledge.removals.runs')<Named>`select id::text as id, name as title, 'tests/runs/' || id as path, deleted_at is not null as gone from test_runs where org_id = ${tx.orgId} and id = any(${uuids(ids)}::uuid[])`,
  test_bug: (tx, ids) => tx.named('knowledge.removals.bugs')<Named>`select id::text as id, title, 'tests/bugs/' || number as path, deleted_at is not null as gone from test_bugs where org_id = ${tx.orgId} and id = any(${uuids(ids)}::uuid[])`,
  shared_requirement: (tx, ids) => tx.named('knowledge.removals.shared')<Named>`
    select id::text as id, title, 'shared-requirements/' || id as path from shared_requirements where org_id = ${tx.orgId} and id = any(${uuids(ids)}::uuid[])`,
  // SCP-2: a list for named people, and a file of it, say only that they are there to who is not one of them
  demand_list: (tx, ids) => tx.named('knowledge.removals.demands')<Named>`
    select l.id::text as id, l.name as title, case when p.kind = 'org_knowledge' then '/specs/regulations?list=' else 'demands?list=' end || l.id as path from demand_lists l join spec_projects p on p.org_id = l.org_id and p.id = l.project_id
    where l.org_id = ${tx.orgId} and l.id = any(${uuids(ids)}::uuid[])
    union all select h.id::text, null, null from unnest(hidden_demand_lists()) as h(id) where h.id = any(${uuids(ids)}::uuid[])`,
  open_point: async (tx, ids) =>
    (await tx.named('knowledge.removals.points')<{ id: string; title: string; number: number }>`select id::text as id, title, number from open_points where org_id = ${tx.orgId} and id = any(${uuids(ids)}::uuid[])`).map((r) => ({ id: r.id, title: r.title, path: `open-points/${openPointKey(Number(r.number))}` })),
  // DFT-3 gives a difference a page of its own
  difference: (tx, ids) => tx.named('knowledge.removals.differences')<Named>`select id::text as id, question as title, null as path from drift_differences where org_id = ${tx.orgId} and id = any(${uuids(ids)}::uuid[])`,
  old_spec_decision: (tx, ids) => tx.named('knowledge.removals.old_spec_decisions')<Named>`select id::text as id, left(now_text, 300) as title, 'old-specs' as path from old_spec_decisions where org_id = ${tx.orgId} and id = any(${uuids(ids)}::uuid[])`,
  rule_sample: (tx, ids) => tx.named('knowledge.removals.rule_samples')<Named>`select id::text as id, null as title, 'old-system?step=experts' as path from rule_samples where org_id = ${tx.orgId} and id = any(${uuids(ids)}::uuid[])`,
  word_change: (tx, ids) => tx.named('knowledge.removals.word_changes')<Named>`select id::text as id, null as title, 'old-system/words' as path from word_changes where org_id = ${tx.orgId} and id = any(${uuids(ids)}::uuid[])`,
  outside_action_list: (tx, ids) => tx.named('knowledge.removals.outside_actions')<Named>`select id::text as id, null as title, 'actions/' || id::text as path from outside_action_lists where org_id = ${tx.orgId} and id = any(${uuids(ids)}::uuid[])`,
  value_change: (tx, ids) => tx.named('knowledge.removals.value_changes')<Named>`select id::text as id, null as title, null as path from value_changes where org_id = ${tx.orgId} and id = any(${uuids(ids)}::uuid[])`,
  feedback_item: async (tx, ids) =>
    (await tx.named('knowledge.removals.feedback')<{ id: string; title: string; number: number }>`select id::text as id, title, number from feedback_items where org_id = ${tx.orgId} and id = any(${uuids(ids)}::uuid[])`).map((r) => ({ id: r.id, title: r.title, path: `feedback/${feedbackKey(Number(r.number))}` })),
  feedback_theme: (tx, ids) => tx.named('knowledge.removals.themes')<Named>`select id::text as id, title, 'feedback/themes/THM-' || number as path from feedback_themes where org_id = ${tx.orgId} and id = any(${uuids(ids)}::uuid[])`,
  // a ticket is read in the tracker itself: its key and title find it there
  ticket: (tx, ids) => tx.named('knowledge.removals.tickets')<Named>`select id::text as id, left(key || ' ' || title, 300) as title, 'settings/tickets' as path from tracker_items where org_id = ${tx.orgId} and id = any(${uuids(ids)}::uuid[])`,
  term: (tx, ids) => tx.named('knowledge.removals.terms')<Named>`select id::text as id, term as title, case when project_id is not null then 'settings/terms' end as path from spec_terms where org_id = ${tx.orgId} and id = any(${uuids(ids)}::uuid[])`,
  template: (tx, ids) => tx.named('knowledge.removals.templates')<Named>`select id::text as id, null as title, case when project_id is not null then 'settings/templates' end as path from spec_templates where org_id = ${tx.orgId} and id = any(${uuids(ids)}::uuid[])
    union all select id::text, null, case when project_id is not null then 'settings/templates' end from requirement_case_lists where org_id = ${tx.orgId} and id = any(${uuids(ids)}::uuid[])`,
  parity_plan: (tx, ids) => tx.named('knowledge.removals.parity')<Named>`select id::text as id, name as title, 'parity?plan=' || id as path from parity_plans where org_id = ${tx.orgId} and id = any(${uuids(ids)}::uuid[])`,
  cutover_plan: (tx, ids) => tx.named('knowledge.removals.cutover')<Named>`select id::text as id, name as title, 'switch-over?plan=' || id as path from cutover_plans where org_id = ${tx.orgId} and id = any(${uuids(ids)}::uuid[])`,
  product_merge: (tx, ids) => tx.named('knowledge.removals.product_merges')<Named>`select id::text as id, name as title, 'merge?merge=' || id as path from product_merges where org_id = ${tx.orgId} and id = any(${uuids(ids)}::uuid[])`,
  lost_program: (tx, ids) => tx.named('knowledge.removals.lost_programs')<Named>`select id::text as id, name as title, 'lost-programs/' || id as path from lost_programs where org_id = ${tx.orgId} and id = any(${uuids(ids)}::uuid[])`,
  platform_upgrade: (tx, ids) => tx.named('knowledge.removals.platform_upgrades')<Named>`select id::text as id, name as title, 'upgrades/' || id as path from vendor_upgrades where org_id = ${tx.orgId} and id = any(${uuids(ids)}::uuid[])`,
  release: (tx, ids) => tx.named('knowledge.removals.releases')<Named>`select id::text as id, name as title, 'releases/' || id as path, deleted_at is not null as gone from spec_releases where org_id = ${tx.orgId} and id = any(${uuids(ids)}::uuid[])`,
  automation: (tx, ids) => tx.named('knowledge.removals.automations')<Named>`select id::text as id, name as title, 'automations/' || id as path from automations where org_id = ${tx.orgId} and id = any(${uuids(ids)}::uuid[])`,
  project: (tx, ids) => tx.named('knowledge.removals.projects')<Named>`select id::text as id, name as title, 'settings/general' as path from spec_projects where org_id = ${tx.orgId} and id = any(${uuids(ids)}::uuid[])`,
  project_request: (tx, ids) => tx.named('knowledge.removals.requests')<Named>`select id::text as id, title, 'requests/' || id as path from project_requests where org_id = ${tx.orgId} and id = any(${uuids(ids)}::uuid[])`,
  expert_interview: (tx, ids) => tx.named('knowledge.removals.interviews')<Named>`
    select i.id::text as id, null as title, 'checks/interviews/' || i.id as path, u.display_name as person from expert_interviews i left join users u on u.id = i.expert_user_id where i.org_id = ${tx.orgId} and i.id = any(${uuids(ids)}::uuid[])`,
  urgent_fix: (tx, ids) => tx.named('knowledge.removals.fixes')<Named>`select id::text as id, null as title, 'urgent-fixes/' || id as path from urgent_fixes where org_id = ${tx.orgId} and id = any(${uuids(ids)}::uuid[])`,
  change_request: (tx, ids) => tx.named('knowledge.removals.changes')<Named>`select id::text as id, 'CR-' || number || ': ' || title as title, 'changes/CR-' || number as path from change_requests where org_id = ${tx.orgId} and id = any(${uuids(ids)}::uuid[])`,
  // its page opens for the people on its list only
  finding: (tx, ids) => tx.named('knowledge.removals.findings')<Named>`select id::text as id, null as title, 'security/' || id as path from restricted_findings where org_id = ${tx.orgId} and id = any(${uuids(ids)}::uuid[])`,
  skill: (tx, ids) => tx.named('knowledge.removals.skills')<Named>`select id::text as id, name as title, '/specs/skills-library/' || id as path from library_skills where org_id = ${tx.orgId} and id = any(${uuids(ids)}::uuid[])`,
  // ORG-1: of one that only some people see, the others hear only that it is there
  studio_project: (tx, ids) => tx.named('knowledge.removals.studio')<Named>`
    select id::text as id, title || case when branch_of is null then '' else ' (' || branch_name || ')' end as title, '/studio/projects/' || id as path, deleted_at is not null as gone from studio_projects where org_id = ${tx.orgId} and id = any(${uuids(ids)}::uuid[])
    union all select h.id::text, null, null, false from studio_projects_shut() as h(id) where h.id = any(${uuids(ids)}::uuid[])`,
  // the map is one place: the name of an entry can be one that this person may not see
  company_map: (tx, ids) => tx.named('knowledge.removals.company_map')<Named>`select org_id::text as id, null as title, '/map' as path from company_maps where org_id = ${tx.orgId} and org_id = any(${uuids(ids)}::uuid[])`,
  // a title that nobody approved is for who put it in
  studio_store: (tx, ids) => tx.named('knowledge.removals.studio_store')<Named>`
    select e.id::text as id, (select v.title from studio_store_versions v where v.org_id = e.org_id and v.entry_id = e.id and v.state = 'approved' order by v.number desc limit 1) as title,
      '/studio/store/' || e.id as path, e.withdrawn_at is not null as gone
    from studio_store_entries e where e.org_id = ${tx.orgId} and e.id = any(${uuids(ids)}::uuid[])`,
  // LIB-4: the title that others saw. One that nobody approved is for who sent it
  studio_given: (tx, ids) => tx.named('knowledge.removals.studio_given')<Named>`
    select g.id::text as id, (select v.title from studio_given_versions v where v.org_id = g.org_id and v.given_id = g.id and v.state in ('approved', 'ended') order by v.number desc limit 1) as title,
      '/studio/store/giving' as path, g.ended_at is not null as gone
    from studio_given_projects g where g.org_id = ${tx.orgId} and g.id = any(${uuids(ids)}::uuid[])`,
  studio_text: (tx, ids) => tx.named('knowledge.removals.studio_texts')<Named>`
    select t.id::text as id, v.title, '/studio/texts/' || t.id as path from studio_texts t join studio_text_versions v on v.org_id = t.org_id and v.text_id = t.id and v.version = t.version
    where t.org_id = ${tx.orgId} and t.id = any(${uuids(ids)}::uuid[])`,
  studio_outside_agent: (tx, ids) => tx.named('knowledge.removals.studio_outside_agents')<Named>`select id::text as id, name as title, '/studio/agents/outside/' || id as path from studio_registry_outside where org_id = ${tx.orgId} and id = any(${uuids(ids)}::uuid[])`,
  // a judge is opened on the page of the tests of a project, and it is in no one of them: its title says which one it is
  studio_judge: (tx, ids) => tx.named('knowledge.removals.studio_judges')<Named>`
    select j.id::text as id, v.title, null as path from studio_judges j join studio_judge_versions v on v.org_id = j.org_id and v.judge_id = j.id and v.version = j.version
    where j.org_id = ${tx.orgId} and j.id = any(${uuids(ids)}::uuid[])`,
  studio_decision_table: (tx, ids) => tx.named('knowledge.removals.studio_decision_tables')<Named>`
    select t.id::text as id, v.title, '/studio/decision-tables/' || t.id as path from studio_decision_tables t join studio_decision_table_versions v on v.org_id = t.org_id and v.table_id = t.id and v.version = t.version
    where t.org_id = ${tx.orgId} and t.id = any(${uuids(ids)}::uuid[])`,
  quality_question: (tx, ids) => tx.named('knowledge.removals.quality')<Named>`select entry_id as id, null as title, '/specs/quality-questions' as path from quality_entries where org_id = ${tx.orgId} and entry_id in (select jsonb_array_elements_text((${{ ids }}::jsonb) -> 'ids'))`,
  // SRC-6, SCP-2: that a copy is there is said to everyone here, and what it is called and where it opens to those who may read it
  topic: (tx, ids) => tx.named('knowledge.removals.topics')<Named>`select id::text as id, content ->> 'name' as title, '/specs/topics' as path from organization_topics where org_id = ${tx.orgId} and id = any(${uuids(ids)}::uuid[])`,
  knowledge_file: async (tx, ids) => {
    const files = await tx.readFilesAs('platform', () => tx.named('knowledge.removals.files')<Named>`
      select id::text as id, status = 'deleted' as gone from knowledge_files where org_id = ${tx.orgId} and id = any(${uuids(ids)}::uuid[])
      union all select id::text, false from unnest(hidden_knowledge_files()) as h(id) where id = any(${uuids(ids)}::uuid[])`)
    const readable = await tx.named('knowledge.removals.file_names')<{ id: string; name: string; place: string }>`
      select id::text as id, name, case when project_id is null then '/settings/knowledge' else 'knowledge' end as place from knowledge_files where org_id = ${tx.orgId} and id = any(${uuids(ids)}::uuid[]) and status <> 'deleted'`
    const named = new Map(readable.map((r) => [r.id, r]))
    return files.map((f) => ({ id: f.id, title: named.get(f.id)?.name ?? null, path: named.get(f.id)?.place ?? null, gone: f.gone === true }))
  },
}

interface DocumentPlace {
  id: string
  kind: NonNullable<SpecsSearchResult['documentKind']>
  name: string | null
  title: string
  specId: string | null
  specSlug: string | null
  gone: boolean
}

/** One removed file with its places, those with the most of it first. 404 without it. */
export async function getRemoval(tx: OrgTx, removalId: string, viewerId: string): Promise<KnowledgeRemovalDetail> {
  const [row] = await readRemovals(tx, { id: removalId })
  if (!row) throw new ApiError('not_found')
  const rows = await tx.named('knowledge.removals.places')<PlaceRow>`
    select x.kind, x.object_id as "objectId", x.document_id as "documentId", p.name as "projectName", p.key as "projectKey", x.passages, x.chars, x.current_text as current
    from knowledge_removal_places x left join spec_projects p on p.id = x.project_id and p.org_id = x.org_id
    where x.org_id = ${tx.orgId} and x.removal_id = ${removalId} order by x.current_text desc, x.chars desc, x.passages desc, x.kind, x.object_id`
  const [org] = await tx.named('knowledge.removals.org')<{ slug: string }>`select slug from organizations where id = ${tx.orgId}`
  const base = `/o/${encodeURIComponent(org?.slug ?? '')}`
  const documentIds = [...new Set(rows.flatMap((r) => (r.documentId ? [r.documentId] : [])))]
  const documents = new Map(
    (
      await tx.named('knowledge.removals.documents')<DocumentPlace>`
        select d.id, d.kind, d.name, case when s.id is null then d.title else s.title || ': ' || d.title end as title, d.spec_id as "specId", s.slug as "specSlug", d.deleted_at is not null or s.deleted_at is not null as gone
        from spec_documents d left join specs s on s.id = d.spec_id and s.org_id = d.org_id where d.org_id = ${tx.orgId} and d.id = any(${uuids(documentIds)}::uuid[])`
    ).map((d) => [d.id, d]),
  )
  // a thread whose comments were all deleted says nothing any more, unless it quotes the text it stands at
  const threads = rows.filter((r) => r.kind === 'comment').map((r) => r.objectId)
  const silent = new Set(
    (
      await tx.named('knowledge.removals.silent_threads')<{ id: string }>`
        select t.id::text as id from spec_comment_threads t where t.org_id = ${tx.orgId} and t.id = any(${uuids(threads)}::uuid[]) and coalesce(t.anchor ->> 'quote', '') = ''
          and not exists (select 1 from spec_comments c where c.org_id = t.org_id and c.thread_id = t.id and c.deleted_at is null)`
    ).map((t) => t.id),
  )
  const named = new Map<string, Named>()
  for (const [kind, names] of Object.entries(NAMES)) {
    const ids = rows.filter((r) => r.kind === kind).map((r) => r.objectId)
    if (ids.length > 0) for (const n of await names(tx, ids, viewerId)) named.set(`${kind}:${n.id}`, n)
  }
  const ofDocument = (r: PlaceRow): Named | undefined => {
    const doc = r.documentId ? documents.get(r.documentId) : undefined
    if (!doc) return undefined
    const path =
      doc.kind === 'knowledge'
        ? `${base}/specs/knowledge/${doc.id}`
        : doc.kind === 'contract' && doc.specSlug && r.projectKey
          ? `${base}/specs/${encodeURIComponent(r.projectKey)}/s/${encodeURIComponent(doc.specSlug)}/contract/${doc.id}`
          : r.projectKey
            ? documentPath(org?.slug ?? '', r.projectKey, doc, doc.specSlug ?? undefined)
            : null
    return { id: r.objectId, title: doc.title, path: path && r.kind === 'comment' ? `${path}?thread=${r.objectId}` : path, gone: doc.gone || silent.has(r.objectId) }
  }
  const places = rows.map((r): KnowledgeRemovalPlace => {
    const direct = named.get(`${r.kind}:${r.objectId}`)
    // a suggestion, a comment and an agent's job are found through their document
    const it = direct ?? (r.kind in NAMES ? undefined : ofDocument(r))
    const gone = it ? it.gone === true : r.kind !== 'agent_job'
    const url = !it?.path || gone ? null : direct ? (it.path.startsWith('/') ? `${base}${it.path}` : r.projectKey ? `${base}/specs/${encodeURIComponent(r.projectKey)}/${it.path}` : null) : it.path
    return {
      kind: r.kind,
      objectId: r.objectId,
      title: it?.title?.slice(0, 300) ?? null,
      url: url !== null && url.length <= 500 ? url : null,
      projectName: r.projectName,
      person: it?.person ?? null,
      passages: Number(r.passages),
      chars: Number(r.chars),
      current: r.current,
      gone,
    }
  })
  return { removal: removalJson(row), places }
}
