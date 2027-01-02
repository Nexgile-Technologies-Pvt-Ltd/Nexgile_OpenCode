/**
 * What a restore means for each table (FIN-5, #2091). When the database comes back from a backup, the world outside has gone on: what waited in the
 * copy to be sent, asked or done has most likely happened since. So whoever adds a table says here what becomes of its rows then, and builds it:
 * `Installation.begin` in ../installation.ts, or a look at `recoveries` before something leaves. People read the same in docs/agents/restore.md.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { SQL } from 'bun'
import { createTestStore, type TestStore } from '../../store/testing/index.ts'

const words = (text: string): string[] => text.trim().split(/\s+/)
const AFTER_A_RESTORE = {
  /** An action in a business system. Each one waits until an operator has opened the area, and is looked for in its system first: on a website, and for what a command has sent, an operator looks. */
  'is looked for': words('action_attempts amounts_in_parts known_places left_there limit_counters limit_reservations recovery_questions asked_back computers workbenches'),
  /** It goes to somebody outside this program, and nothing of it does before the area is open. */
  'waits until the area is open': words('webhook_calls alert_messages outside_mails connection_checks connection_proofs use_report_sends'),
  /** It was answered or taken back since, and nobody can say how. */
  'has ended': words('channel_events channel_messages channel_offers sign_ins worker_calls'),
  /** An answer since then is lost, so people are asked once more, also where they read already that it is over. */
  'is asked again': words('approvals questions question_files notices channel_cards outside_people access_questions'),
  /** Runs that lines of it began since the copy are not in it. So no further line begins before the person has looked and lets the list go on (`isRestored` in start-lists). */
  'waits for its person': words('start_lists start_list_lines'),
  /** Another store or service holds the same and was not brought back: it is asked for it, or gets it once more. */
  'is compared with another place': words('memory_outside memory_services talks_outside conversation_heard outside_indexes outside_documents fact_graphs fact_graph_items fact_graph_changes fact_graph_differences a2a_talks a2a_waits a2a_texts'),
  /** The numbers would come again for something else, so there is a new series, and whoever has one of before hears it. */
  'begins anew': words('installation recoveries change_notes changes_to_read changes_since run_news_areas run_news_unnumbered run_news'),
  /** Work of the Runtime itself: it goes on from where the copy has it. It reads, asks models and writes here. What it sends or does goes through a line above.
   *  An entry of `outside_sessions` is ended over there within a minute, because nobody holds it any more: one that has ended since stays ended.
   *  The time of its holder in `outside_computers` is over as well, so the step begins a new browser and what was asked of the old one goes with it. */
  'goes on': words(`
    letters_out
    runs run_steps run_releases starts stopped_runs event_waits heard_events connection_waits page_waits write_rights triggers trigger_events app_starts schedule_starts run_series run_tries things_done start_rounds letters_in letters_waiting budgets budget_calls budget_runs budget_turns budget_rests calls_at_work
    conversations conversation_turns conversation_events conversation_summaries conversation_sheets channel_talks files linked_files read_pages page_pieces page_reading_tests asked_tests case_tests case_sets case_set_runs case_set_looks quality_agents quality_lots quality_runs quality_pieces quality_rounds quality_round_judges quality_round_works run_questions
    search_shelves search_documents search_parts search_models search_vectors search_work agent_memory_search agent_memory_state agent_memory_deletions agent_memory_looks agent_memory_kind_jobs
    knowledge_changes knowledge_items knowledge_from_runs knowledge_rebuilds knowledge_rereads knowledge_drafting knowledge_measurements knowledge_group_measurements knowledge_sources knowledge_readings knowledge_source_pages
    knowledge_source_nodes knowledge_source_watches knowledge_source_channels knowledge_source_news knowledge_fact_readings knowledge_document_records knowledge_fact_documents knowledge_fact_compared unsent_events studio_days studio_agent_days studio_agents studio_use_areas studio_use_days proof_days guard_maps
    a2a_tasks a2a_contexts a2a_call_backs a2a_refusals alert_rounds alert_looks connection_tests connection_looks tool_looks source_looks workers worker_offers try_worlds model_states
    model_tests model_versions run_files run_file_parts run_facts_left run_sums_left run_payers_left package_uses use_report_times chat_agents turns shared_paces workbench_parts workbench_repositories workbench_changes leaving_results outside_sessions outside_computers outside_computer_acts
    public_visitors public_talks public_proofs`),
  /** Somebody has set, allowed, taken away or deleted it, perhaps since the copy: then it is as before. docs/agents/restore.md names what people look at. */
  'is older': words(`
    case_classes class_marks class_changes class_prints areas people person_tours danger_reports danger_places danger_not_read person_asks promises person_requests person_request_finds said_no said_no_marks said_no_prints area_roles absences access_keys area_settings area_setting_proposals releases active_releases connections secrets named_secrets identities identity_connections person_access
    area_access event_secrets webhooks run_webhooks webhook_secrets alert_secrets alert_times stops planned_pauses legal_holds organization_rules studio_link studio_trust encryption_keys receivers budget_extras
    outside_domains outside_rules mail_designs mail_design_choices mail_fronts channels channel_people channel_secrets a2a_served a2a_offers a2a_offer_callers code_switches file_links kept_values kept_entries agent_memories
    agent_memory_entries agent_memory_findings agent_memory_proposals agent_memory_sent memory_objections knowledge_record_kinds knowledge_bases knowledge_choosing knowledge_versions knowledge_questions knowledge_marks knowledge_fact_maps knowledge_things knowledge_thing_pairs
    knowledge_facts knowledge_readers knowledge_reader_members knowledge_reader_sets entry_states entry_facts entry_findings approved_pages source_answers tool_changes tool_changes_of_choices run_tags run_views run_looks
    run_marks rechecks recheck_runs held_runs answers_not_right wrong_groups wrong_group_joins wrong_cases cases public_agents`),
  /** It says what was. What was since is not in it, and the signed lists name the gap. */
  'says what was': words(`
    connection_days connection_day_uses agent_memory_calls schedule_calls action_numbers messages_to_one taken_hours run_events area_events record_lists record_list_runs decisions observations documents_read files_met case_signs hidden_values run_facts run_uses model_calls kept_changes kept_otherwise troubles tool_versions answers_seen connection_uses
    event_messages event_arrivals event_counts usage_areas usage_lines usage_days usage_runs usage_gone budget_areas budget_days budget_times budget_marks model_levels quality_scores quality_days
    quality_day_scores quality_costs quality_piece_scores quality_round_scores quality_round_costs quality_kind_days quality_kind_day_scores quality_kind_costs run_question_costs translation_costs costs_beside_runs costs_by_account knowledge_measured knowledge_group_measured knowledge_choosing_costs knowledge_draft_costs page_reading_costs guard_calls guard_days guard_day_finds rule_finds rule_measures schema_migrations program_versions refused_requests
    public_questions public_counts`),
}

let t: TestStore
let sql: SQL
beforeAll(async () => {
  t = await createTestStore()
  sql = new SQL(t.ownerUrl, { max: 1 })
}, 120_000)
afterAll(async () => {
  await sql.close()
  await t.drop()
})

test('every table has one line here: what a restore means for its rows', async () => {
  const tables = ((await sql`select tablename as name from pg_tables where schemaname = 'public' order by 1`) as Array<{ name: string }>).map(({ name }) => name)
  const listed = Object.values(AFTER_A_RESTORE).flat()
  expect({ withoutALine: tables.filter((name) => !listed.includes(name)), gone: listed.filter((name) => !tables.includes(name)), twice: listed.filter((name, at) => listed.indexOf(name) !== at) }).toEqual({ withoutALine: [], gone: [], twice: [] })
})
