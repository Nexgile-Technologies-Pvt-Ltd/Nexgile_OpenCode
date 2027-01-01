/**
 * DPH-7: what goes along when a feature is joined with its second page (join.ts, docs/specs/features.md#one-page-for-each-feature), table by
 * table: comments, sources, answered cases, attachments, versions, links, work items, tests. Every row that is changed is written down
 * (`feature_join_rows`) with its columns of before and after, never with words of a page, so that taking the join back puts each one where it was.
 *
 * A `Place` says for a table what is set. A row that somebody moved elsewhere since stays there: only what still stands as the join left it goes
 * back. `__tests__/join-tables.integration.ts` names every other table that knows a spec or a document, with the reason why nothing of it goes along,
 * and fails for a new one until somebody decided.
 */
import type { OrgTx, SqlFragment } from '@nexgile/db'
import { agentChatHeadings } from '@nexgile/shared/specs/agent-chat-prompt'
import { quoteThere, type PlaceNow } from '@nexgile/spec-model/feature-pair'
import { getSpecRow } from '../store.ts'
import { uuidArray } from '../work-items/rules.ts'

export interface Moving {
  joinId: string
  projectId: string
  /** From this document (or spec) to that document. */
  from: string
  to: string
  /** Where each requirement, criterion and heading of `from` stands in `to`; empty for two texts that are the same. */
  ids: Readonly<Record<string, PlaceNow>>
  /** The headings of `from` that have other words in `to`, by the name of each in an address. */
  headings?: Readonly<Record<string, { slug: string; text: string }>>
}

/** Where the headings of the spec are on the page: the one of the same requirement, or the section that is the same. */
export function headingsThere(spec: string, page: string, ids: Moving['ids']): NonNullable<Moving['headings']> {
  const headings = agentChatHeadings(page)
  return Object.fromEntries(
    agentChatHeadings(spec).flatMap(({ slug, text }) => {
      const words = quoteThere(text, ids)
      const now = headings.find((h) => h.text === words) ?? headings.find((h) => `#${h.slug}` === ids[`#${slug}`]?.id)
      return now ? [[slug, { slug: now.slug, text: now.text }]] : []
    }),
  )
}

interface Place {
  table: SqlFragment
  /** The column that names a row; `id` when it is not said. */
  key?: SqlFragment
  /** The rows of `from`; `t` is the table. */
  where: SqlFragment
  set: SqlFragment
  /** What is kept of a row before and after. */
  kept: SqlFragment
  /** Of taking back: what is set again from `l.before`, for a row that still stands as `l.after` says. */
  back: SqlFragment
  still: SqlFragment
}

/** Tables whose rows name a document in `document_id` and nothing else that changes. */
const plain = (tx: OrgTx, m: Moving, table: SqlFragment, more: { key?: SqlFragment; where?: SqlFragment } = {}): Place => ({
  table,
  ...(more.key ? { key: more.key } : {}),
  where: tx.fragment`t.document_id = ${m.from} ${more.where ?? tx.fragment``}`,
  set: tx.fragment`document_id = ${m.to}`,
  kept: tx.fragment`jsonb_build_object('document_id', t.document_id)`,
  back: tx.fragment`document_id = (l.before->>'document_id')::uuid`,
  still: tx.fragment`t.document_id = (l.after->>'document_id')::uuid`,
})

/** Tables whose rows stand at a place of a document: `anchor` with the words it had. */
const anchored = (tx: OrgTx, m: Moving, table: SqlFragment, more: { where?: SqlFragment } = {}): Place => {
  const ids = tx.fragment`(${m.ids}::jsonb -> t.anchor)`
  return {
    table,
    where: tx.fragment`t.document_id = ${m.from} ${more.where ?? tx.fragment``}`,
    set: tx.fragment`document_id = ${m.to}, anchor = coalesce(${ids} ->> 'id', t.anchor), anchor_text = coalesce(${ids} ->> 'text', t.anchor_text)`,
    kept: tx.fragment`jsonb_build_object('document_id', t.document_id, 'anchor', t.anchor, 'gone', t.anchor_gone_at)`,
    back: tx.fragment`document_id = (l.before->>'document_id')::uuid, anchor = l.before->>'anchor', anchor_gone_at = (l.before->>'gone')::timestamptz`,
    still: tx.fragment`t.document_id = (l.after->>'document_id')::uuid`,
  }
}

