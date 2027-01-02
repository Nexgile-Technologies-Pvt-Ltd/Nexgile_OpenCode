/**
 * The codes with which the Runtime says why a step has failed. A package, a function of the customer and one of their systems bring codes of their own, and such
 * a word can name something of theirs, so the report only counts those. A test finds each new one in the code.
 */
import { CODE_REFUSALS, REFUSALS } from '../contracts/index.ts'

const OTHERS = `
  action_unknown agent_refused answer_gone answer_invalid away bad_answer bad_field bad_key bad_query bad_request base_deleted box_away broken_answer budget_over budget_reached
  canceled cannot_look cannot_run code_failed code_lost code_not_here connection_lost connector_failed content_refused custom data_deleted empty empty_key expression failed
  file_not_kept file_not_there files_not_here filtered gone in_circles input inside_failed internal items_failed key_ended key_lost max_reached model_gone model_unavailable
  needs_extension needs_person no_action no_answer no_branch no_computer no_connection no_dictionary no_documents no_event no_file no_key no_knowledge no_links no_mark no_partner
  no_parts no_pictures no_price no_records no_room no_score no_secret no_sense no_settings no_site no_test_system no_tool_call no_trace no_workbench not_all not_begun
  not_for_agent not_for_case not_for_tests not_in_time not_known not_readable not_set_up not_supported not_tested not_there not_wanted not_whole not_with_this_sign_in not_written nothing_offered
  nothing_there off_topic other_connection other_differs other_missing output pages_missing people_missing plan_refused price_unknown rate_limited read_only refused_by_owner rights_missing
  rule_not_in_use run_too_large server_error settings_away several_sources sign_in_needed step_too_large taken_out takes_turns timeout too_deep too_expensive too_long too_many_calls
  too_many_items too_many_rows too_many_tokens too_slow took_too_long unreadable value_too_large wrong_shape wrong_value
`
export const OWN_CODES: ReadonlySet<string> = new Set([...Object.keys(REFUSALS), ...CODE_REFUSALS, ...OTHERS.trim().split(/\s+/)])
