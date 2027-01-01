/**
 * Whether somebody works with a page that was made for them a while ago (BIG-3, **Undo** of a press). Everything in the database that names
 * a document or a spec stands in one of two lists, and a test holds both against the database: a new table fails there until somebody said
 * what a row in it means.
 */
import { forNobody, type OrgTx } from '@nexgile/db'
import type { PageStaysReason } from '@nexgile/platform-client'
import { isTextButNumbers } from '@nexgile/spec-model/feature-rule-ids'
import { uuidArray } from '../../modules/storage/lifecycle.ts'

/**
 * What a row there means: `any`: somebody works with the page, whoever wrote it; `other`: a row that the press, or a program after it, did
 * not write itself does; `with`: it goes with the page and says nothing about it.
 */
export type PlaceMeans = 'any' | 'other' | 'with'

/** Every column that refers to a document. */
export const DOCUMENT_PLACES: Readonly<Record<string, PlaceMeans>> = {
  'config_tables.document_id': 'any',
  'contract_scope_marks.document_id': 'any',
  'control_proofs.document_id': 'any',
  'cutover_runs.document_id': 'any',
  'demand_requirements.document_id': 'any',
  'design_standard_exceptions.document_id': 'any',
  'document_mark_removals.document_id': 'any',
  'document_summaries.document_id': 'any',
  'drift_differences.ended_document_id': 'any',
  'expert_questions.document_id': 'any',
  'expert_statements.document_id': 'any',
  'feature_comparison_features.document_id': 'any',
  'feature_map_places.document_id': 'any',
  'feature_pair_refusals.feature_a': 'any',
  'feature_pair_refusals.feature_b': 'any',
  'feature_place_states.document_id': 'any',
  'feature_retirements.document_id': 'any',
  'feature_retirements.replaced_by': 'any',
  'feedback_themes.feature_id': 'any',
  'fork_comparison_items.document_id': 'any',
  'knowledge_files.document_id': 'any',
  'knowledge_removal_places.document_id': 'any',
  'lost_programs.document_id': 'any',
  'old_spec_decisions.document_id': 'any',
  'old_spec_findings.document_id': 'any',
  'open_point_links.document_id': 'any',
  'open_point_sides.document_id': 'any',
  'org_guest_grants.document_id': 'any',
  'parity_items.old_feature_id': 'any',
  'parity_plans.new_feature_id': 'any',
  'parity_plans.old_feature_id': 'any',
  'parity_targets.feature_id': 'any',
  'product_merge_rows.feature_id': 'any',
  'project_goals.document_id': 'any',
  'published_pages.document_id': 'any',
  'question_outcomes.document_id': 'any',
  'question_set_questions.document_id': 'any',
  'requirement_goals.document_id': 'any',
  'requirement_scope.document_id': 'any',
  'rule_checks.document_id': 'any',
  'rule_sample_layers.document_id': 'any',
  'rule_sample_rules.document_id': 'any',
  'shared_requirements.document_id': 'any',
  'skill_proposals.made_skill_id': 'any',
  'skill_proposals.skill_id': 'any',
  'source_questions.document_id': 'any',
  'spec_alert_answers.document_id': 'any',
  'spec_api_change_plans.document_id': 'any',
  'spec_attachments.document_id': 'any',
  'spec_decision_undos.document_id': 'any',
  'spec_design_updates.document_id': 'any',
  'spec_document_shares.document_id': 'any',
  'spec_drawings.document_id': 'any',
  'spec_meeting_points.document_id': 'any',
  'spec_meeting_questions.document_id': 'any',
  'spec_past_versions.document_id': 'any',
  'spec_project_area_features.document_id': 'any',
  'spec_review_walks.document_id': 'any',
  'spec_sync_states.document_id': 'any',
  'value_changes.document_id': 'any',
  'word_change_texts.document_id': 'any',
  'spec_suggestions.document_id': 'any',
  'work_item_context_links.document_id': 'any',
  // what an agent makes of the page shows as a suggestion, a comment or a change
  'agent_jobs.document_id': 'with',
  'automation_debounce.document_id': 'with',
  'depth_check_requirements.document_id': 'with',
  'depth_checks.document_id': 'with',
  'design_standard_checks.document_id': 'with',
  'design_standard_results.document_id': 'with',
  'document_restricted_sources.document_id': 'with',
  'feature_code_commits.document_id': 'with',
  // a second page of the same feature went into it (DPH-7), and its design with it
  'feature_joins.design_id': 'any',
  'feature_joins.feature_id': 'any',
  'feature_look_pairs.feature_a': 'with',
  'feature_look_pairs.feature_b': 'with',
  'feature_recheck_items.document_id': 'with',
  'feature_rule_prefixes.document_id': 'with',
  // it differs from the code: a program found that, and somebody asked, decided or planned work
  'drift_difference_places.document_id': 'other',
  // somebody confirmed a rule of it, or retired it
  'feature_rules.document_id': 'other',
  'feature_vectors.document_id': 'with',
  'org_guest_reads.document_id': 'with',
  'page_take_pages.document_id': 'with',
  // the feature of a run's tree that the page is of
  'recovery_features.document_id': 'with',
  // a person said something of a case; what the second agent found is with the page
  'requirement_case_states.document_id': 'other',
  // a source that was added since, or that somebody confirmed or took away
  'requirement_sources.document_id': 'other',
  // finished work that has the name of the feature goes to its page by itself (past-work/link-feature.ts): only who put it there by hand meant this page
  'past_work_items.feature_id': 'other',
  // which tickets may be the reason of its rules: what a person said of one stays theirs
  'rule_reason_pairs.document_id': 'other',
  'rule_reason_rules.document_id': 'with',
  // what a run found of its rules, before and after it was taken over
  'rule_verdicts.document_id': 'with',
  // opening a page is no work with it
  'spec_collab_tickets.document_id': 'with',
  'spec_doc_clients.document_id': 'with',
  // what a person wrote, or answered to the agent
  'spec_comment_threads.document_id': 'other',
  'spec_design_components.document_id': 'with',
  // a file somebody downloaded
  'spec_document_files.document_id': 'with',
  'spec_document_link_checks.document_id': 'with',
  'spec_document_link_repository_checks.document_id': 'with',
  'spec_document_links.document_id': 'with',
  // another page that was changed since leads to it
  'spec_document_links.target_document_id': 'other',
  'spec_document_mentions.document_id': 'with',
  'spec_document_snapshots.document_id': 'with',
  'spec_document_updates.document_id': 'other',
  // a version that somebody named or approved
  'spec_document_versions.document_id': 'other',
  // a design, or a feature under it, that the press did not put there
  'spec_documents.design_feature_id': 'other',
  'spec_documents.parent_id': 'other',
  // which words of the company map a program read in it
  'spec_map_reads.document_id': 'with',
  // a spec that was said to change it since
  'spec_feature_links.document_id': 'other',
  // where it stands: a move is in the activity
  'spec_folder_items.document_id': 'with',
  'spec_review_questions.document_id': 'with',
  'spec_search_chunks.document_id': 'with',
  'value_change_looks.document_id': 'with',
  // it holds a value that another page changed: a program found that, and somebody said what is to happen with it
  'value_change_places.document_id': 'other',
}

