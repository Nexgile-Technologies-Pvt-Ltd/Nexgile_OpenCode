/**
 * SRC-19: where the words of removed files still stand: every text that people and agents write in Specs, read once from
 * the first row to the last, and compared with the files' texts (shared-text.ts).
 *
 * `SCANS` is the list of what is read. One entry reads the rows of its first table in the order of their ids, a page a
 * transaction, each with the texts of the tables below it. `old` are texts that only an earlier version or a recorded
 * change has; they count when the text of today has nothing. The test of the tables (removal-tables.integration.ts) knows
 * for each table of the database whether it is read here, goes with the file, or cannot hold its words, and fails for one
 * it does not know. The other knowledge files are read after them (`lookAtFiles`). Files that people attached to a document,
 * a chat or a ticket are not opened: removed-files.md says so.
 *
 * Nothing here logs or stores a text: a place is an id with two numbers.
 */
import { NOT_A_TEXT } from '@nexgile/agent-spec/files'
import type { Db, OrgTx } from '@nexgile/db'
import type { KnowledgeRemovalPlaceKind } from '@nexgile/platform-client'
import { unbreakTags } from '../chunker.ts'
import { chunksToMarkdown } from '../text.ts'
import { type SharedRuns, type SharedText, textsIn } from './shared-text.ts'

interface ScanRow {
  id: string
  /** What the place is, when that is not the row itself. */
  object: string
  projectId: string | null
  documentId: string | null
  text: unknown
  old?: unknown
}

interface Scan {
  kind: KnowledgeRemovalPlaceKind
  /** The tables whose texts it reads. */
  tables: readonly string[]
  /** Rows a page. */
  rows: number
  read(tx: OrgTx, after: string, limit: number): Promise<ScanRow[]>
}

/** Leaves out the files `f` of Studio that are no text: a picture says nothing that can be compared. */
const areWords = (tx: OrgTx) => tx.fragment`not starts_with(f.content, ${NOT_A_TEXT})`

const inMap = ({ words, isOld, ...row }: ScanRow & { words: string; isOld: boolean }): ScanRow => ({ ...row, text: isOld ? null : (JSON.parse(words) as unknown), old: isOld ? (JSON.parse(words) as unknown) : null })