/** The comments of a document, with the people who were asked in them. */
const talkOf = (tx: OrgTx, m: Moving): Record<string, Place> => ({
  spec_comment_threads: {
    ...plain(tx, m, tx.fragment`spec_comment_threads`),
    // the place in the text is found by its words (`reconcileOrphans`); only where it was is kept, not the words
    kept: tx.fragment`jsonb_build_object('document_id', t.document_id, 'start', t.anchor->'start', 'end', t.anchor->'end', 'orphaned_at', t.orphaned_at)`,
    back: tx.fragment`document_id = (l.before->>'document_id')::uuid, orphaned_at = (l.before->>'orphaned_at')::timestamptz,
      anchor = case when jsonb_typeof(l.before->'start') = 'null' then t.anchor else t.anchor || jsonb_build_object('start', l.before->'start', 'end', l.before->'end') end`,
  },
  source_questions: plain(tx, m, tx.fragment`source_questions`),
  spec_review_questions: plain(tx, m, tx.fragment`spec_review_questions`, { key: tx.fragment`t.thread_id` }),
  spec_attachments: {
    ...plain(tx, m, tx.fragment`spec_attachments`),
    set: tx.fragment`document_id = ${m.to}, target_id = case when t.target_type = 'document' then ${m.to}::uuid else t.target_id end`,
    kept: tx.fragment`jsonb_build_object('document_id', t.document_id, 'target_id', t.target_id)`,
    back: tx.fragment`document_id = (l.before->>'document_id')::uuid, target_id = (l.before->>'target_id')::uuid`,
  },
})

/** The invitations that nobody accepted yet, and that begin on this page. */
const invited = (tx: OrgTx, m: Moving, kind: 'spec' | 'document'): Place => ({
  table: tx.fragment`invitations`,
  where: tx.fragment`t.start_kind = ${kind} and t.start_id = ${m.from} and t.accepted_at is null and t.revoked_at is null`,
  set: tx.fragment`start_kind = 'document', start_id = ${m.to}`,
  kept: tx.fragment`jsonb_build_object('kind', t.start_kind, 'id', t.start_id)`,
  back: tx.fragment`start_kind = l.before->>'kind', start_id = (l.before->>'id')::uuid`,
  still: tx.fragment`t.start_id = (l.after->>'id')::uuid`,
})

