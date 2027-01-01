/**
 * DPH-7: every column of the database that knows a spec or a document, and what joining a feature with its second page (join.ts) does with it. A new
 * one makes this test fail until somebody decided: it goes along (join-moves.ts), it is a reason against joining (join-reasons.ts), or it stays with
 * the spec, which is put away with everything on it, and comes back when joining is taken back.
 *
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { orgsWorld, type OrgsWorld } from '../../../../test/helpers/two-orgs.ts'

setDefaultTimeout(60_000)

let w: OrgsWorld
beforeAll(async () => {
  w = await orgsWorld()
}, 120_000)
afterAll(() => w?.close(), 60_000)

/** It goes along with the text, or a row like it is made for the feature. */
const MOVES = `
  control_proofs.document_id demand_requirements.document_id design_standard_exceptions.document_id document_restricted_sources.document_id drift_difference_places.document_id
  drift_differences.ended_document_id drift_differences.responsible_document_id expert_questions.document_id expert_statements.document_id invitations.start_id
  knowledge_links.target_id open_point_links.document_id open_point_links.spec_id open_point_sides.document_id question_outcomes.document_id question_set_questions.document_id
  requirement_case_states.document_id requirement_sources.document_id source_questions.document_id spec_agent_chats.context spec_attachments.document_id spec_attachments.target_id
  spec_comment_threads.document_id spec_comment_threads.other spec_document_links.target_document_id spec_document_versions.document_id spec_drawings.document_id
  spec_meeting_points.document_id spec_meeting_questions.document_id spec_past_versions.document_id spec_review_questions.document_id spec_search_chunks.document_id
  spec_search_chunks.object_id spec_search_chunks.spec_id spec_suggestions.document_id test_case_criteria.spec_id value_change_places.document_id value_change_places.spec_id
  value_changes.document_id word_change_texts.document_id work_item_context_links.document_id work_items.spec_id`

/** A spec with such a row is not joined. */
const REFUSED = `
  ai_target_cases.spec_id approval_signatures.document_id approval_signatures.spec_id approval_signing_requests.spec_id contract_scope_marks.document_id contract_scope_marks.spec_id
  document_mark_removals.document_id document_summaries.of_id feature_retirement_work.spec_id feature_retirements.spec_id feedback_links.to_id feedback_theme_answers.spec_id
  org_guest_grants.document_id org_guest_grants.spec_id parity_steps.spec_id plan_ticket_runs.spec_id plan_tickets.spec_id project_requests.spec_id published_pages.document_id
  published_pages.spec_id requirement_goals.document_id requirement_scope.document_id scope_plans.spec_id shared_requirements.document_id spec_document_shares.document_id
  spec_held_texts.document_id spec_migration_rehearsals.spec_id spec_publications.spec_id spec_release_approvals.spec_id spec_release_documents.document_id spec_release_documents.spec_id
  spec_rule_changes.spec_id`

/** It stays, and why. */
const STAYS: Record<string, string> = {
  'it is the join itself': 'feature_joins.design_id feature_joins.feature_id feature_joins.spec_id',
  'only of a feature, a design, a contract or another document of the project, never of a document of a spec': `
    config_tables.document_id cutover_runs.document_id document_summaries.document_id expert_interviews.feature_ids feature_code_commits.document_id feature_comparison_features.document_id
    feature_look_pairs.feature_a feature_look_pairs.feature_b feature_map_places.document_id feature_pair_refusals.feature_a feature_pair_refusals.feature_b feature_place_states.document_id
    feature_recheck_items.document_id feature_retirements.document_id feature_retirements.replaced_by feature_rule_prefixes.document_id feature_vectors.document_id
    feedback_themes.feature_id fork_comparison_items.document_id knowledge_files.document_id lost_programs.document_id old_spec_decisions.document_id old_spec_findings.document_id
    old_system_publications.document_ids parity_items.old_feature_id parity_plans.new_feature_id parity_plans.old_feature_id parity_targets.feature_id past_work_items.feature_id
    product_merge_rows.feature_id project_goals.document_id recovery_documents.document_id recovery_documents.feature_id recovery_features.document_id recovery_tree_changes.feature_ids
    rule_checks.document_id rule_reason_pairs.document_id rule_reason_rules.document_id rule_sample_layers.document_id rule_sample_rules.document_id rule_verdicts.document_id rule_verdicts.recovery_document_id skill_proposals.made_skill_id
    skill_proposals.skill_id spec_api_change_plans.document_id spec_documents.design_feature_id spec_documents.parent_id spec_project_area_features.document_id`,
  'worked out from the text, again for the page of the feature': `
    depth_check_requirements.document_id depth_checks.document_id design_standard_checks.document_id design_standard_results.document_id feature_rules.document_id
    feature_rules.live_spec_id feature_rules.retired_spec_id spec_design_components.document_id spec_document_link_checks.document_id spec_document_link_repository_checks.document_id
    spec_document_links.document_id spec_document_mentions.document_id spec_impact_marks.spec_id spec_impact_reports.spec_id spec_map_reads.document_id spec_overlaps.spec_a
    spec_overlaps.spec_b`,
  'the live text of the document, which is deleted with it': `
    automation_debounce.document_id spec_collab_tickets.document_id spec_doc_clients.document_id spec_document_snapshots.document_id spec_document_updates.document_id
    value_change_looks.document_id`,
  'the spec itself, its place in the tree, its features and its files in the repository: the feature has its own': `
    spec_design_files.spec_id spec_documents.spec_id spec_feature_links.document_id spec_feature_links.spec_id spec_folder_items.document_id spec_folder_items.spec_id
    spec_sync_states.document_id`,
  'approvals are given for a text at its place: the page is approved for itself, and the list says so': `
    spec_phase_approvals.spec_id spec_phase_reopens.spec_id spec_review_requests.spec_id`,
  'a record of what was done, which keeps saying where': `
    agent_jobs.document_id agent_jobs.spec_id org_guest_reads.document_id page_take_pages.document_id page_take_pages.spec_id spec_activity.document_id spec_activity.spec_id spec_decision_undos.document_id spec_design_updates.document_id
    spec_design_updates.spec_id spec_document_files.document_id spec_document_files.spec_id spec_exports.spec_ids spec_review_passes.document_id spec_review_walks.document_id`,
  'only of a spec that changes what is built, or of an item that somebody builds: such a spec is not joined, and what is left says nothing about the page': `
    spec_rule_holds.spec_id work_item_requirement_words.spec_id`,
  'what somebody answered to an alert beside this page: beside the other page the alert is asked again': 'spec_alert_answers.document_id',
  'where the words of a removed file stood: whoever removes it is shown the page as it was then': 'knowledge_removal_places.document_id knowledge_removal_places.object_id',
}