export const SCANS: readonly Scan[] = [
  {
    kind: 'document',
    tables: ['spec_documents', 'spec_document_versions', 'requirement_sources', 'requirement_source_files', 'requirement_source_shared', 'spec_past_versions', 'feature_rules', 'feature_retirements', 'feature_retirement_work', 'rule_checks', 'rule_check_answers', 'rule_verdicts', 'feature_recheck_items', 'fork_comparison_items', 'feature_comparison_rows', 'design_standard_exceptions', 'requirement_scope', 'requirement_case_states', 'feature_map_places', 'project_goals', 'goal_changes', 'requirement_goals', 'document_mark_removals', 'depth_check_requirements'],
    rows: 10,
    read: (tx, after, limit) => tx.named('knowledge.places.documents')<ScanRow>`
      select d.id::text as id, d.id::text as object, d.project_id as "projectId", d.id as "documentId", jsonb_build_array(d.title, d.markdown,
        (select jsonb_agg(jsonb_build_array(r.quote, r.part, f.passage, f.was, f.now_passage)) from requirement_sources r left join requirement_source_files f on f.source_id = r.id and f.org_id = r.org_id
          where r.org_id = d.org_id and r.document_id = d.id and r.removed_at is null),
        (select jsonb_agg(jsonb_build_array(u.named, u.different_reason)) from requirement_sources r join requirement_source_shared u on u.org_id = r.org_id and u.source_id = r.id where r.org_id = d.org_id and r.document_id = d.id),
        (select jsonb_agg(jsonb_build_array(p.quote, p.meaning)) from spec_past_versions p where p.org_id = d.org_id and p.document_id = d.id),
        (select jsonb_agg(jsonb_build_array(c.wording, c.right_text, c.proposal_text, c.proposal_why, (select jsonb_agg(jsonb_build_array(a.wording, a.right_text)) from rule_check_answers a where a.org_id = c.org_id and a.check_id = c.id)))
          from rule_checks c where c.org_id = d.org_id and c.document_id = d.id),
        (select jsonb_agg(jsonb_build_array(v.rule_text, v.under, v.versions, v.needs)) from rule_verdicts v where v.org_id = d.org_id and v.document_id = d.id),
        (select jsonb_agg(jsonb_build_array(i.findings, i.unsaid)) from feature_recheck_items i where i.org_id = d.org_id and i.document_id = d.id),
        (select jsonb_agg(i.findings) from fork_comparison_items i where i.org_id = d.org_id and i.document_id = d.id),
        (select jsonb_agg(jsonb_build_array(o.about, o.note)) from feature_comparison_features m join feature_comparison_rows o on o.org_id = m.org_id and o.comparison_id = m.comparison_id
          where m.org_id = d.org_id and m.document_id = d.id and (not exists (select 1 from feature_comparison_cells c where c.org_id = o.org_id and c.row_id = o.id)
            or exists (select 1 from feature_comparison_cells c join feature_rules f on f.org_id = c.org_id and f.id = c.rule_id where c.org_id = o.org_id and c.row_id = o.id and f.document_id = d.id))),
        (select jsonb_agg(jsonb_build_array(e.reason, e.note)) from design_standard_exceptions e where e.org_id = d.org_id and e.document_id = d.id),
        (select jsonb_agg(jsonb_build_array(t.reason, t.touched, t.told, t.decision_note, t.back_reason, (select jsonb_agg(w.note) from feature_retirement_work w where w.org_id = t.org_id and w.retirement_id = t.id)))
          from feature_retirements t where t.org_id = d.org_id and t.document_id = d.id and t.state not in ('refused', 'withdrawn', 'brought_back')),
        (select jsonb_agg(jsonb_build_array(x.anchor_text, x.said_by)) from requirement_scope x where x.org_id = d.org_id and x.document_id = d.id),
        (select jsonb_agg(jsonb_build_array(q.anchor_text, q.reason, q.criteria)) from requirement_case_states q where q.org_id = d.org_id and q.document_id = d.id),
        (select jsonb_build_array(h.lives, h.not_here) from feature_map_places h where h.org_id = d.org_id and h.document_id = d.id),
        (select jsonb_agg(jsonb_build_array(l.anchor_text, l.reason, l.goal_words)) from requirement_goals l where l.org_id = d.org_id and l.document_id = d.id),
        (select jsonb_agg(m.reason) from document_mark_removals m where m.org_id = d.org_id and m.document_id = d.id)) as text,
        jsonb_build_array((select jsonb_agg(jsonb_build_array(r.quote, r.part)) from requirement_sources r where r.org_id = d.org_id and r.document_id = d.id and r.removed_at is not null),
          (select jsonb_agg(jsonb_build_array(f.text, f.confirmed_text, f.read_text, f.retired_reason)) from feature_rules f where f.org_id = d.org_id and f.document_id = d.id),
          (select jsonb_agg(jsonb_build_array(t.reason, t.touched, t.told, t.decision_note, t.back_reason)) from feature_retirements t where t.org_id = d.org_id and t.document_id = d.id and t.state in ('refused', 'withdrawn', 'brought_back')),
          (select jsonb_agg(jsonb_build_array(g.words, (select jsonb_agg(jsonb_build_array(c.was, c.now, c.reason)) from goal_changes c where c.org_id = g.org_id and c.goal_id = g.id)))
            from project_goals g where g.org_id = d.org_id and g.document_id = d.id),
          (select jsonb_agg(jsonb_build_array(k.sources, k.notes)) from depth_checks k where k.org_id = d.org_id and k.document_id = d.id),
          (select jsonb_agg(jsonb_build_array(k.title, k.course)) from depth_check_requirements k where k.org_id = d.org_id and k.document_id = d.id),
          (select jsonb_agg(p.title) from page_take_pages p where p.org_id = d.org_id and p.document_id = d.id)) as old
      from spec_documents d where d.org_id = ${tx.orgId} and d.id > ${after}::uuid order by d.id limit ${limit}`,
  },
  {
    kind: 'suggestion',
    tables: ['spec_suggestions'],
    rows: 200,
    read: (tx, after, limit) => tx.named('knowledge.places.suggestions')<ScanRow>`
      select s.id::text as id, s.id::text as object, s.project_id as "projectId", s.document_id as "documentId", jsonb_build_array(s.before_text, s.after_text, s.accepted_text, s.note, s.decision_note, s.anchor, s.undo, s.source_ref->'answerTo', s.source_ref->'answer', s.source_ref->'because') as text
      from spec_suggestions s where s.org_id = ${tx.orgId} and s.id > ${after}::uuid order by s.id limit ${limit}`,
  },
  {
    kind: 'comment',
    // RVW-5: and the question that an agent wrote about a finding. RVW-6: and the words that an answer of the agent rests on
    tables: ['spec_comment_threads', 'spec_comments', 'spec_review_questions'],
    rows: 200,
    read: (tx, after, limit) => tx.named('knowledge.places.comments')<ScanRow>`
      select t.id::text as id, t.id::text as object, t.project_id as "projectId", t.document_id as "documentId",
        jsonb_build_array(t.anchor, t.offer, t.other, t.flag, (select jsonb_agg(jsonb_build_array(c.body, c.read_places)) from spec_comments c where c.org_id = t.org_id and c.thread_id = t.id),
          (select jsonb_build_array(q.question, q.why, q.answers, q.anchor, q.other_anchor) from spec_review_questions q where q.org_id = t.org_id and q.thread_id = t.id)) as text
      from spec_comment_threads t where t.org_id = ${tx.orgId} and t.id > ${after}::uuid order by t.id limit ${limit}`,
  },
  {
    // KNW-5: the pages of its versions are read after it, one at a time
    kind: 'drawing',
    tables: ['spec_drawings', 'spec_drawing_versions', 'spec_drawing_comments'],
    rows: 50,
    read: (tx, after, limit) => tx.named('knowledge.places.drawings')<ScanRow>`
      select w.id::text as id, w.id::text as object, w.project_id as "projectId", w.document_id as "documentId", jsonb_build_array(w.title,
        (select jsonb_agg(jsonb_build_array(c.body, c.place)) from spec_drawing_comments c where c.org_id = w.org_id and c.drawing_id = w.id),
        (select jsonb_agg(v.note) from spec_drawing_versions v where v.org_id = w.org_id and v.drawing_id = w.id)) as text
      from spec_drawings w where w.org_id = ${tx.orgId} and w.id > ${after}::uuid order by w.id limit ${limit}`,
  },
  {
    kind: 'spec',
    tables: ['specs', 'spec_phase_approvals', 'spec_phase_reopens', 'spec_rule_changes', 'spec_impact_marks', 'spec_impact_reports'],
    // its impact reports repeat the wording of up to some hundred rules
    rows: 20,
    read: (tx, after, limit) => tx.named('knowledge.places.specs')<ScanRow>`
      select s.id::text as id, s.id::text as object, s.project_id as "projectId", null::uuid as "documentId", jsonb_build_array(s.title,
        (select jsonb_agg(jsonb_build_array(a.note, a.withdraw_reason)) from spec_phase_approvals a where a.org_id = s.org_id and a.spec_id = s.id),
        (select jsonb_agg(r.reason) from spec_phase_reopens r where r.org_id = s.org_id and r.spec_id = s.id),
        (select jsonb_agg(jsonb_build_array(c.criterion_text, c.reason)) from spec_rule_changes c where c.org_id = s.org_id and c.spec_id = s.id),
        (select jsonb_agg(m.reason) from spec_impact_marks m where m.org_id = s.org_id and m.spec_id = s.id and m.reason is not null)) as text,
        (select jsonb_agg(jsonb_build_array(i.names, i.starts, i.groups)) from spec_impact_reports i where i.org_id = s.org_id and i.spec_id = s.id) as old
      from specs s where s.org_id = ${tx.orgId} and s.id > ${after}::uuid order by s.id limit ${limit}`,
  },
  {
    kind: 'chat',
    tables: ['spec_agent_chats', 'spec_agent_chat_messages', 'spec_agent_chat_helpers', 'spec_agent_chat_attachments', 'automation_pending_calls', 'depth_checks', 'page_take_pages', 'several_answers'],
    rows: 10,
    read: (tx, after, limit) => tx.named('knowledge.places.chats')<ScanRow>`
      select c.id::text as id, c.id::text as object, c.project_id as "projectId", null::uuid as "documentId", jsonb_build_array(c.title,
        (select jsonb_agg(to_jsonb(m) - '{id,org_id,chat_id,role,status,model,created_at,finished_at,queued_at}'::text[]) from spec_agent_chat_messages m where m.org_id = c.org_id and m.chat_id = c.id),
        (select jsonb_agg(jsonb_build_array(h.title, h.result)) from spec_agent_chat_helpers h join spec_agent_chat_messages m on m.org_id = h.org_id and m.id = h.message_id where m.org_id = c.org_id and m.chat_id = c.id),
        (select jsonb_agg(a.text) from spec_agent_chat_attachments a where a.org_id = c.org_id and a.chat_id = c.id),
        (select jsonb_agg(jsonb_build_array(v.rule_text, v.under, v.versions, v.needs)) from spec_agent_chat_messages m join recovery_documents r on r.org_id = m.org_id and r.message_id = m.id
          join rule_verdicts v on v.org_id = r.org_id and v.recovery_document_id = r.id where m.org_id = c.org_id and m.chat_id = c.id),
        (select jsonb_agg(jsonb_build_array(p.arguments, p.reason, p.result, p.note)) from automation_pending_calls p where p.org_id = c.org_id and p.chat_id = c.id),
        (select jsonb_agg(jsonb_build_array(k.pages, k.sources, k.notes, (select jsonb_agg(jsonb_build_array(r.title, r.course)) from depth_check_requirements r where r.org_id = k.org_id and r.check_id = k.id)))
          from spec_agent_chat_messages m join depth_checks k on k.org_id = m.org_id and k.message_id = m.id where m.org_id = c.org_id and m.chat_id = c.id),
        (select jsonb_agg(jsonb_build_array(p.title, p.flag)) from spec_agent_chat_messages m join page_take_pages p on p.org_id = m.org_id and p.message_id = m.id where m.org_id = c.org_id and m.chat_id = c.id),
        (select jsonb_agg(jsonb_build_array(s.sources, s.course)) from spec_agent_chat_messages m join several_answers s on s.org_id = m.org_id and s.message_id = m.id where m.org_id = c.org_id and m.chat_id = c.id)) as text
      from spec_agent_chats c where c.org_id = ${tx.orgId} and c.id > ${after}::uuid order by c.id limit ${limit}`,
  },
  {
    // STU-3: the chats with Studio's assistant, the documents in them with what was found there, and what it proposes
    kind: 'chat',
    tables: ['studio_chats', 'studio_chat_messages', 'studio_drafts', 'studio_chat_documents', 'studio_chat_readings'],
    rows: 5,
    read: (tx, after, limit) => tx.named('knowledge.places.studio_chats')<ScanRow>`
      select c.id::text as id, c.id::text as object, null::uuid as "projectId", null::uuid as "documentId", jsonb_build_array(c.title, c.found::text,
        (select jsonb_agg(jsonb_build_array(d.name, d.content)) from studio_chat_documents d where d.org_id = c.org_id and d.chat_id = c.id),
        (select jsonb_agg(r.answer) from studio_chat_readings r where r.org_id = c.org_id and r.chat_id = c.id),
        (select jsonb_agg(jsonb_build_array(m.text, m.questions, m.answers, m.proposals)) from studio_chat_messages m where m.org_id = c.org_id and m.chat_id = c.id),
        (select jsonb_build_array(d.summary, d.files, d.tests_because) from studio_drafts d where d.org_id = c.org_id and d.chat_id = c.id)) as text
      from studio_chats c where c.org_id = ${tx.orgId} and c.id > ${after}::uuid order by c.id limit ${limit}`,
  },
  {
    kind: 'agent_job',
    tables: ['agent_jobs'],
    rows: 100,
    read: (tx, after, limit) => tx.named('knowledge.places.agent_jobs')<ScanRow>`
      select j.id::text as id, j.id::text as object, j.project_id as "projectId", j.document_id as "documentId", jsonb_build_array(j.instruction, j.selection, j.result, j.sources, j.knowledge_used, j.error_detail) as text
      from agent_jobs j where j.org_id = ${tx.orgId} and j.id > ${after}::uuid order by j.id limit ${limit}`,
  },
  {
    kind: 'work_item',
    tables: ['work_items', 'work_item_comments', 'spec_work_item_shared_chats', 'work_item_events', 'work_item_runs', 'work_item_run_steps', 'work_item_run_tries', 'work_item_run_films', 'work_item_run_changes', 'work_item_status_proposals', 'work_item_context_links', 'work_item_requirement_words'],
    rows: 50,
    read: (tx, after, limit) => tx.named('knowledge.places.work_items')<ScanRow>`
      select w.id::text as id, w.id::text as object, w.project_id as "projectId", null::uuid as "documentId", jsonb_build_array(w.title, w.purpose, w.acceptance, w.out_of_scope, w.blocked_reason,
        (select jsonb_agg(c.body) from work_item_comments c where c.org_id = w.org_id and c.item_id = w.id),
        (select jsonb_agg(l.heading_text) from work_item_context_links l where l.org_id = w.org_id and l.item_id = w.id),
        (select jsonb_agg(jsonb_build_array(s.title, s.messages)) from spec_work_item_shared_chats s where s.org_id = w.org_id and s.item_id = w.id)) as text,
        jsonb_build_array((select jsonb_agg(jsonb_build_array(e.old, e.new, e.old_words)) from work_item_events e where e.org_id = w.org_id and e.item_id = w.id),
          (select jsonb_agg(p.evidence) from work_item_status_proposals p where p.org_id = w.org_id and p.work_item_id = w.id),
          (select jsonb_agg(q.words) from work_item_requirement_words q where q.org_id = w.org_id and q.work_item_id = w.id),
          (select jsonb_agg(jsonb_build_array(r.task_title, r.task_prompt, r.story_title,
            (select jsonb_agg(jsonb_build_array(t.summary, t.left_over)) from work_item_run_steps t where t.org_id = r.org_id and t.run_id = r.id),
            (select jsonb_agg(jsonb_build_array(y.why, y.lines, y.extras)) from work_item_run_tries y where y.org_id = r.org_id and y.run_id = r.id),
            (select jsonb_agg(f.steps) from work_item_run_films f where f.org_id = r.org_id and f.run_id = r.id),
            (select jsonb_agg(h.text) from work_item_run_changes h where h.org_id = r.org_id and h.run_id = r.id))) from work_item_runs r where r.org_id = w.org_id and r.work_item_id = w.id)) as old
      from work_items w where w.org_id = ${tx.orgId} and w.id > ${after}::uuid order by w.id limit ${limit}`,
  },
  {
    kind: 'test_case',
    tables: ['test_cases', 'test_comments', 'test_case_rules', 'test_case_events'],
    rows: 100,
    read: (tx, after, limit) => tx.named('knowledge.places.test_cases')<ScanRow>`
      select c.id::text as id, c.id::text as object, c.project_id as "projectId", null::uuid as "documentId", jsonb_build_array(c.title, c.description, c.preconditions, c.steps,
        (select jsonb_agg(m.body) from test_comments m where m.org_id = c.org_id and m.target_type = 'test_case' and m.target_id = c.id),
        (select jsonb_agg(l.reason) from test_case_rules l where l.org_id = c.org_id and l.case_id = c.id)) as text,
        (select jsonb_agg(jsonb_build_array(e.old, e.new)) from test_case_events e where e.org_id = c.org_id and e.case_id = c.id) as old
      from test_cases c where c.org_id = ${tx.orgId} and c.id > ${after}::uuid order by c.id limit ${limit}`,
  },
  {
    kind: 'test_run',
    tables: ['test_executions', 'test_execution_events'],
    rows: 100,
    read: (tx, after, limit) => tx.named('knowledge.places.test_runs')<ScanRow>`
      select x.id::text as id, x.run_id::text as object, x.project_id as "projectId", null::uuid as "documentId", jsonb_build_array(x.case_title, x.case_preconditions, x.case_steps, x.comment) as text,
        (select jsonb_agg(jsonb_build_array(e.old, e.new)) from test_execution_events e where e.org_id = x.org_id and e.execution_id = x.id) as old
      from test_executions x where x.org_id = ${tx.orgId} and x.id > ${after}::uuid order by x.id limit ${limit}`,
  },
  {
    kind: 'test_run',
    tables: ['test_runs', 'test_agent_runs'],
    rows: 200,
    read: (tx, after, limit) => tx.named('knowledge.places.test_run_notes')<ScanRow>`
      select r.id::text as id, r.id::text as object, r.project_id as "projectId", null::uuid as "documentId", jsonb_build_array(r.name, r.system_name,
        (select jsonb_agg(a.notes) from test_agent_runs a where a.org_id = r.org_id and a.run_id = r.id)) as text
      from test_runs r where r.org_id = ${tx.orgId} and r.id > ${after}::uuid order by r.id limit ${limit}`,
  },
  {
    kind: 'test_bug',
    tables: ['test_bugs', 'test_comments', 'test_bug_events'],
    rows: 100,
    read: (tx, after, limit) => tx.named('knowledge.places.test_bugs')<ScanRow>`
      select b.id::text as id, b.id::text as object, b.project_id as "projectId", null::uuid as "documentId", jsonb_build_array(b.title, b.description, b.declined_reason,
        (select jsonb_agg(m.body) from test_comments m where m.org_id = b.org_id and m.target_type = 'test_bug' and m.target_id = b.id)) as text,
        (select jsonb_agg(jsonb_build_array(e.old, e.new)) from test_bug_events e where e.org_id = b.org_id and e.bug_id = b.id) as old
      from test_bugs b where b.org_id = ${tx.orgId} and b.id > ${after}::uuid order by b.id limit ${limit}`,
  },
  {
    // SGN-6: the text that other projects can take, and the versions they took
    kind: 'shared_requirement',
    tables: ['shared_requirements', 'shared_requirement_versions'],
    rows: 5,
    read: (tx, after, limit) => tx.named('knowledge.places.shared_requirements')<ScanRow>`
      select q.id::text as id, q.id::text as object, q.project_id as "projectId", null::uuid as "documentId",
        jsonb_build_array(q.title, q.anchor_text, q.withdrawn_note, jsonb_agg(jsonb_build_array(v.title, v.markdown, v.note)) filter (where v.version is not distinct from q.version)) as text,
        jsonb_agg(jsonb_build_array(v.title, v.markdown, v.note)) filter (where v.version is distinct from q.version) as old
      from shared_requirements q left join shared_requirement_versions v on v.org_id = q.org_id and v.shared_id = q.id
      where q.org_id = ${tx.orgId} and q.id > ${after}::uuid group by q.id, q.project_id, q.title, q.anchor_text, q.withdrawn_note order by q.id limit ${limit}`,
  },
  {
    kind: 'demand_list',
    tables: ['demands', 'demand_answers', 'demand_requirements', 'control_proofs'],
    rows: 500,
    read: (tx, after, limit) => tx.named('knowledge.places.demands')<ScanRow>`
      select d.id::text as id, d.list_id::text as object, l.project_id as "projectId", null::uuid as "documentId", jsonb_build_array(d.title, d.body, d.deliverable, d.acceptance,
        (select jsonb_agg(p.title) from control_proofs p where p.org_id = d.org_id and p.demand_id = d.id),
        (select jsonb_agg(jsonb_build_array(a.answer, a.reason, a.note, a.note_detail, a.accepted_proof)) from demand_answers a where a.org_id = d.org_id and a.demand_id = d.id),
        (select jsonb_agg(jsonb_build_array(r.anchor_text, r.reason, r.quote)) from demand_requirements r where r.org_id = d.org_id and r.demand_id = d.id)) as text, to_jsonb(d.previous_body) as old
      from demands d join demand_lists l on l.id = d.list_id and l.org_id = d.org_id
      where d.org_id = ${tx.orgId} and d.id > ${after}::uuid order by d.id limit ${limit}`,
  },
  {
    kind: 'open_point',
    tables: ['open_points', 'open_point_sides', 'open_point_events'],
    rows: 200,
    read: (tx, after, limit) => tx.named('knowledge.places.open_points')<ScanRow>`
      select p.id::text as id, p.id::text as object, p.project_id as "projectId", null::uuid as "documentId", jsonb_build_array(p.title, p.note, p.decision, p.reason, p.assumed, p.how_to_check, p.if_wrong, p.rule_text, p.relied_on_by,
        (select jsonb_agg(s.quote) from open_point_sides s where s.org_id = p.org_id and s.point_id = p.id)) as text,
        (select jsonb_agg(jsonb_build_array(e.body, e.reason)) from open_point_events e where e.org_id = p.org_id and e.point_id = p.id) as old
      from open_points p where p.org_id = ${tx.orgId} and p.id > ${after}::uuid order by p.id limit ${limit}`,
  },
  {
    kind: 'difference',
    tables: ['drift_differences', 'drift_difference_places'],
    rows: 200,
    read: (tx, after, limit) => tx.named('knowledge.places.differences')<ScanRow>`
      select f.id::text as id, f.id::text as object, f.project_id as "projectId", null::uuid as "documentId", jsonb_build_array(f.question, f.opinion_reason, f.asked_words, f.decide_reason, f.responsible_words,
        (select jsonb_agg(jsonb_build_array(p.anchor_text, p.says, p.value)) from drift_difference_places p where p.org_id = f.org_id and p.difference_id = f.id)) as text
      from drift_differences f where f.org_id = ${tx.orgId} and f.id > ${after}::uuid order by f.id limit ${limit}`,
  },
  {
    // OLD-4: why a person said that the code, or the old document, is right
    kind: 'old_spec_decision',
    tables: ['old_spec_decisions'],
    rows: 500,
    read: (tx, after, limit) => tx.named('knowledge.places.old_spec_decisions')<ScanRow>`
      select x.id::text as id, x.id::text as object, x.project_id as "projectId", null::uuid as "documentId", jsonb_build_array(x.reason, x.now_text) as text
      from old_spec_decisions x where x.org_id = ${tx.orgId} and x.id > ${after}::uuid order by x.id limit ${limit}`,
  },
  {
    // OLD-5: the rules of an old system as they were drawn, and what experts said is right, on the page or in a table (EAS-6); one place for a sample
    kind: 'rule_sample',
    tables: ['rule_samples', 'rule_sample_layers', 'rule_sample_rules', 'rule_sample_grades', 'rule_sample_files', 'rule_sample_file_rows'],
    rows: 5,
    read: (tx, after, limit) => tx.named('knowledge.places.rule_samples')<ScanRow>`
      select s.id::text as id, s.id::text as object, s.project_id as "projectId", null::uuid as "documentId", jsonb_build_array(
        (select jsonb_agg(l.title) from rule_sample_layers l where l.org_id = s.org_id and l.sample_id = s.id),
        (select jsonb_agg(jsonb_build_array(r.title, r.heading, r.rule_text)) from rule_sample_rules r where r.org_id = s.org_id and r.sample_id = s.id),
        (select jsonb_agg(jsonb_build_array(g.right_text, g.remark)) from rule_sample_grades g where g.org_id = s.org_id and g.sample_id = s.id),
        (select jsonb_agg(jsonb_build_array(w.words, w.right_text, w.remark)) from rule_sample_files f join rule_sample_file_rows w on w.org_id = f.org_id and w.file_id = f.id
          where f.org_id = s.org_id and f.sample_id = s.id)) as text
      from rule_samples s where s.org_id = ${tx.orgId} and s.id > ${after}::uuid order by s.id limit ${limit}`,
  },
  {
    // OLD-6: the words of the rules before and after a change of words, and what is needed to go back; one place for a change
    kind: 'word_change',
    tables: ['word_changes', 'word_change_texts'],
    rows: 5,
    read: (tx, after, limit) => tx.named('knowledge.places.word_changes')<ScanRow>`
      select c.id::text as id, c.id::text as object, c.project_id as "projectId", null::uuid as "documentId", jsonb_build_array(c.words, c.writing, c.terms_before,
        (select jsonb_agg(jsonb_build_array(t.title, t.heading, t.before_text, t.after_text, t.why, t.parts)) from word_change_texts t where t.org_id = c.org_id and t.change_id = c.id)) as text
      from word_changes c where c.org_id = ${tx.orgId} and c.id > ${after}::uuid order by c.id limit ${limit}`,
  },
  {
    // SOU-3: the sentences that still have a value that changed, and the text of a page before a change that nobody looked at yet; one place for a change
    kind: 'value_change',
    tables: ['value_changes', 'value_change_places', 'value_change_looks'],
    rows: 5,
    read: (tx, after, limit) => tx.named('knowledge.places.value_changes')<ScanRow>`
      select c.id::text as id, c.id::text as object, c.project_id as "projectId", c.document_id as "documentId", jsonb_build_array(c.was, c.now, c.facts, c.origins,
        (select jsonb_agg(jsonb_build_array(p.name, p.heading, p.path, p.sentence, p.written, p.now_text, p.why, p.parts)) from value_change_places p where p.org_id = c.org_id and p.change_id = c.id),
        (select l.markdown from value_change_looks l where l.org_id = c.org_id and l.document_id = c.document_id)) as text
      from value_changes c where c.org_id = ${tx.orgId} and c.id > ${after}::uuid order by c.id limit ${limit}`,
  },
  {
    // NXT-1: what somebody asked, and the words that wait for other systems, or went there; one place for a list
    kind: 'outside_action_list',
    tables: ['outside_action_lists', 'outside_actions'],
    rows: 5,
    read: (tx, after, limit) => tx.named('knowledge.places.outside_actions')<ScanRow>`
      select l.id::text as id, l.id::text as object, l.project_id as "projectId", null::uuid as "documentId", jsonb_build_array(l.title, l.ask, l.rest,
        (select jsonb_agg(jsonb_build_array(a.target, a.content, a.base, a.short, a.why, a.quote, a.source, a.if_nothing, a.words, a.before, a.result)) from outside_actions a where a.org_id = l.org_id and a.list_id = l.id)) as text
      from outside_action_lists l where l.org_id = ${tx.orgId} and l.id > ${after}::uuid order by l.id limit ${limit}`,
  },
  {
    kind: 'question_set',
    tables: ['question_sets', 'question_set_questions', 'question_asks'],
    rows: 100,
    read: (tx, after, limit) => tx.named('knowledge.places.question_sets')<ScanRow>`
      select s.id::text as id, s.id::text as object, s.project_id as "projectId", null::uuid as "documentId", jsonb_build_array(s.title, s.intro, s.for_role,
        (select jsonb_agg(jsonb_build_array(q.body, q.help, q.options, q.becomes)) from question_set_questions q where q.org_id = s.org_id and q.set_id = s.id),
        (select jsonb_agg(jsonb_build_array(a.other, a.words, a.note, a.passed_to)) from question_asks a where a.org_id = s.org_id and a.set_id = s.id)) as text
      from question_sets s where s.org_id = ${tx.orgId} and s.id > ${after}::uuid order by s.id limit ${limit}`,
  },
  {
    kind: 'question_set',
    tables: ['question_outcomes'],
    rows: 200,
    read: (tx, after, limit) => tx.named('knowledge.places.question_outcomes')<ScanRow>`
      select o.id::text as id, o.id::text as object, o.project_id as "projectId", null::uuid as "documentId", jsonb_build_array(o.note) as text
      from question_outcomes o where o.org_id = ${tx.orgId} and o.id > ${after}::uuid order by o.id limit ${limit}`,
  },
  {
    kind: 'feedback_item',
    tables: ['feedback_items', 'feedback_quotes', 'feedback_alarms', 'feedback_replies'],
    rows: 200,
    read: (tx, after, limit) => tx.named('knowledge.places.feedback')<ScanRow>`
      select f.id::text as id, f.id::text as object, f.project_id as "projectId", null::uuid as "documentId", jsonb_build_array(f.title, f.body, f.metadata, f.errors,
        (select jsonb_agg(q.text) from feedback_quotes q where q.org_id = f.org_id and q.item_id = f.id),
        (select jsonb_agg(r.text) from feedback_replies r where r.org_id = f.org_id and r.item_id = f.id),
        (select jsonb_build_array(a.latest_text, a.others, a.merges) from feedback_alarms a where a.org_id = f.org_id and a.item_id = f.id)) as text
      from feedback_items f where f.org_id = ${tx.orgId} and f.id > ${after}::uuid order by f.id limit ${limit}`,
  },
  {
    kind: 'feedback_theme',
    tables: ['feedback_themes', 'feedback_theme_cases', 'feedback_theme_decisions', 'feedback_theme_verdicts', 'feedback_theme_answers', 'feedback_theme_lives'],
    rows: 200,
    read: (tx, after, limit) => tx.named('knowledge.places.themes')<ScanRow>`
      select h.id::text as id, h.id::text as object, h.project_id as "projectId", null::uuid as "documentId", jsonb_build_array(h.title, h.description, h.brief,
        (select jsonb_agg(jsonb_build_array(c.problem, c.audience, c.value, c.measure, c.risks, c.do_nothing, c.result_note)) from feedback_theme_cases c where c.org_id = h.org_id and c.theme_id = h.id),
        (select jsonb_agg(d.reason) from feedback_theme_decisions d where d.org_id = h.org_id and d.theme_id = h.id),
        (select jsonb_agg(a.reason) from feedback_theme_answers a where a.org_id = h.org_id and a.theme_id = h.id),
        (select jsonb_agg(jsonb_build_array(v.sentence, v.question)) from feedback_theme_verdicts v where v.org_id = h.org_id and v.theme_id = h.id),
        (select jsonb_agg(jsonb_build_array(l.subject, l.words)) from feedback_theme_lives l where l.org_id = h.org_id and l.theme_id = h.id)) as text
      from feedback_themes h where h.org_id = ${tx.orgId} and h.id > ${after}::uuid order by h.id limit ${limit}`,
  },
  {
    kind: 'ticket',
    tables: ['tracker_items', 'tracker_comments'],
    rows: 20,
    read: (tx, after, limit) => tx.named('knowledge.places.tickets')<ScanRow>`
      select i.id::text as id, i.id::text as object, t.project_id as "projectId", null::uuid as "documentId", jsonb_build_array(i.title, i.body, i.fields, i.facts, i.files,
        (select jsonb_agg(c.body) from tracker_comments c where c.org_id = i.org_id and c.item_id = i.id)) as text, i.history as old
      from tracker_items i join tracker_projects t on t.id = i.tracker_id and t.org_id = i.org_id
      where i.org_id = ${tx.orgId} and i.id > ${after}::uuid order by i.id limit ${limit}`,
  },
  {
    kind: 'term',
    tables: ['spec_terms'],
    rows: 500,
    read: (tx, after, limit) => tx.named('knowledge.places.terms')<ScanRow>`
      select t.id::text as id, t.id::text as object, t.project_id as "projectId", null::uuid as "documentId", jsonb_build_array(t.term, t.meaning, t.exceptions) as text
      from spec_terms t where t.org_id = ${tx.orgId} and t.id > ${after}::uuid order by t.id limit ${limit}`,
  },
  {
    kind: 'template',
    tables: ['spec_templates'],
    rows: 50,
    read: (tx, after, limit) => tx.named('knowledge.places.templates')<ScanRow>`
      select t.id::text as id, t.id::text as object, t.project_id as "projectId", null::uuid as "documentId", to_jsonb(t.markdown) as text
      from spec_templates t where t.org_id = ${tx.orgId} and t.id > ${after}::uuid order by t.id limit ${limit}`,
  },
  {
    // the list of cases stands on the page of the templates
    kind: 'template',
    tables: ['requirement_case_lists'],
    rows: 200,
    read: (tx, after, limit) => tx.named('knowledge.places.requirement_cases')<ScanRow>`
      select t.id::text as id, t.id::text as object, t.project_id as "projectId", null::uuid as "documentId", t.entries as text, t.deleted as old
      from requirement_case_lists t where t.org_id = ${tx.orgId} and t.id > ${after}::uuid order by t.id limit ${limit}`,
  },
  {
    kind: 'parity_plan',
    tables: ['parity_items', 'parity_targets', 'parity_proposals', 'parity_events'],
    rows: 200,
    read: (tx, after, limit) => tx.named('knowledge.places.parity')<ScanRow>`
      select i.id::text as id, i.plan_id::text as object, i.project_id as "projectId", null::uuid as "documentId", jsonb_build_array(i.old_name, i.old_text, i.reason, i.judged,
        (select jsonb_agg(jsonb_build_array(t.name, t.text)) from parity_targets t where t.org_id = i.org_id and t.item_id = i.id),
        (select jsonb_agg(p.note) from parity_proposals p where p.org_id = i.org_id and p.item_id = i.id)) as text,
        (select jsonb_agg(e.data) from parity_events e where e.org_id = i.org_id and e.item_id = i.id) as old
      from parity_items i where i.org_id = ${tx.orgId} and i.id > ${after}::uuid order by i.id limit ${limit}`,
  },
  {
    kind: 'parity_plan',
    tables: ['parity_plans', 'parity_steps', 'parity_run_rules', 'parity_run_groups'],
    rows: 200,
    read: (tx, after, limit) => tx.named('knowledge.places.parity_plans')<ScanRow>`
      select p.id::text as id, p.id::text as object, p.project_id as "projectId", null::uuid as "documentId", jsonb_build_array(p.name,
        (select jsonb_agg(jsonb_build_array(s.name, s.entry, s.exit, s.way_back)) from parity_steps s where s.org_id = p.org_id and s.plan_id = p.id),
        (select jsonb_agg(r.reason) from parity_run_rules r where r.org_id = p.org_id and r.plan_id = p.id),
        (select jsonb_agg(jsonb_build_array(g.note, g.suggestion)) from parity_run_groups g where g.org_id = p.org_id and g.plan_id = p.id)) as text
      from parity_plans p where p.org_id = ${tx.orgId} and p.id > ${after}::uuid order by p.id limit ${limit}`,
  },
  {
    kind: 'parity_plan',
    tables: ['parity_closings', 'parity_closing_points', 'parity_closing_dates', 'parity_closing_checks'],
    rows: 50,
    read: (tx, after, limit) => tx.named('knowledge.places.closings')<ScanRow>`
      select c.id::text as id, c.plan_id::text as object, c.project_id as "projectId", null::uuid as "documentId", jsonb_build_array(c.open_reason, c.proposal,
        (select jsonb_agg(jsonb_build_array(p.name, p.note, p.unknown, p.details, p.sources, p.proof)) from parity_closing_points p where p.org_id = c.org_id and p.closing_id = c.id),
        (select jsonb_agg(d.name) from parity_closing_dates d where d.org_id = c.org_id and d.closing_id = c.id)) as text,
        (select jsonb_agg(k.note) from parity_closing_checks k join parity_closing_dates d on d.org_id = k.org_id and d.id = k.date_id where d.org_id = c.org_id and d.closing_id = c.id) as old
      from parity_closings c where c.org_id = ${tx.orgId} and c.id > ${after}::uuid order by c.id limit ${limit}`,
  },
  {
    kind: 'cutover_plan',
    tables: ['cutover_plans', 'cutover_steps', 'cutover_runs', 'cutover_entries'],
    rows: 50,
    read: (tx, after, limit) => tx.named('knowledge.places.cutover')<ScanRow>`
      select p.id::text as id, p.id::text as object, p.project_id as "projectId", null::uuid as "documentId", jsonb_build_array(p.name, p.contacts, p.proposal,
        (select jsonb_agg(jsonb_build_array(s.name, s.check_text, s.undo_text, s.conditions)) from cutover_steps s where s.org_id = p.org_id and s.plan_id = p.id)) as text,
        (select jsonb_agg(jsonb_build_array(r.plan, (select jsonb_agg(e.body) from cutover_entries e where e.org_id = r.org_id and e.run_id = r.id))) from cutover_runs r where r.org_id = p.org_id and r.plan_id = p.id) as old
      from cutover_plans p where p.org_id = ${tx.orgId} and p.id > ${after}::uuid order by p.id limit ${limit}`,
  },
  {
    kind: 'product_merge',
    tables: ['product_merges', 'product_merge_rows', 'product_merge_features'],
    rows: 20,
    read: (tx, after, limit) => tx.named('knowledge.places.product_merges')<ScanRow>`
      select m.id::text as id, m.id::text as object, m.project_id as "projectId", null::uuid as "documentId", jsonb_build_array(m.name,
        (select jsonb_agg(jsonb_build_array(r.name, r.reason, r.difference, r.proposal)) from product_merge_rows r where r.org_id = m.org_id and r.merge_id = m.id),
        (select jsonb_agg(f.cost) from product_merge_features f where f.org_id = m.org_id and f.merge_id = m.id and f.cost is not null)) as text
      from product_merges m where m.org_id = ${tx.orgId} and m.id > ${after}::uuid order by m.id limit ${limit}`,
  },
  {
    kind: 'lost_program',
    tables: ['lost_programs', 'lost_program_screens', 'lost_program_tries', 'lost_program_notes'],
    rows: 20,
    read: (tx, after, limit) => tx.named('knowledge.places.lost_programs')<ScanRow>`
      select g.id::text as id, g.id::text as object, g.project_id as "projectId", null::uuid as "documentId", jsonb_build_array(g.name, g.about,
        (select jsonb_agg(jsonb_build_array(s.name, s.place, s.entry, s.accepted, s.missing, s.turned_down)) from lost_program_screens s where s.org_id = g.org_id and s.program_id = g.id),
        (select jsonb_agg(jsonb_build_array(t.value, t.answer)) from lost_program_tries t join lost_program_screens s on s.org_id = t.org_id and s.id = t.screen_id where s.org_id = g.org_id and s.program_id = g.id),
        (select jsonb_agg(jsonb_build_array(n.text, n.answer)) from lost_program_notes n where n.org_id = g.org_id and n.program_id = g.id)) as text
      from lost_programs g where g.org_id = ${tx.orgId} and g.id > ${after}::uuid order by g.id limit ${limit}`,
  },
  {
    kind: 'platform_upgrade',
    tables: ['vendor_upgrades', 'vendor_upgrade_findings'],
    rows: 20,
    read: (tx, after, limit) => tx.named('knowledge.places.platform_upgrades')<ScanRow>`
      select u.id::text as id, u.id::text as object, u.project_id as "projectId", null::uuid as "documentId", jsonb_build_array(u.name,
        (select jsonb_agg(f.reason) from vendor_upgrade_findings f where f.org_id = u.org_id and f.project_id = u.project_id and f.upgrade_id = u.id and f.reason is not null)) as text
      from vendor_upgrades u where u.org_id = ${tx.orgId} and u.id > ${after}::uuid order by u.id limit ${limit}`,
  },
  {
    kind: 'release',
    tables: ['spec_releases', 'spec_release_records', 'spec_release_documents'],
    rows: 10,
    read: (tx, after, limit) => tx.named('knowledge.places.releases')<ScanRow>`
      select r.id::text as id, r.id::text as object, r.project_id as "projectId", null::uuid as "documentId", jsonb_build_array(r.name, r.note, r.delete_reason,
        (select jsonb_agg(jsonb_build_array(d.title, d.spec_title)) from spec_release_documents d where d.org_id = r.org_id and d.release_id = r.id),
        (select jsonb_agg(c.entries) from spec_release_records c where c.org_id = r.org_id and c.release_id = r.id)) as text
      from spec_releases r where r.org_id = ${tx.orgId} and r.id > ${after}::uuid order by r.id limit ${limit}`,
  },
  {
    kind: 'automation',
    tables: ['automations', 'automation_notes', 'automation_note_versions', 'automation_note_changes'],
    rows: 50,
    read: (tx, after, limit) => tx.named('knowledge.places.automations')<ScanRow>`
      select a.id::text as id, a.id::text as object, a.project_id as "projectId", null::uuid as "documentId", jsonb_build_array(a.name, a.trigger, a.triggers, a.action,
        (select n.notes from automation_notes n where n.org_id = a.org_id and n.automation_id = a.id),
        (select jsonb_agg(c.change) from automation_note_changes c where c.org_id = a.org_id and c.automation_id = a.id)) as text,
        (select jsonb_agg(v.notes) from automation_note_versions v where v.org_id = a.org_id and v.automation_id = a.id) as old
      from automations a where a.org_id = ${tx.orgId} and a.id > ${after}::uuid order by a.id limit ${limit}`,
  },
  {
    kind: 'project',
    tables: ['spec_projects', 'spec_design_categories', 'repository_creations', 'handover_things', 'uncovered_code', 'release_fixes', 'recovery_areas', 'recovery_runs', 'recovery_features', 'recovery_tree_changes', 'recovery_readings', 'recovery_report_lines', 'programme_releases', 'programme_release_projects', 'programme_weeks', 'project_topics', 'vendor_risks', 'skill_proposals', 'skill_learning_runs', 'spec_project_phases'],
    rows: 200,
    read: (tx, after, limit) => tx.named('knowledge.places.projects')<ScanRow>`
      select p.id::text as id, p.id::text as object, p.id as "projectId", null::uuid as "documentId", jsonb_build_array(p.name, p.description,
        (select jsonb_agg(jsonb_build_array(c.name, c.starting_text)) from spec_design_categories c where c.org_id = p.org_id and c.project_id = p.id),
        (select jsonb_agg(r.description) from repository_creations r where r.org_id = p.org_id and r.project_id = p.id),
        (select jsonb_agg(h.detail) from handover_things h where h.org_id = p.org_id and h.project_id = p.id),
        (select jsonb_agg(u.left_out_reason) from uncovered_code u where u.org_id = p.org_id and u.project_id = p.id and u.left_out_reason is not null),
        (select jsonb_agg(f.close_reason) from release_fixes f where f.org_id = p.org_id and f.project_id = p.id and f.close_reason is not null),
        (select jsonb_agg(a.reason) from recovery_areas a where a.org_id = p.org_id and a.project_id = p.id and a.reason is not null),
        (select jsonb_agg(jsonb_build_array(r.tree, r.map)) from recovery_runs r where r.org_id = p.org_id and r.project_id = p.id and (r.tree is not null or r.map is not null)),
        (select jsonb_agg(jsonb_build_array(f.name, f.sentence, f.sources, f.differences, f.reason, f.idea)) from recovery_features f where f.org_id = p.org_id and f.project_id = p.id),
        (select jsonb_agg(jsonb_build_array(c.ask, c.answer, c.before)) from recovery_tree_changes c where c.org_id = p.org_id and c.project_id = p.id),
        (select jsonb_agg(g.answer) from recovery_readings g where g.org_id = p.org_id and g.project_id = p.id and g.answer is not null),
        (select jsonb_agg(jsonb_build_array(l.decision, l.why, l.reason)) from recovery_report_lines l where l.org_id = p.org_id and l.project_id = p.id),
        (select jsonb_agg(jsonb_build_array(e.name, e.note, (select jsonb_agg(x.listed) from programme_release_projects x where x.org_id = e.org_id and x.release_id = e.id)))
          from programme_releases e where e.org_id = p.org_id and e.programme_id = p.id),
        (select jsonb_agg(k.markdown) from programme_weeks k where k.org_id = p.org_id and k.programme_id = p.id),
        (select jsonb_agg(jsonb_build_array(t.note, t.places, t.excluded_reason)) from project_topics t where t.org_id = p.org_id and t.project_id = p.id),
        (select jsonb_agg(v.reason) from vendor_risks v where v.org_id = p.org_id and v.project_id = p.id),
        (select jsonb_agg(jsonb_build_array(s.name, s.saw, s.change, s.reason)) from skill_proposals s where s.org_id = p.org_id and s.project_id = p.id),
        (select jsonb_agg(l.patterns) from skill_learning_runs l where l.org_id = p.org_id and l.project_id = p.id),
        (select jsonb_agg(jsonb_build_array(h.name, h.note)) from spec_project_phases h where h.org_id = p.org_id and h.project_id = p.id)) as text
      from spec_projects p where p.org_id = ${tx.orgId} and p.id > ${after}::uuid order by p.id limit ${limit}`,
  },
  {
    kind: 'topic',
    tables: ['organization_topics'],
    rows: 200,
    read: (tx, after, limit) => tx.named('knowledge.places.topics')<ScanRow>`
      select t.id::text as id, t.id::text as object, null::uuid as "projectId", null::uuid as "documentId", t.content as text
      from organization_topics t where t.org_id = ${tx.orgId} and t.id > ${after}::uuid order by t.id limit ${limit}`,
  },
  {
    kind: 'skill',
    tables: ['library_skills'],
    rows: 200,
    read: (tx, after, limit) => tx.named('knowledge.places.skills')<ScanRow>`
      select s.id::text as id, s.id::text as object, null::uuid as "projectId", null::uuid as "documentId", jsonb_build_array(s.name, s.description) as text
      from library_skills s where s.org_id = ${tx.orgId} and s.id > ${after}::uuid order by s.id limit ${limit}`,
  },
  {
    kind: 'studio_project',
    tables: ['studio_projects', 'studio_branches', 'studio_versions', 'studio_files', 'studio_git_links', 'studio_map_entries', 'studio_map_decisions', 'studio_tool_text_rounds', 'studio_tool_text_proposals', 'studio_project_locks', 'studio_unlock_asks', 'studio_promotions', 'studio_promotion_answers'],
    rows: 5,
    // an entry of a business map is JSON that can hold what `jsonb` does not take, so it comes as text
    read: async (tx, after, limit) => (await tx.named('knowledge.places.studio')<ScanRow & { map: string[] | null; out: string[] | null; texts: string[] | null }>`
      select p.id::text as id, p.id::text as object, null::uuid as "projectId", null::uuid as "documentId", jsonb_build_array(p.title, p.description, p.branch_name,
        (select jsonb_agg(f.content) from studio_files f where f.org_id = p.org_id and f.project_id = p.id and f.to_version is null and ${areWords(tx)}),
        (select l.problem from studio_git_links l where l.org_id = p.org_id and l.project_id = p.id),
        (select jsonb_agg(k.reason) from studio_project_locks k where k.org_id = p.org_id and k.project_id = p.id and k.ended_at is null),
        (select jsonb_agg(a.words) from studio_unlock_asks a where a.org_id = p.org_id and a.project_id = p.id),
        (select jsonb_agg(jsonb_build_array(m.source_name, m.target_name, m.message, m.decisions, m.request)) from studio_promotions m where m.org_id = p.org_id and m.project_id = p.id and m.ended_at is null)) as text,
        jsonb_build_array((select jsonb_agg(v.message) from studio_versions v where v.org_id = p.org_id and v.project_id = p.id),
          (select jsonb_agg(f.content) from studio_files f where f.org_id = p.org_id and f.project_id = p.id and f.to_version is not null and ${areWords(tx)}),
          (select b.made_from_name from studio_branches b where b.org_id = p.org_id and b.project_id = p.id),
          (select jsonb_agg(d.note) from studio_map_decisions d where d.org_id = p.org_id and d.project_id = p.id),
          (select jsonb_agg(k.reason) from studio_project_locks k where k.org_id = p.org_id and k.project_id = p.id and k.ended_at is not null),
          (select jsonb_agg(jsonb_build_array(m.source_name, m.target_name, m.message, m.decisions, m.request)) from studio_promotions m where m.org_id = p.org_id and m.project_id = p.id and m.ended_at is not null),
          (select jsonb_agg(a.note) from studio_promotion_answers a where a.org_id = p.org_id and a.project_id = p.id)) as old,
        (select jsonb_agg(json_build_array(e.content, e.about)::text) from studio_map_entries e where e.org_id = p.org_id and e.project_id = p.id and e.state <> 'removed') as map,
        (select jsonb_agg(json_build_array(e.content, e.about)::text) from studio_map_entries e where e.org_id = p.org_id and e.project_id = p.id and e.state = 'removed') as out,
        (select jsonb_agg(json_build_array(r.source_ref, r.measure, (select json_agg(json_build_array(t.before, t.proposal)) from studio_tool_text_proposals t where t.org_id = r.org_id and t.round_id = r.id))::text)
          from studio_tool_text_rounds r where r.org_id = p.org_id and r.project_id = p.id) as texts
      from studio_projects p where p.org_id = ${tx.orgId} and p.id > ${after}::uuid order by p.id limit ${limit}`
    ).map(({ map, out, texts, ...row }) => ({ ...row, text: [row.text, (map ?? []).map((entry): unknown => JSON.parse(entry))], old: [row.old, [...(out ?? []), ...(texts ?? [])].map((entry): unknown => JSON.parse(entry))] })),
  },
  {
    // CMP-1: an entry of the company map can have a sentence of a document. Its key is a word, so its place in the order is made out of that. The content is JSON that can hold what
    // `jsonb` does not take, so it comes as text. One that was taken out is kept, so that nobody finds it again as new
    kind: 'company_map',
    tables: ['company_map_entries'],
    rows: 200,
    read: async (tx, after, limit) => (await tx.named('knowledge.places.company_map')<ScanRow & { words: string; isOld: boolean }>`
      select e.place::text as id, ${tx.orgId}::text as object, null::uuid as "projectId", null::uuid as "documentId", e.words, e."isOld" from (
        select md5(coalesce(e.kind, '') || '/' || coalesce(e.entry_id, ''))::uuid as place, json_build_array(e.content, e.about, e.area)::text as words, e.state = 'removed' as "isOld" from company_map_entries e where e.org_id = ${tx.orgId}) e
      where e.place > ${after}::uuid order by e.place limit ${limit}`).map(inMap),
  },
  {
    // what counted, in every version of it
    kind: 'company_map',
    tables: ['company_map_texts'],
    rows: 200,
    read: async (tx, after, limit) => (await tx.named('knowledge.places.company_map_texts')<ScanRow & { words: string; isOld: boolean }>`
      select t.place::text as id, ${tx.orgId}::text as object, null::uuid as "projectId", null::uuid as "documentId", t.words, t."isOld" from (
        select md5(coalesce(t.kind, '') || '/' || coalesce(t.entry_id, '') || '/' || coalesce(t.from_version, 0))::uuid as place, json_build_array(t.content, t.about, t.area)::text as words, t.to_version is not null as "isOld"
        from company_map_texts t where t.org_id = ${tx.orgId}) t
      where t.place > ${after}::uuid order by t.place limit ${limit}`).map(inMap),
  },
  {
    // why somebody decided so
    kind: 'company_map',
    tables: ['company_map_decisions'],
    rows: 500,
    read: (tx, after, limit) => tx.named('knowledge.places.company_map_decisions')<ScanRow>`
      select d.id::text as id, ${tx.orgId}::text as object, null::uuid as "projectId", null::uuid as "documentId", null as text, d.note as old
      from company_map_decisions d where d.org_id = ${tx.orgId} and d.id > ${after}::uuid order by d.id limit ${limit}`,
  },
  {
    // #1775: what is in the app store is a copy, and stays when the project that it comes from changes
    kind: 'studio_store',
    tables: ['studio_store_versions'],
    rows: 5,
    read: (tx, after, limit) => tx.named('knowledge.places.studio_store')<ScanRow>`
      select v.entry_id::text as id, v.entry_id::text as object, null::uuid as "projectId", null::uuid as "documentId",
        jsonb_agg(jsonb_build_array(v.title, v.description, v.note, v.reason, v.summary, v.files::jsonb)) as text
      from studio_store_versions v where v.org_id = ${tx.orgId} and v.entry_id > ${after}::uuid group by v.entry_id order by v.entry_id limit ${limit}`,
  },
  {
    // LIB-4: what other organisations see is a copy of that. A project that was taken back has no files any more
    kind: 'studio_given',
    tables: ['studio_given_versions'],
    rows: 5,
    read: (tx, after, limit) => tx.named('knowledge.places.studio_given')<ScanRow>`
      select v.given_id::text as id, v.given_id::text as object, null::uuid as "projectId", null::uuid as "documentId",
        jsonb_agg(jsonb_build_array(v.title, v.description, v.note, v.reason, v.summary, v.notes, coalesce(v.files::jsonb, '[]'::jsonb))) as text
      from studio_given_versions v where v.org_id = ${tx.orgId} and v.given_id > ${after}::uuid group by v.given_id order by v.given_id limit ${limit}`,
  },
  {
    // #1771: the text for all projects. What a project took of it stands in the files of the project
    kind: 'studio_text',
    tables: ['studio_texts', 'studio_text_versions'],
    rows: 20,
    read: (tx, after, limit) => tx.named('knowledge.places.studio_texts')<ScanRow>`
      select t.id::text as id, t.id::text as object, null::uuid as "projectId", null::uuid as "documentId", v.text, v.old
      from studio_texts t cross join lateral (
        select jsonb_agg(v.words) filter (where not v.has_newer) as text, jsonb_agg(v.words) filter (where v.has_newer) as old
        from (select jsonb_build_array(v.title, v.description, v.note, v.file, v.reason) as words,
            exists (select 1 from studio_text_versions n where n.org_id = v.org_id and n.text_id = v.text_id and n.version > v.version) as has_newer
          from studio_text_versions v where v.org_id = t.org_id and v.text_id = t.id) v) v
      where t.org_id = ${tx.orgId} and t.id > ${after}::uuid order by t.id limit ${limit}`,
  },
  {
    // LIB-2: the other files of a skill, one by one: all versions of them together can be more than one value of the database holds
    kind: 'studio_text',
    tables: ['studio_text_files'],
    rows: 20,
    read: (tx, after, limit) => tx.named('knowledge.places.studio_text_files')<ScanRow>`
      select f.id::text as id, f.text_id::text as object, null::uuid as "projectId", null::uuid as "documentId",
        case when f.to_version is null then f.content end as text, case when f.to_version is not null then f.content end as old
      from studio_text_files f where f.org_id = ${tx.orgId} and f.id > ${after}::uuid and ${areWords(tx)} order by f.id limit ${limit}`,
  },
  {
    // LIB-1: what people wrote about an agent of another platform, and what its card says
    kind: 'studio_outside_agent',
    tables: ['studio_registry_outside'],
    rows: 100,
    read: (tx, after, limit) => tx.named('knowledge.places.studio_outside_agents')<ScanRow>`
      select o.id::text as id, o.id::text as object, null::uuid as "projectId", null::uuid as "documentId", jsonb_build_array(o.name, o.platform, o.purpose, o.sees, o.card) as text
      from studio_registry_outside o where o.org_id = ${tx.orgId} and o.id > ${after}::uuid order by o.id limit ${limit}`,
  },
  {
    // BLD-3: what people noted about the agents of a project in their own words, and what each note was before
    kind: 'studio_project',
    tables: ['studio_registry_values', 'studio_registry_value_history'],
    rows: 200,
    read: (tx, after, limit) => tx.named('knowledge.places.studio_agent_notes')<ScanRow>`
      select v.id::text as id, v.project_id::text as object, null::uuid as "projectId", null::uuid as "documentId", jsonb_build_array(v.name, v.vals) as text,
        (select jsonb_agg(jsonb_build_array(h.name, h.vals)) from studio_registry_value_history h where h.org_id = v.org_id and h.value_id = v.id and (h.revision = v.revision) is not true) as old
      from studio_registry_values v where v.org_id = ${tx.orgId} and v.project_id is not null and v.id > ${after}::uuid order by v.id limit ${limit}`,
  },
  {
    // BLD-3: the same about an agent of another platform
    kind: 'studio_outside_agent',
    tables: ['studio_registry_values', 'studio_registry_value_history'],
    rows: 200,
    read: (tx, after, limit) => tx.named('knowledge.places.studio_outside_notes')<ScanRow>`
      select v.id::text as id, v.outside_id::text as object, null::uuid as "projectId", null::uuid as "documentId", jsonb_build_array(v.name, v.vals) as text,
        (select jsonb_agg(jsonb_build_array(h.name, h.vals)) from studio_registry_value_history h where h.org_id = v.org_id and h.value_id = v.id and (h.revision = v.revision) is not true) as old
      from studio_registry_values v where v.org_id = ${tx.orgId} and v.outside_id is not null and v.id > ${after}::uuid order by v.id limit ${limit}`,
  },
  {
    // QUA-1: a judge for all projects. What a project took of it stands in the files of the project
    kind: 'studio_judge',
    tables: ['studio_judges', 'studio_judge_versions'],
    rows: 50,
    read: (tx, after, limit) => tx.named('knowledge.places.studio_judges')<ScanRow>`
      select j.id::text as id, j.id::text as object, null::uuid as "projectId", null::uuid as "documentId", v.text, v.old
      from studio_judges j cross join lateral (
        select jsonb_agg(v.words) filter (where not v.has_newer) as text, jsonb_agg(v.words) filter (where v.has_newer) as old
        from (select jsonb_build_array(v.title, v.about, v.note, v.file, v.code, v.reason) as words,
            exists (select 1 from studio_judge_versions n where n.org_id = v.org_id and n.judge_id = v.judge_id and n.version > v.version) as has_newer
          from studio_judge_versions v where v.org_id = j.org_id and v.judge_id = j.id) v) v
      where j.org_id = ${tx.orgId} and j.id > ${after}::uuid order by j.id limit ${limit}`,
  },
  {
    // FLW-4: a decision table for all projects. What a project took of it stands in the files of the project
    kind: 'studio_decision_table',
    tables: ['studio_decision_tables', 'studio_decision_table_versions'],
    rows: 20,
    read: (tx, after, limit) => tx.named('knowledge.places.studio_decision_tables')<ScanRow>`
      select t.id::text as id, t.id::text as object, null::uuid as "projectId", null::uuid as "documentId", v.text, v.old
      from studio_decision_tables t cross join lateral (
        select jsonb_agg(v.words) filter (where not v.has_newer) as text, jsonb_agg(v.words) filter (where v.has_newer) as old
        from (select jsonb_build_array(v.title, v.about, v.note, v.reason, v.rule::jsonb) as words,
            exists (select 1 from studio_decision_table_versions n where n.org_id = v.org_id and n.table_id = v.table_id and n.version > v.version) as has_newer
          from studio_decision_table_versions v where v.org_id = t.org_id and v.table_id = t.id) v) v
      where t.org_id = ${tx.orgId} and t.id > ${after}::uuid order by t.id limit ${limit}`,
  },
  {
    kind: 'project_request',
    tables: ['project_requests'],
    rows: 200,
    read: (tx, after, limit) => tx.named('knowledge.places.requests')<ScanRow>`
      select r.id::text as id, r.id::text as object, r.project_id as "projectId", null::uuid as "documentId", jsonb_build_array(r.title, r.need, r.refusal_reason) as text
      from project_requests r where r.org_id = ${tx.orgId} and r.id > ${after}::uuid order by r.id limit ${limit}`,
  },
  {
    kind: 'expert_interview',
    tables: ['expert_interviews', 'expert_questions', 'expert_statements'],
    rows: 50,
    read: (tx, after, limit) => tx.named('knowledge.places.interviews')<ScanRow>`
      select i.id::text as id, i.id::text as object, i.project_id as "projectId", null::uuid as "documentId", jsonb_build_array(
        (select jsonb_agg(jsonb_build_array(q.question, q.context, q.example, q.options, q.option_chosen, q.answer, q.who_words)) from expert_questions q where q.org_id = i.org_id and q.interview_id = i.id),
        (select jsonb_agg(s.text) from expert_statements s where s.org_id = i.org_id and s.interview_id = i.id)) as text
      from expert_interviews i where i.org_id = ${tx.orgId} and i.id > ${after}::uuid order by i.id limit ${limit}`,
  },
  {
    kind: 'urgent_fix',
    tables: ['urgent_fixes'],
    rows: 200,
    read: (tx, after, limit) => tx.named('knowledge.places.fixes')<ScanRow>`
      select u.id::text as id, u.id::text as object, u.project_id as "projectId", null::uuid as "documentId", jsonb_build_array(u.body, u.draft, u.no_test_reason, u.close_note) as text
      from urgent_fixes u where u.org_id = ${tx.orgId} and u.id > ${after}::uuid order by u.id limit ${limit}`,
  },
  {
    kind: 'change_request',
    tables: ['change_requests', 'change_request_decisions'],
    rows: 50,
    read: (tx, after, limit) => tx.named('knowledge.places.change_requests')<ScanRow>`
      select r.id::text as id, r.id::text as object, r.project_id as "projectId", null::uuid as "documentId", jsonb_build_array(r.title, r.asked_by, r.why, r.what, r.places, r.risk, r.effect,
        (select jsonb_agg(d.reason) from change_request_decisions d where d.org_id = r.org_id and d.request_id = r.id)) as text
      from change_requests r where r.org_id = ${tx.orgId} and r.id > ${after}::uuid order by r.id limit ${limit}`,
  },
  {
    kind: 'finding',
    tables: ['restricted_findings'],
    rows: 200,
    read: (tx, after, limit) => tx.named('knowledge.places.findings')<ScanRow>`
      select f.id::text as id, f.id::text as object, f.project_id as "projectId", null::uuid as "documentId", jsonb_build_array(f.title, f.description, f.evidence) as text
      from restricted_findings f where f.org_id = ${tx.orgId} and f.id > ${after}::uuid order by f.id limit ${limit}`,
  },
]