/** Everything that names a document of the spec, with the document that has its text now. */
const documentPlaces = (tx: OrgTx, m: Moving): Record<string, Place> => ({
  ...talkOf(tx, m),
  requirement_sources: anchored(tx, m, tx.fragment`requirement_sources`),
  requirement_case_states: {
    ...anchored(tx, m, tx.fragment`requirement_case_states`, {
      // of a requirement that both pages have, the page's own answer to a case stands
      where: tx.fragment`and not exists (select 1 from requirement_case_states o where o.org_id = t.org_id and o.document_id = ${m.to} and o.case_id = t.case_id
        and o.anchor = coalesce(${m.ids}::jsonb -> t.anchor ->> 'id', t.anchor) and o.anchor_gone_at is null)`,
    }),
    set: tx.fragment`document_id = ${m.to}, anchor = coalesce(${m.ids}::jsonb -> t.anchor ->> 'id', t.anchor), anchor_text = coalesce(${m.ids}::jsonb -> t.anchor ->> 'text', t.anchor_text),
      criteria = coalesce((select jsonb_agg(c.v || jsonb_build_object('anchor', coalesce(${m.ids}::jsonb -> (c.v->>'anchor') ->> 'id', c.v->>'anchor')) order by c.n)
        from jsonb_array_elements(t.criteria) with ordinality as c(v, n)), '[]'::jsonb)`,
    kept: tx.fragment`jsonb_build_object('document_id', t.document_id, 'anchor', t.anchor, 'gone', t.anchor_gone_at, 'criteria', (select jsonb_agg(c.v->'anchor' order by c.n) from jsonb_array_elements(t.criteria) with ordinality as c(v, n)))`,
    back: tx.fragment`document_id = (l.before->>'document_id')::uuid, anchor = l.before->>'anchor', anchor_gone_at = (l.before->>'gone')::timestamptz,
      criteria = case when jsonb_array_length(t.criteria) = 0 or (select jsonb_agg(c.v->'anchor' order by c.n) from jsonb_array_elements(t.criteria) with ordinality as c(v, n)) is distinct from l.after->'criteria' then t.criteria
        else (select jsonb_agg(c.v || jsonb_build_object('anchor', l.before->'criteria'->(c.n::int - 1)) order by c.n) from jsonb_array_elements(t.criteria) with ordinality as c(v, n)) end`,
  },
  demand_requirements: anchored(tx, m, tx.fragment`demand_requirements`),
  spec_document_links: {
    table: tx.fragment`spec_document_links`,
    where: tx.fragment`t.target_document_id = ${m.from}`,
    set: tx.fragment`target_document_id = ${m.to}`,
    kept: tx.fragment`jsonb_build_object('target', t.target_document_id)`,
    back: tx.fragment`target_document_id = (l.before->>'target')::uuid`,
    still: tx.fragment`t.target_document_id = (l.after->>'target')::uuid`,
  },
  spec_document_versions: plain(tx, m, tx.fragment`spec_document_versions`),
  spec_past_versions: plain(tx, m, tx.fragment`spec_past_versions`),
  spec_suggestions: plain(tx, m, tx.fragment`spec_suggestions`),
  open_point_links: plain(tx, m, tx.fragment`open_point_links`, {
    where: tx.fragment`and not exists (select 1 from open_point_links o where o.org_id = t.org_id and o.point_id = t.point_id and o.document_id = ${m.to})`,
  }),
  open_point_sides: plain(tx, m, tx.fragment`open_point_sides`),
  work_item_context_links: {
    ...plain(tx, m, tx.fragment`work_item_context_links`, {
      where: tx.fragment`and not exists (select 1 from work_item_context_links o where o.org_id = t.org_id and o.item_id = t.item_id and o.document_id = ${m.to}
        and o.heading is not distinct from coalesce(${m.headings ?? {}}::jsonb -> t.heading ->> 'slug', t.heading))`,
    }),
    set: tx.fragment`document_id = ${m.to}, heading = coalesce(${m.headings ?? {}}::jsonb -> t.heading ->> 'slug', t.heading), heading_text = coalesce(left(${m.headings ?? {}}::jsonb -> t.heading ->> 'text', 200), t.heading_text)`,
    kept: tx.fragment`jsonb_build_object('document_id', t.document_id, 'heading', t.heading, 'heading_text', t.heading_text)`,
    back: tx.fragment`document_id = (l.before->>'document_id')::uuid, heading = l.before->>'heading', heading_text = l.before->>'heading_text'`,
  },
  // what somebody asks the agent about the page, in their own chats, stays about the page
  spec_agent_chats: {
    table: tx.fragment`spec_agent_chats`,
    where: tx.fragment`t.project_id = ${m.projectId} and t.context->>'documentId' = ${m.from}`,
    set: tx.fragment`context = t.context || jsonb_build_object('documentId', ${m.to}::text)`,
    kept: tx.fragment`jsonb_build_object('document_id', t.context->>'documentId')`,
    back: tx.fragment`context = t.context || jsonb_build_object('documentId', l.before->>'document_id')`,
    still: tx.fragment`t.context->>'documentId' = l.after->>'document_id'`,
  },
  // a comment on another page about a contradiction with this one
  other_side_of_comments: {
    table: tx.fragment`spec_comment_threads`,
    where: tx.fragment`t.project_id = ${m.projectId} and t.other->>'documentId' = ${m.from}`,
    set: tx.fragment`other = t.other || jsonb_build_object('documentId', ${m.to}::text)`,
    kept: tx.fragment`jsonb_build_object('document_id', t.other->>'documentId')`,
    back: tx.fragment`other = t.other || jsonb_build_object('documentId', l.before->>'document_id')`,
    still: tx.fragment`t.other->>'documentId' = l.after->>'document_id'`,
  },
  design_standard_exceptions: plain(tx, m, tx.fragment`design_standard_exceptions`),
  spec_drawings: {
    ...plain(tx, m, tx.fragment`spec_drawings`),
    set: tx.fragment`document_id = ${m.to}, requirement = coalesce(${m.ids}::jsonb -> t.requirement ->> 'id', t.requirement)`,
    kept: tx.fragment`jsonb_build_object('document_id', t.document_id, 'requirement', t.requirement)`,
    back: tx.fragment`document_id = (l.before->>'document_id')::uuid, requirement = l.before->>'requirement'`,
  },
  spec_meeting_points: plain(tx, m, tx.fragment`spec_meeting_points`),
  spec_meeting_questions: plain(tx, m, tx.fragment`spec_meeting_questions`),
  question_outcomes: plain(tx, m, tx.fragment`question_outcomes`),
  question_set_questions: plain(tx, m, tx.fragment`question_set_questions`),
  expert_questions: plain(tx, m, tx.fragment`expert_questions`),
  expert_statements: plain(tx, m, tx.fragment`expert_statements`),
  value_changes: plain(tx, m, tx.fragment`value_changes`),
  value_change_places: {
    ...plain(tx, m, tx.fragment`value_change_places`),
    set: tx.fragment`document_id = ${m.to}, spec_id = null`,
    kept: tx.fragment`jsonb_build_object('document_id', t.document_id, 'spec_id', t.spec_id)`,
    back: tx.fragment`document_id = (l.before->>'document_id')::uuid, spec_id = (l.before->>'spec_id')::uuid`,
  },
  word_change_texts: plain(tx, m, tx.fragment`word_change_texts`),
  drift_difference_places: {
    ...anchored(tx, m, tx.fragment`drift_difference_places`),
    // such a place has no id of its own, and no `anchor_gone_at`: when its words went is `gone_at`
    key: tx.fragment`md5(t.difference_id::text || ':' || t.position)::uuid`,
    kept: tx.fragment`jsonb_build_object('document_id', t.document_id, 'anchor', t.anchor, 'gone', t.gone_at)`,
    back: tx.fragment`document_id = (l.before->>'document_id')::uuid, anchor = l.before->>'anchor', gone_at = (l.before->>'gone')::timestamptz`,
  },
  drift_differences: {
    table: tx.fragment`drift_differences`,
    where: tx.fragment`(t.responsible_document_id = ${m.from} or t.ended_document_id = ${m.from})`,
    set: tx.fragment`responsible_document_id = case when t.responsible_document_id = ${m.from} then ${m.to}::uuid else t.responsible_document_id end,
      ended_document_id = case when t.ended_document_id = ${m.from} then ${m.to}::uuid else t.ended_document_id end`,
    kept: tx.fragment`jsonb_build_object('responsible', t.responsible_document_id, 'ended', t.ended_document_id)`,
    back: tx.fragment`responsible_document_id = (l.before->>'responsible')::uuid, ended_document_id = (l.before->>'ended')::uuid`,
    still: tx.fragment`t.responsible_document_id is not distinct from (l.after->>'responsible')::uuid and t.ended_document_id is not distinct from (l.after->>'ended')::uuid`,
  },
  control_proofs: plain(tx, m, tx.fragment`control_proofs`),
  // the files that somebody put beside the page
  knowledge_links: {
    table: tx.fragment`knowledge_links`,
    where: tx.fragment`t.target_type = 'document' and t.target_id = ${m.from}
      and not exists (select 1 from knowledge_links o where o.org_id = t.org_id and o.file_id = t.file_id and o.target_type = 'document' and o.target_id = ${m.to})`,
    set: tx.fragment`target_id = ${m.to}`,
    kept: tx.fragment`jsonb_build_object('target_id', t.target_id)`,
    back: tx.fragment`target_id = (l.before->>'target_id')::uuid`,
    still: tx.fragment`t.target_id = (l.after->>'target_id')::uuid`,
  },
  // whoever is invited to begin on this page begins on the page of the feature
  invitations: invited(tx, m, 'document'),
  // who may not open the file does not read the page that quotes it: the mark goes with the words
  document_restricted_sources: plain(tx, m, tx.fragment`document_restricted_sources`, {
    where: tx.fragment`and not exists (select 1 from document_restricted_sources o where o.org_id = t.org_id and o.document_id = ${m.to} and o.file_id is not distinct from t.file_id and o.suggestion_id is not distinct from t.suggestion_id)`,
  }),
})