/** Every column that refers to a spec. Its documents are looked at like any other. */
export const SPEC_PLACES: Readonly<Record<string, PlaceMeans>> = {
  'approval_signatures.spec_id': 'any',
  'approval_signing_requests.spec_id': 'any',
  'contract_scope_marks.spec_id': 'any',
  'feature_joins.spec_id': 'any',
  'feature_retirement_work.spec_id': 'any',
  'feature_retirements.spec_id': 'any',
  'feature_rules.retired_spec_id': 'any',
  'feedback_theme_answers.spec_id': 'any',
  'open_point_links.spec_id': 'any',
  'org_guest_grants.spec_id': 'any',
  'parity_steps.spec_id': 'any',
  'project_requests.spec_id': 'any',
  'published_pages.spec_id': 'any',
  'scope_plans.spec_id': 'any',
  'spec_design_updates.spec_id': 'any',
  'spec_impact_marks.spec_id': 'any',
  'spec_migration_rehearsals.spec_id': 'any',
  'spec_phase_approvals.spec_id': 'any',
  'spec_phase_reopens.spec_id': 'any',
  'spec_publications.spec_id': 'any',
  'spec_review_requests.spec_id': 'any',
  'spec_rule_holds.spec_id': 'any',
  'ai_target_cases.spec_id': 'any',
  'plan_ticket_runs.spec_id': 'any',
  'plan_tickets.spec_id': 'any',
  'test_case_criteria.spec_id': 'any',
  'work_items.spec_id': 'any',
  'agent_jobs.spec_id': 'with',
  'feature_rules.live_spec_id': 'with',
  'page_take_pages.spec_id': 'with',
  'spec_activity.spec_id': 'other',
  // the files that its design names
  'spec_design_files.spec_id': 'with',
  'spec_document_files.spec_id': 'with',
  'spec_documents.spec_id': 'with',
  'spec_feature_links.spec_id': 'other',
  'spec_folder_items.spec_id': 'with',
  'spec_impact_reports.spec_id': 'with',
  // two specs that touch the same: somebody agreed on how to go on
  'spec_overlaps.spec_a': 'other',
  'spec_overlaps.spec_b': 'other',
  'spec_rule_changes.spec_id': 'other',
  'spec_search_chunks.spec_id': 'with',
}