/** The organisation's own questions about quality targets have no id, and are few: read at once. */
export const QUALITY_TABLE = 'quality_entries'

const FIRST = '00000000-0000-0000-0000-000000000000'
const VERSIONS_PAGE = 20
/** Other knowledge files read at a time, and the passages of each that come with them. */
const FILES_PAGE = 20
const PASSAGES_PAGE = 200
/** Places kept of one file: a longer list helps nobody, and the report says that there are more. */
export const REMOVAL_PLACES_MAX = 500

export interface FoundPlace {
  kind: KnowledgeRemovalPlaceKind
  objectId: string
  projectId: string | null
  documentId: string | null
  passages: number
  chars: number
  /** False when only an earlier version or a recorded change has the words. */
  current: boolean
}

type LookedAt = Omit<FoundPlace, 'passages' | 'chars'>

/** The places of one file, up to `REMOVAL_PLACES_MAX`. */
class PlacesOfFile {
  readonly places = new Map<string, FoundPlace>()
  more = false

  add(at: LookedAt, runs: SharedRuns): void {
    const key = `${at.kind}:${at.objectId}`
    const before = this.places.get(key)
    if (!before) {
      if (this.places.size >= REMOVAL_PLACES_MAX) this.more = true
      else this.places.set(key, { ...at, ...runs })
      return
    }
    // what stands in the text of today says more than what an earlier version had
    if (before.current && !at.current) return
    if (at.current && !before.current) this.places.set(key, { ...at, ...runs })
    else if (at.current) this.places.set(key, { ...before, passages: before.passages + runs.passages, chars: Math.max(before.chars, runs.chars) })
    else this.places.set(key, { ...before, passages: Math.max(before.passages, runs.passages), chars: Math.max(before.chars, runs.chars) })
  }
}