/** What names the spec itself. `m.from` is the spec. */
const specPlaces = (tx: OrgTx, m: Moving): Record<string, Place> => ({
  invitations_spec: invited(tx, m, 'spec'),
  work_items: {
    table: tx.fragment`work_items`,
    where: tx.fragment`t.spec_id = ${m.from}`,
    set: tx.fragment`spec_id = null, task_ref = null, pending_link = false, version = t.version + 1,
      requirement_ids = array(select coalesce(${m.ids}::jsonb -> r.id ->> 'id', r.id) from unnest(t.requirement_ids) with ordinality as r(id, n) order by r.n)`,
    kept: tx.fragment`jsonb_build_object('spec_id', t.spec_id, 'requirement_ids', to_jsonb(t.requirement_ids), 'task_ref', t.task_ref, 'pending_link', t.pending_link)`,
    // requirements that somebody chose since then are theirs
    back: tx.fragment`spec_id = (l.before->>'spec_id')::uuid, pending_link = (l.before->>'pending_link')::boolean, version = t.version + 1,
      task_ref = case when jsonb_typeof(l.before->'task_ref') = 'object' then l.before->'task_ref' end,
      requirement_ids = case when to_jsonb(t.requirement_ids) = l.after->'requirement_ids' then array(select jsonb_array_elements_text(l.before->'requirement_ids')) else t.requirement_ids end`,
    still: tx.fragment`t.spec_id is null`,
  },
  open_point_links_spec: {
    table: tx.fragment`open_point_links`,
    where: tx.fragment`t.spec_id = ${m.from} and not exists (select 1 from open_point_links o where o.org_id = t.org_id and o.point_id = t.point_id and o.document_id = ${m.to})`,
    set: tx.fragment`spec_id = null, document_id = ${m.to}`,
    kept: tx.fragment`jsonb_build_object('spec_id', t.spec_id, 'document_id', t.document_id)`,
    back: tx.fragment`spec_id = (l.before->>'spec_id')::uuid, document_id = null`,
    still: tx.fragment`t.document_id = (l.after->>'document_id')::uuid`,
  },
})