export interface MadePage {
  projectId: string
  documentId: string
  specId: string | null
  /** The revision of its text when it was made. */
  revision: number
  takenAt: Date
  /** What went under it, or became its design, when it was made. */
  drawn: readonly string[]
}

/** What the platform writes on a page by itself a moment after it was made (rule-numbers.ts) is nobody's work. */
const byHand = (tx: OrgTx) => tx.fragment`coalesce(x.source_ref ->> 'ref', '') <> 'rule_numbers'`

/**
 * Why somebody works with this page, or with any document of its spec, since it was made; none: nobody does. Read as nobody: what the person
 * may not see keeps the page, too.
 */
export async function pageInUse(tx: OrgTx, page: MadePage): Promise<PageStaysReason[]> {
  const { projectId, documentId, specId, revision, takenAt: since } = page
  const drawn = uuidArray(page.drawn)
  const rows = await forNobody(
    tx,
    () => tx.named('specs.page_takes.in_use')<Record<'text' | 'comment' | 'work' | 'under' | 'used', boolean> & { made: string | null; now: string | null }>`
      with mine as (
        select d.id, d.spec_id, d.revision > ${revision} as is_newer, d.id = ${documentId}::uuid as is_page from spec_documents d
        where d.org_id = ${tx.orgId} and (d.id = ${documentId}::uuid or d.spec_id = ${specId}::uuid)
      ),
      -- what somebody did in the project since: read from its end, for years of it may stand there. Where it begins is asked once, and not for each row
      -- (ten minutes earlier than since: what began before it and took its time is written after what came meanwhile)
      did as materialized (
        select x.document_id, x.spec_id, x.verb from spec_activity x where x.org_id = ${tx.orgId} and x.project_id = ${projectId} and x.at > ${since} and x.source not in ('system', 'agent')
          and x.id > coalesce((select a.id from spec_activity a where a.org_id = ${tx.orgId} and a.project_id = ${projectId} and a.at <= ${new Date(since.getTime() - 600_000)} order by a.id desc limit 1), 0)
      )
      select
        (select v.markdown from mine n join spec_document_versions v on v.org_id = ${tx.orgId} and v.document_id = n.id where n.is_page and n.is_newer order by v.created_at, v.id limit 1) as made,
        (select d.markdown from mine n join spec_documents d on d.org_id = ${tx.orgId} and d.id = n.id where n.is_page and n.is_newer) as now,
        bool_or(exists (select 1 from spec_document_updates x where x.org_id = ${tx.orgId} and x.document_id = m.id and x.created_at > ${since} and ${byHand(tx)})
          or exists (select 1 from spec_document_versions x where x.org_id = ${tx.orgId} and x.document_id = m.id and x.created_at > ${since} and x.kind <> 'auto')
          or exists (select 1 from did x where (x.document_id = m.id or x.spec_id = m.spec_id)
            and x.verb not like 'specs.comment.%' and x.verb not like 'specs.agent_job.%' and x.verb not like 'specs.work_item.%')
          or exists (select 1 from spec_suggestions x where x.org_id = ${tx.orgId} and x.document_id = m.id)) as text,
        bool_or(exists (select 1 from spec_comment_threads t where t.org_id = ${tx.orgId} and t.document_id = m.id and (t.resolved_by is not null or t.settled_by is not null or t.asked_by is not null or t.rated_by is not null
            or exists (select 1 from spec_comments c where c.org_id = t.org_id and c.thread_id = t.id and c.source <> 'agent')))) as comment,
        bool_or(exists (select 1 from work_item_context_links x where x.org_id = ${tx.orgId} and x.document_id = m.id
            -- the finished items of the past come and go with the page; one that somebody works on again is work of today
            and not exists (select 1 from past_work_items i join work_items w on w.org_id = i.org_id and w.id = i.work_item_id and w.from_past where i.org_id = x.org_id and i.work_item_id = x.item_id and i.feature_id = m.id))
          or exists (select 1 from ai_target_cases x where x.org_id = ${tx.orgId} and x.spec_id = m.spec_id)
          or exists (select 1 from plan_ticket_runs x where x.org_id = ${tx.orgId} and x.spec_id = m.spec_id)
          or exists (select 1 from plan_tickets x where x.org_id = ${tx.orgId} and x.spec_id = m.spec_id)
          or exists (select 1 from test_case_criteria x where x.org_id = ${tx.orgId} and x.spec_id = m.spec_id)
          or exists (select 1 from work_items x where x.org_id = ${tx.orgId} and x.spec_id = m.spec_id)) as work,
        bool_or(exists (select 1 from spec_documents x where x.org_id = ${tx.orgId} and x.deleted_at is null and x.parent_id = m.id and x.id <> all(${drawn}::uuid[]))) as under,
        bool_or(exists (select 1 from spec_documents x where x.org_id = ${tx.orgId} and x.deleted_at is null and x.design_feature_id = m.id and x.id <> all(${drawn}::uuid[]))
          or exists (select 1 from spec_document_links x join spec_documents o on o.org_id = x.org_id and o.id = x.document_id and o.deleted_at is null where x.org_id = ${tx.orgId} and x.target_document_id = m.id and o.text_changed_at > ${since}
            and not exists (select 1 from mine own where own.id = o.id)
            and (o.created_at > ${since} or exists (select 1 from did x where x.document_id = o.id and x.verb = 'specs.document.changed')
              or exists (select 1 from spec_document_updates x where x.org_id = ${tx.orgId} and x.document_id = o.id and x.created_at > ${since} and ${byHand(tx)})))
          or exists (select 1 from spec_feature_links x where x.org_id = ${tx.orgId} and (x.document_id = m.id or x.spec_id = m.spec_id) and x.created_at > ${since})
          or exists (select 1 from feature_rules x where x.org_id = ${tx.orgId} and x.document_id = m.id and (x.confirmed_at is not null or x.unconfirmed_at is not null or x.retired_at is not null))
          or exists (select 1 from requirement_case_states x where x.org_id = ${tx.orgId} and x.document_id = m.id and x.source <> 'agent')
          or exists (select 1 from requirement_sources x where x.org_id = ${tx.orgId} and x.document_id = m.id and (x.created_at > ${since} or x.confirmed_at is not null or x.removed_by is not null))
          or exists (select 1 from spec_overlaps x where x.org_id = ${tx.orgId} and (x.spec_a = m.spec_id or x.spec_b = m.spec_id) and x.agreed_by is not null)
          or exists (select 1 from spec_rule_changes x where x.org_id = ${tx.orgId} and x.spec_id = m.spec_id and x.created_at > ${since})
          or exists (select 1 from config_tables x where x.org_id = ${tx.orgId} and x.document_id = m.id)
          or exists (select 1 from contract_scope_marks x where x.org_id = ${tx.orgId} and x.document_id = m.id)
          or exists (select 1 from control_proofs x where x.org_id = ${tx.orgId} and x.document_id = m.id)
          or exists (select 1 from cutover_runs x where x.org_id = ${tx.orgId} and x.document_id = m.id)
          or exists (select 1 from demand_requirements x where x.org_id = ${tx.orgId} and x.document_id = m.id)
          or exists (select 1 from design_standard_exceptions x where x.org_id = ${tx.orgId} and x.document_id = m.id)
          or exists (select 1 from document_mark_removals x where x.org_id = ${tx.orgId} and x.document_id = m.id)
          or exists (select 1 from document_summaries x where x.org_id = ${tx.orgId} and x.document_id = m.id)
          or exists (select 1 from drift_difference_places x join drift_differences f on f.org_id = x.org_id and f.id = x.difference_id
            where x.org_id = ${tx.orgId} and x.document_id = m.id and (f.asked_at is not null or f.decided_at is not null or f.responsible_by is not null or f.work_item_id is not null))
          or exists (select 1 from drift_differences x where x.org_id = ${tx.orgId} and x.ended_document_id = m.id)
          or exists (select 1 from expert_questions x where x.org_id = ${tx.orgId} and x.document_id = m.id)
          or exists (select 1 from expert_statements x where x.org_id = ${tx.orgId} and x.document_id = m.id)
          or exists (select 1 from feature_comparison_features x where x.org_id = ${tx.orgId} and x.document_id = m.id)
          or exists (select 1 from feature_joins x where x.org_id = ${tx.orgId} and x.design_id = m.id)
          or exists (select 1 from feature_joins x where x.org_id = ${tx.orgId} and x.feature_id = m.id)
          or exists (select 1 from rule_reason_pairs x where x.org_id = ${tx.orgId} and x.document_id = m.id and x.decision is not null)
          or exists (select 1 from feature_map_places x where x.org_id = ${tx.orgId} and x.document_id = m.id)
          or exists (select 1 from feature_pair_refusals x where x.org_id = ${tx.orgId} and x.feature_a = m.id)
          or exists (select 1 from feature_pair_refusals x where x.org_id = ${tx.orgId} and x.feature_b = m.id)
          or exists (select 1 from feature_place_states x where x.org_id = ${tx.orgId} and x.document_id = m.id)
          or exists (select 1 from feature_retirements x where x.org_id = ${tx.orgId} and x.document_id = m.id)
          or exists (select 1 from feature_retirements x where x.org_id = ${tx.orgId} and x.replaced_by = m.id)
          or exists (select 1 from feedback_themes x where x.org_id = ${tx.orgId} and x.feature_id = m.id)
          or exists (select 1 from fork_comparison_items x where x.org_id = ${tx.orgId} and x.document_id = m.id)
          or exists (select 1 from knowledge_files x where x.org_id = ${tx.orgId} and x.document_id = m.id)
          or exists (select 1 from knowledge_removal_places x where x.org_id = ${tx.orgId} and x.document_id = m.id)
          or exists (select 1 from lost_programs x where x.org_id = ${tx.orgId} and x.document_id = m.id)
          or exists (select 1 from old_spec_decisions x where x.org_id = ${tx.orgId} and x.document_id = m.id)
          or exists (select 1 from old_spec_findings x where x.org_id = ${tx.orgId} and x.document_id = m.id)
          or exists (select 1 from open_point_links x where x.org_id = ${tx.orgId} and x.document_id = m.id)
          or exists (select 1 from open_point_sides x where x.org_id = ${tx.orgId} and x.document_id = m.id)
          or exists (select 1 from org_guest_grants x where x.org_id = ${tx.orgId} and x.document_id = m.id)
          or exists (select 1 from parity_items x where x.org_id = ${tx.orgId} and x.old_feature_id = m.id)
          or exists (select 1 from parity_plans x where x.org_id = ${tx.orgId} and x.new_feature_id = m.id)
          or exists (select 1 from parity_plans x where x.org_id = ${tx.orgId} and x.old_feature_id = m.id)
          or exists (select 1 from parity_targets x where x.org_id = ${tx.orgId} and x.feature_id = m.id)
          or exists (select 1 from past_work_items x where x.org_id = ${tx.orgId} and x.feature_id = m.id and x.corrected_at > ${since})
          or exists (select 1 from product_merge_rows x where x.org_id = ${tx.orgId} and x.feature_id = m.id)
          or exists (select 1 from project_goals x where x.org_id = ${tx.orgId} and x.document_id = m.id)
          or exists (select 1 from published_pages x where x.org_id = ${tx.orgId} and x.document_id = m.id)
          or exists (select 1 from question_outcomes x where x.org_id = ${tx.orgId} and x.document_id = m.id)
          or exists (select 1 from question_set_questions x where x.org_id = ${tx.orgId} and x.document_id = m.id)
          or exists (select 1 from requirement_goals x where x.org_id = ${tx.orgId} and x.document_id = m.id)
          or exists (select 1 from requirement_scope x where x.org_id = ${tx.orgId} and x.document_id = m.id)
          or exists (select 1 from rule_checks x where x.org_id = ${tx.orgId} and x.document_id = m.id)
          or exists (select 1 from rule_sample_layers x where x.org_id = ${tx.orgId} and x.document_id = m.id)
          or exists (select 1 from rule_sample_rules x where x.org_id = ${tx.orgId} and x.document_id = m.id)
          or exists (select 1 from shared_requirements x where x.org_id = ${tx.orgId} and x.document_id = m.id)
          or exists (select 1 from skill_proposals x where x.org_id = ${tx.orgId} and x.made_skill_id = m.id)
          or exists (select 1 from skill_proposals x where x.org_id = ${tx.orgId} and x.skill_id = m.id)
          or exists (select 1 from source_questions x where x.org_id = ${tx.orgId} and x.document_id = m.id)
          or exists (select 1 from spec_alert_answers x where x.org_id = ${tx.orgId} and x.document_id = m.id)
          or exists (select 1 from spec_api_change_plans x where x.org_id = ${tx.orgId} and x.document_id = m.id)
          or exists (select 1 from spec_attachments x where x.org_id = ${tx.orgId} and x.document_id = m.id)
          or exists (select 1 from spec_decision_undos x where x.org_id = ${tx.orgId} and x.document_id = m.id)
          or exists (select 1 from spec_design_updates x where x.org_id = ${tx.orgId} and x.document_id = m.id)
          or exists (select 1 from spec_document_shares x where x.org_id = ${tx.orgId} and x.document_id = m.id)
          or exists (select 1 from spec_drawings x where x.org_id = ${tx.orgId} and x.document_id = m.id)
          or exists (select 1 from spec_meeting_points x where x.org_id = ${tx.orgId} and x.document_id = m.id)
          or exists (select 1 from spec_meeting_questions x where x.org_id = ${tx.orgId} and x.document_id = m.id)
          or exists (select 1 from spec_past_versions x where x.org_id = ${tx.orgId} and x.document_id = m.id)
          or exists (select 1 from spec_project_area_features x where x.org_id = ${tx.orgId} and x.document_id = m.id)
          or exists (select 1 from spec_review_walks x where x.org_id = ${tx.orgId} and x.document_id = m.id)
          or exists (select 1 from spec_sync_states x where x.org_id = ${tx.orgId} and x.document_id = m.id)
          or exists (select 1 from value_change_places x where x.org_id = ${tx.orgId} and x.document_id = m.id and (x.state <> 'open' or x.wanted is not null or x.judged_by = 'person'))
          or exists (select 1 from value_changes x where x.org_id = ${tx.orgId} and x.document_id = m.id)
          or exists (select 1 from word_change_texts x where x.org_id = ${tx.orgId} and x.document_id = m.id)
          or exists (select 1 from approval_signatures x where x.org_id = ${tx.orgId} and x.spec_id = m.spec_id)
          or exists (select 1 from approval_signing_requests x where x.org_id = ${tx.orgId} and x.spec_id = m.spec_id)
          or exists (select 1 from contract_scope_marks x where x.org_id = ${tx.orgId} and x.spec_id = m.spec_id)
          or exists (select 1 from feature_joins x where x.org_id = ${tx.orgId} and x.spec_id = m.spec_id)
          or exists (select 1 from feature_retirement_work x where x.org_id = ${tx.orgId} and x.spec_id = m.spec_id)
          or exists (select 1 from feature_retirements x where x.org_id = ${tx.orgId} and x.spec_id = m.spec_id)
          or exists (select 1 from feature_rules x where x.org_id = ${tx.orgId} and x.retired_spec_id = m.spec_id)
          or exists (select 1 from feedback_theme_answers x where x.org_id = ${tx.orgId} and x.spec_id = m.spec_id)
          or exists (select 1 from open_point_links x where x.org_id = ${tx.orgId} and x.spec_id = m.spec_id)
          or exists (select 1 from org_guest_grants x where x.org_id = ${tx.orgId} and x.spec_id = m.spec_id)
          or exists (select 1 from parity_steps x where x.org_id = ${tx.orgId} and x.spec_id = m.spec_id)
          or exists (select 1 from project_requests x where x.org_id = ${tx.orgId} and x.spec_id = m.spec_id)
          or exists (select 1 from published_pages x where x.org_id = ${tx.orgId} and x.spec_id = m.spec_id)
          or exists (select 1 from scope_plans x where x.org_id = ${tx.orgId} and x.spec_id = m.spec_id)
          or exists (select 1 from spec_design_updates x where x.org_id = ${tx.orgId} and x.spec_id = m.spec_id)
          or exists (select 1 from spec_impact_marks x where x.org_id = ${tx.orgId} and x.spec_id = m.spec_id)
          or exists (select 1 from spec_migration_rehearsals x where x.org_id = ${tx.orgId} and x.spec_id = m.spec_id)
          or exists (select 1 from spec_phase_approvals x where x.org_id = ${tx.orgId} and x.spec_id = m.spec_id)
          or exists (select 1 from spec_phase_reopens x where x.org_id = ${tx.orgId} and x.spec_id = m.spec_id)
          or exists (select 1 from spec_publications x where x.org_id = ${tx.orgId} and x.spec_id = m.spec_id)
          or exists (select 1 from spec_review_requests x where x.org_id = ${tx.orgId} and x.spec_id = m.spec_id)
          or exists (select 1 from spec_rule_holds x where x.org_id = ${tx.orgId} and x.spec_id = m.spec_id)) as used
      from mine m`,
  )
  const found = rows[0]
  if (!found) return []
  // whatever wrote it: the text is another one, and not by its numbers alone
  found.text ||= found.now !== null && (found.made === null || !isTextButNumbers(found.made, found.now))
  return (['text', 'comment', 'work', 'under', 'used'] as const).filter((reason) => found[reason])
}