export interface PlacesFound {
  places: FoundPlace[]
  /** There are more than `REMOVAL_PLACES_MAX`. */
  more: boolean
}

/**
 * Looks for the words of the `files` files that `shared` was made with, in that order, in everything people and agents wrote in
 * the organisation and in its other knowledge files. Between two pages it lets other work of the process go on, calls `still`, and stops when `signal` says so.
 */
export async function findPlaces(db: Pick<Db, 'withOrg'>, orgId: string, files: number, shared: SharedText, signal: AbortSignal, still: () => Promise<void> = async () => {}): Promise<PlacesFound[]> {
  const found = Array.from({ length: files }, () => new PlacesOfFile())
  const look = (at: LookedAt, text: unknown) => {
    for (const [file, runs] of shared.find(textsIn(text))) found[file]!.add(at, runs)
  }
  const pause = async () => {
    await Bun.sleep(0)
    signal.throwIfAborted()
    await still()
  }
  for (const scan of SCANS) {
    for (let after = FIRST; ; ) {
      await pause()
      const rows = await db.withOrg(orgId, (tx) => scan.read(tx, after, scan.rows), { name: 'knowledge.removal.places', files: 'platform' })
      for (const row of rows) {
        const at = { kind: scan.kind, objectId: row.object, projectId: row.projectId, documentId: row.documentId }
        look({ ...at, current: true }, row.text)
        if (row.old) look({ ...at, current: false }, row.old)
        if (scan.kind === 'drawing') await lookAtPages(db, orgId, row, (text, current) => look({ ...at, current }, text), pause)
        if (scan.kind === 'document') await lookAtVersions(db, orgId, row, (text) => look({ ...at, current: false }, text), pause)
      }
      if (rows.length < scan.rows) break
      after = rows[rows.length - 1]!.id
    }
  }
  const questions = await db.withOrg(orgId, (tx) => tx.named('knowledge.places.quality')<{ id: string; content: unknown }>`select entry_id as id, content from quality_entries where org_id = ${orgId}`, { name: 'knowledge.removal.places', files: 'platform' })
  for (const q of questions) look({ kind: 'quality_question', objectId: q.id, projectId: null, documentId: null, current: true }, q.content)
  await lookAtFiles(db, orgId, look, pause)
  return found.map((f) => ({ places: [...f.places.values()], more: f.more }))
}