const ROW = (tx: OrgTx, p: Place) => p.key ?? tx.fragment`t.id`

/** Moves the rows of one place, and writes down what each of them was; how many there were. */
async function moveOne(tx: OrgTx, m: Moving, name: string, p: Place): Promise<number> {
  const rows = await tx.named('specs.one_page.join.move')`
    with old as materialized (
      select ${ROW(tx, p)} as row_id, ${p.kept} as before from ${p.table} t where t.org_id = ${tx.orgId} and ${p.where} for update
    ), done as (
      update ${p.table} t set ${p.set} from old where t.org_id = ${tx.orgId} and ${p.where} and ${ROW(tx, p)} = old.row_id returning old.row_id, old.before, ${p.kept} as after
    )
    insert into feature_join_rows (org_id, join_id, place, row_id, before, after) select ${tx.orgId}, ${m.joinId}, ${name}, row_id, before, after from done returning 1`
  return rows.length
}

export type Moved = Record<string, number>

/**
 * Before the documents are held: the spec, and what other people hold first and then ask for a document. Whoever approves the spec, answers in a
 * comment or changes a work item in the same moment is done first, or comes after it, and neither waits for the other. (While a suggestion is open
 * nothing is joined, so nobody who decides one is in the way.)
 */
export async function holdWhatMoves(tx: OrgTx, specId: string, documentIds: readonly string[]): Promise<void> {
  const of = tx.fragment`org_id = ${tx.orgId} and document_id = any(${uuidArray(documentIds)}::uuid[])`
  await getSpecRow(tx, specId, { forUpdate: true, includeDeleted: true })
  await tx.named('specs.one_page.join.hold_comments')`select 1 from spec_comment_threads where ${of} order by id for no key update`
  await tx.named('specs.one_page.join.hold_items')`
    select 1 from work_items where org_id = ${tx.orgId} and (spec_id = ${specId} or id in (select item_id from work_item_context_links where ${of})) order by id for no key update`
}