/** Tables with a kind that can say `spec` or `document`, and the column that names it: they have no foreign key that would tell. */
const BY_KIND: Record<string, string | null> = {
  agent_jobs: null,
  document_summaries: 'of_id',
  feedback_links: 'to_id',
  invitations: 'start_id',
  knowledge_links: 'target_id',
  spec_attachments: 'target_id',
  spec_comment_threads: 'other',
  spec_search_chunks: 'object_id',
}

const words = (text: string) => text.trim().split(/\s+/)

test('every column that knows a spec or a document is decided', async () => {
  const found = (await w.t.admin`
    select c.relname || '.' || a.attname as name from pg_constraint k join pg_class c on c.oid = k.conrelid join pg_attribute a on a.attrelid = k.conrelid and a.attnum = any(k.conkey) and a.attname <> 'org_id' and a.attname <> 'project_id'
    where k.contype = 'f' and k.connamespace = 'public'::regnamespace and k.confrelid in ('specs'::regclass, 'spec_documents'::regclass)
    union select t.table_name || '.' || c.column_name from information_schema.columns c join information_schema.tables t using (table_schema, table_name)
    where t.table_schema = 'public' and t.table_type = 'BASE TABLE' and c.data_type in ('uuid', 'ARRAY') and c.column_name ~ '(^|_)(spec|document|feature)_ids?$'
    order by 1`) as Array<{ name: string }>
  const others = words([MOVES, REFUSED, ...Object.values(STAYS)].join(' '))
  expect(others.filter((name, i) => others.indexOf(name) !== i)).toEqual([])
  const names = new Set(found.map((f) => f.name))
  expect({ undecided: [...names].filter((name) => !others.includes(name)), gone: others.filter((name) => !names.has(name) && !Object.entries(BY_KIND).some(([table, column]) => name === `${table}.${column}`) && name !== 'spec_agent_chats.context' && name !== 'knowledge_removal_places.object_id') }).toEqual({ undecided: [], gone: [] })
})

test('a table that names a spec or a document by its kind is decided', async () => {
  const rows = (await w.t.admin`
    select distinct c.relname as name, pg_get_constraintdef(k.oid) as def from pg_constraint k join pg_class c on c.oid = k.conrelid
    where k.contype = 'c' and k.connamespace = 'public'::regnamespace and pg_get_constraintdef(k.oid) ~ '_?(kind|type)[^=]*= ANY \\(ARRAY\\[' and pg_get_constraintdef(k.oid) ~ '''(spec|document|spec_document)''::text'`) as Array<{ name: string; def: string }>
  // these say `document` of something else: a proof that is a page (it has document_id), a step that somebody closes, a cause
  const others = ['control_proofs', 'open_point_sides', 'parity_closing_points', 'spec_document_links', 'spec_document_mentions', 'work_item_context_links', 'studio_findings']
  expect([...new Set(rows.map((r) => r.name))].filter((name) => !(name in BY_KIND) && !others.includes(name)).sort()).toEqual([])
})