const ENTITIES: Readonly<Record<string, string>> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", '#39': "'", nbsp: ' ' }
/** The words of a page, those of its script too, near enough to compare them. */
const wordsOfPage = (html: string): string => html.replace(/<[^<>]*>/g, ' ').replace(/&(amp|lt|gt|quot|apos|#39|nbsp);/g, (_, name: string) => ENTITIES[name]!)

/** The pages of a drawing, the newest version first, and one at a time: each may have 2 MB. */
async function lookAtPages(db: Pick<Db, 'withOrg'>, orgId: string, drawing: ScanRow, look: (text: unknown, isNewest: boolean) => void, pause: () => Promise<void>): Promise<void> {
  for (let before: number | null = null; ; ) {
    await pause()
    const under: number | null = before
    const [page]: Array<{ number: number; html: string }> = await db.withOrg(
      orgId,
      (tx) => tx.named('knowledge.places.drawing_pages')<{ number: number; html: string }>`
        select v.number, v.html from spec_drawing_versions v
        where v.org_id = ${orgId} and v.drawing_id = ${drawing.id}::uuid and (${under}::int is null or v.number < ${under}::int) order by v.number desc limit 1`,
      { name: 'knowledge.removal.places', files: 'platform' },
    )
    if (!page) return
    look([wordsOfPage(page.html)], under === null)
    before = page.number
  }
}

/** The document's earlier versions, a few at a time: each is as long as the document. */
async function lookAtVersions(db: Pick<Db, 'withOrg'>, orgId: string, document: ScanRow, look: (text: unknown) => void, pause: () => Promise<void>): Promise<void> {
  for (let before: { at: string; id: string } | null = null; ; ) {
    await pause()
    const at: string | null = before?.at ?? null
    const rows: Array<{ id: string; at: string; markdown: string }> = await db.withOrg(
      orgId,
      (tx) => tx.named('knowledge.places.versions')<{ id: string; at: string; markdown: string }>`
        select v.id::text as id, v.created_at::text as at, v.markdown from spec_document_versions v
        where v.org_id = ${orgId} and v.document_id = ${document.id}::uuid and (${at}::text is null or (v.created_at, v.id) < (${at}::text::timestamptz, ${before?.id ?? FIRST}::uuid))
        order by v.created_at desc, v.id desc limit ${VERSIONS_PAGE}`,
      { name: 'knowledge.removal.places', files: 'platform' },
    )
    for (const row of rows) look(row.markdown)
    if (rows.length < VERSIONS_PAGE) return
    before = rows[rows.length - 1]!
  }
}

type Passages = ReadonlyArray<{ h: string[]; t: string }>

/** A file's text with what its passages repeat left out, so that a sentence counts once. */
const textOf = (passages: Passages) => chunksToMarkdown(passages.map((p) => ({ headingPath: p.h.map(unbreakTags), text: unbreakTags(p.t) })))

/**
 * Every other knowledge file of the organisation: what it says now, and what its earlier versions said that can still be
 * opened. A note is a document, and was read as one. Read file by file, since passages have no order across files that an
 * index of the organisation's knows; most files have fewer than `PASSAGES_PAGE` and come with their list.
 */
async function lookAtFiles(db: Pick<Db, 'withOrg'>, orgId: string, look: (at: LookedAt, text: unknown) => void, pause: () => Promise<void>): Promise<void> {
  const span = { name: 'knowledge.removal.places', files: 'platform' } as const
  for (let after = FIRST; ; ) {
    await pause()
    const files = await db.withOrg(
      orgId,
      (tx) => tx.named('knowledge.places.files')<{ id: string; projectId: string | null; passages: Passages | null; versions: number[] }>`
        select f.id::text as id, f.project_id as "projectId",
          (select jsonb_agg(jsonb_build_object('h', to_jsonb(c.heading_path), 't', c.text) order by c.ordinal)
            from (select k.ordinal, k.heading_path, k.text from knowledge_chunks k where k.org_id = f.org_id and k.file_id = f.id order by k.version, k.ordinal limit ${PASSAGES_PAGE}) c) as passages,
          array(select t.version from knowledge_version_texts t where t.org_id = f.org_id and t.file_id = f.id order by t.version desc) as versions
        from knowledge_files f where f.org_id = ${orgId} and f.id > ${after}::uuid and f.status <> 'deleted' and f.document_id is null order by f.id limit ${FILES_PAGE}`,
      span,
    )
    for (const file of files) {
      const at = { kind: 'knowledge_file' as const, objectId: file.id, projectId: file.projectId, documentId: null }
      const passages = [...(file.passages ?? [])]
      while (passages.length > 0 && passages.length % PASSAGES_PAGE === 0) {
        await pause()
        const next: Passages = await db.withOrg(
          orgId,
          (tx) => tx.named('knowledge.places.passages')<{ h: string[]; t: string }>`
            select to_jsonb(heading_path) as h, text as t from knowledge_chunks where org_id = ${orgId} and file_id = ${file.id} order by version, ordinal limit ${PASSAGES_PAGE} offset ${passages.length}`,
          span,
        )
        if (next.length === 0) break
        passages.push(...next)
      }
      await pause()
      look({ ...at, current: true }, textOf(passages))
      for (const version of file.versions) {
        await pause()
        const [kept] = await db.withOrg(
          orgId,
          (tx) => tx.named('knowledge.places.file_version')<{ passages: Passages }>`select passages from knowledge_version_texts where org_id = ${orgId} and file_id = ${file.id} and version = ${version}`,
          span,
        )
        if (kept) look({ ...at, current: false }, textOf(kept.passages))
      }
    }
    if (files.length < FILES_PAGE) return
    after = files[files.length - 1]!.id
  }
}