async function moveAll(tx: OrgTx, m: Moving, places: Record<string, Place>): Promise<Moved> {
  const out: Moved = {}
  for (const [name, place] of Object.entries(places)) out[name] = await moveOne(tx, m, name, place)
  return out
}

/** What names the requirements (or the design) of the spec now names the page of the feature (or its design). */
export const moveDocument = (tx: OrgTx, m: Moving): Promise<Moved> => moveAll(tx, m, documentPlaces(tx, m))
/** Of a document whose text does not go along (a list of tasks that are all work items): what people said there. */
export const moveTalk = (tx: OrgTx, m: Moving): Promise<Moved> => moveAll(tx, m, talkOf(tx, m))

/** What came to a document since it was made by a join, when that goes: nobody takes this back, so nothing is written down. */
export async function moveOn(tx: OrgTx, m: Moving, opts: { versions: boolean }): Promise<void> {
  const { spec_document_versions, ...rest } = documentPlaces(tx, m)
  await moveAll(tx, m, opts.versions ? { ...rest, spec_document_versions: spec_document_versions! } : rest)
  await searchFollows(tx, m.joinId)
  await forget(tx, m.joinId)
}

/** The work items and open points of the spec. Each work item gets the page of the feature in its Context, as one that was made from the page has it. */
export async function moveSpec(tx: OrgTx, m: Moving, by: string, at: Date): Promise<Moved> {
  const out = await moveAll(tx, m, specPlaces(tx, m))
  await tx.named('specs.one_page.join.context')`
    with made as (
      insert into work_item_context_links (id, org_id, project_id, item_id, kind, document_id, created_by, created_at)
      select gen_random_uuid(), ${tx.orgId}, ${m.projectId}, r.row_id, 'document', ${m.to}, ${by}::uuid, ${at} from feature_join_rows r
      where r.org_id = ${tx.orgId} and r.join_id = ${m.joinId} and r.place = 'work_items'
        and not exists (select 1 from work_item_context_links o where o.org_id = ${tx.orgId} and o.item_id = r.row_id and o.document_id = ${m.to})
      returning id
    )
    insert into feature_join_rows (org_id, join_id, place, row_id, before, after) select ${tx.orgId}, ${m.joinId}, 'made_context_links', id, null, '{}'::jsonb from made`
  return out
}

/**
 * The tests of the criteria are tests of the rules that these are on the page: accepted, for a person had linked them. One that was written for
 * other words than the criterion has now stays marked. `m.from` is the spec; the rules of the page are read already.
 */
export async function moveTests(tx: OrgTx, m: Moving, by: string, at: Date): Promise<number> {
  const rows = await tx.named('specs.one_page.join.tests')`
    with made as (
      insert into test_case_rules (id, org_id, project_id, case_id, rule_id, status, reason, source, created_by, decided_by, decided_at, created_at, rule_key)
      select distinct on (c.case_id, f.id) gen_random_uuid(), ${tx.orgId}, ${m.projectId}, c.case_id, f.id, 'accepted', '', 'person', ${by}::uuid, ${by}::uuid, ${at}::timestamptz, ${at}, coalesce(c.criterion_key, f.text_key)
      from test_case_criteria c join feature_rules f on f.org_id = c.org_id and f.document_id = ${m.to} and f.gone_at is null and upper(f.ref) = upper(coalesce(${m.ids}::jsonb -> c.criterion_id ->> 'id', c.criterion_id))
      where c.org_id = ${tx.orgId} and c.spec_id = ${m.from}
      on conflict do nothing returning id
    )
    insert into feature_join_rows (org_id, join_id, place, row_id, before, after) select ${tx.orgId}, ${m.joinId}, 'made_case_rules', id, null, '{}'::jsonb from made returning 1`
  return rows.length
}

/** What was moved is found where it is now. The text of the page itself is indexed when it changes. */
export async function searchFollows(tx: OrgTx, joinId: string): Promise<void> {
  await tx.named('specs.one_page.join.search_comments')`
    update spec_search_chunks c set document_id = t.document_id, spec_id = d.spec_id
    from feature_join_rows l join spec_comment_threads t on t.org_id = l.org_id and t.id = l.row_id join spec_documents d on d.org_id = t.org_id and d.id = t.document_id
    where l.org_id = ${tx.orgId} and l.join_id = ${joinId} and l.place = 'spec_comment_threads' and c.org_id = l.org_id and c.object_type = 'comment'
      and c.document_id in ((l.before->>'document_id')::uuid, (l.after->>'document_id')::uuid) and c.document_id <> t.document_id and c.anchor->>'threadId' = t.id::text`
  await tx.named('specs.one_page.join.search_items')`
    update spec_search_chunks c set spec_id = i.spec_id from feature_join_rows l join work_items i on i.org_id = l.org_id and i.id = l.row_id
    where l.org_id = ${tx.orgId} and l.join_id = ${joinId} and l.place = 'work_items' and c.org_id = l.org_id and c.object_type = 'work_item' and c.object_id = i.id and c.spec_id is distinct from i.spec_id`
}

const forget = (tx: OrgTx, joinId: string) => tx.named('specs.one_page.join.forget_rows')`delete from feature_join_rows where org_id = ${tx.orgId} and join_id = ${joinId}`

/** Everything goes back to where it was before; what somebody changed of a row since then stays. */
export async function moveBack(tx: OrgTx, joinId: string): Promise<void> {
  const none: Moving = { joinId, projectId: '', from: joinId, to: joinId, ids: {} }
  for (const [name, p] of Object.entries({ ...documentPlaces(tx, none), ...specPlaces(tx, none) })) {
    await tx.named('specs.one_page.join.move_back')`
      update ${p.table} t set ${p.back} from feature_join_rows l
      where l.org_id = ${tx.orgId} and l.join_id = ${joinId} and l.place = ${name} and l.before is not null and t.org_id = l.org_id and ${ROW(tx, p)} = l.row_id and ${p.still}`
  }
  await searchFollows(tx, joinId)
  await tx.named('specs.one_page.join.unmake_context')`
    delete from work_item_context_links t using feature_join_rows l where l.org_id = ${tx.orgId} and l.join_id = ${joinId} and l.place = 'made_context_links' and t.org_id = l.org_id and t.id = l.row_id`
  await tx.named('specs.one_page.join.unmake_tests')`
    delete from test_case_rules t using feature_join_rows l where l.org_id = ${tx.orgId} and l.join_id = ${joinId} and l.place = 'made_case_rules' and t.org_id = l.org_id and t.id = l.row_id`
  await forget(tx, joinId)
}
