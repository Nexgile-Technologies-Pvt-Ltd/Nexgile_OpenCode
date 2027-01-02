/**
 * What an agent can do after a call that did not go through (RTM-4). The words of a connector are for whoever looks after the connection ("put the
 * certificate into the settings"), or they are those of the system. Neither tells an agent whether another input helps, whether it passes, or whether
 * only a person can put it right. So these sentences of ours stand behind them, outside of the marks for data.
 */
import type { Refusal, ToolRef } from '../contracts/index.ts'

/**
 * - `input`: it is about what was sent
 * - `less`: it was too much at once
 * - `absent`: the system looked, and it does not have this
 * - `merged`: it became a part of another record over there, and the words name that one
 * - `once_more`: it can be over in a moment
 * - `not_now`: it takes no calls, or is not done. Whoever calls the gateway has waited for it already
 * - `in_use`: somebody has it open over there, or another program works on it. The call has waited for them already
 * - `silent`: the same, and nobody answers there at all. The words are for people: they name machines, and the list of what this Runtime may reach
 * - `closed`: no input helps in this step. The words say why
 * - `repair`: the same, and only whoever looks after the connection can do something. The words are for them: they name settings, accounts and
 *   machines, and an agent would tell them to whoever asks. The record of the run has them
 * - `look`: only the words tell it. So it is for each code that nobody knows here, such as one of a function of the customer
 */
export type Way = 'input' | 'less' | 'absent' | 'merged' | 'once_more' | 'not_now' | 'in_use' | 'silent' | 'closed' | 'repair' | 'look'

const WAYS: Readonly<Record<Exclude<Way, 'look'>, readonly string[]>> = {
  input: [
    'bad_input', 'bad_operation', 'bad_query', 'several_rows', 'not_for_case', 'value_not_allowed', 'unknown_column', 'unknown_table', 'no_column', 'needs_key', 'needs_condition', 'wrong_content', 'values_hidden',
    'branch_moved', 'branch_not_allowed', 'author_not_allowed', 'file_not_allowed', 'holds_secret', 'repository_not_allowed', 'nothing_prepared', 'no_question', 'exists', 'other_kind', 'no_pull_request',
  ],
  less: ['too_large', 'too_long', 'too_many', 'too_many_rows', 'too_many_files', 'too_many_groups', 'too_many_to_add', 'too_much', 'too_expensive', 'cut_off', 'not_all', 'needs_index'],
  absent: ['not_found', 'not_there', 'gone', 'task_gone', 'empty_file', 'empty_repository'],
  merged: ['merged_into'],
  once_more: ['busy', 'conflict', 'server_error', 'no_room', 'closed', 'changed_since', 'changed_on_the_way', 'session_over', 'settings_away', 'upload_broken', 'file_not_read', 'unexpected_answer', 'not_written'],
  not_now: ['too_many_calls', 'day_used_up', 'still_at_work', 'unavailable'],
  in_use: ['in_use'],
  silent: ['system_away', 'not_reachable', 'connection_lost', 'no_answer'],
  closed: [
    'no_access', 'action_not_allowed', 'site_not_allowed', 'start_not_allowed', 'read_only', 'only_explains', 'no_documents', 'no_facts', 'no_issues', 'no_queries', 'no_fields', 'no_dictionary', 'no_person',
    'needs_person', 'person_needed', 'no_person_access', 'no_address', 'not_asked', 'file_lost', 'file_not_kept', 'wants_model', 'wants_secret', 'wants_sign_in', 'answer_gone', 'took_too_long', 'agent_cannot', 'no_talk',
    'not_with_this_sign_in',
  ],
  repair: [
    'bad_connection', 'bad_secret', 'bad_settings', 'no_connection', 'no_settings', 'no_secret', 'setting_missing', 'other_connection', 'client_not_made', 'sign_in_needed', 'sign_in_not_found', 'sign_in_not_possible', 'no_login',
    'right_missing', 'too_many_rights', 'not_trusted', 'not_encrypted', 'proxy_refused', 'no_signing_key', 'no_folder', 'no_engine', 'no_description', 'not_described', 'no_base', 'one_base', 'no_action', 'no_start',
    'no_server', 'wrong_system', 'too_old', 'other_address', 'bad_card', 'no_card', 'no_way', 'bad_signature', 'not_signed', 'needs_extension', 'other_version', 'wrong_version', 'no_tool', 'tool_changed', 'tool_twice',
    'tool_unusable', 'too_many_tools', 'map_outdated', 'no_row_rules', 'no_person_rule', 'needs_calls', 'bad_read', 'no_records', 'connector_failed',
  ],
}
/** Codes of which only the words tell what helps. They stand here so that somebody has thought about each. */
const ONLY_THE_WORDS: readonly string[] = [
  'server_refused', 'not_allowed', 'error_in_answer', 'agent_refused', 'asks_back', 'not_answered', 'redirected', 'bad_answer', 'wrong_shape', 'not_json', 'no_text', 'no_file', 'not_readable', 'query_ignored', 'tool_error',
  'timeout', 'version_changed', 'canceled', 'no_table', 'no_browser', 'failed', 'not_given', 'check_failed',
]

const WAY_OF: ReadonlyMap<string, Way> = new Map([...Object.entries(WAYS).flatMap(([way, codes]) => codes.map((code) => [code, way as Way] as const)), ...ONLY_THE_WORDS.map((code) => [code, 'look'] as const)])

/** Undefined: nobody has thought about this code yet. */
export const wayOf = (code: string): Way | undefined => WAY_OF.get(code)

const LEAVE_IT = 'Do not call it again now, and go on without it.'
const SAYS: Readonly<Record<Way, string>> = {
  input: 'This is about what you sent, and the same again gets the same answer. Call it once more only when you see what was wrong.',
  less: 'This was too much at once, and the same again gets the same answer. Ask for less, if this tool has an input for that.',
  absent: 'The system does not have what you named. Look whether you wrote it exactly as you read it. If you did, you may say that it was not found there.',
  merged: 'The record that you named is a part of another one now. Read the one that is left first: what stands there can be different. Call this again with its number only when it is still right with what you read there.',
  once_more: 'This can be over in a moment: you may call it once more. If it fails again, go on without it.',
  not_now: `It cannot be asked at the moment. ${LEAVE_IT}`,
  in_use: 'Somebody else is at work on it over there, and it can be changed when they are done. Do not change it in another way or in another place. Say who has it open when the words name somebody, and that you can try it again when they have closed it.',
  silent: `The system of this tool does not answer at the moment. ${LEAVE_IT}`,
  closed: `No other input helps. ${LEAVE_IT}`,
  repair: `The connection of this tool does not work, and only whoever looks after it can repair that. No other input helps. ${LEAVE_IT}`,
  look: 'If these words are about what you sent, you may call it again with another input. If not, go on without it. The same again gets the same answer.',
}
/** An answer that says "there are none" after a read that failed is the worst that can come of it: nobody sees that it was never looked up. */
const NOT_SEEN = 'You have not seen what is there. Do not say that there is nothing, and do not guess it: say in your answer what you could not find out.'
const NOT_DONE = 'It is not done. Say so in your answer if it stays that way.'

/** What stands behind a failure. `hasWords`: whether the agent reads the words of it too. */
export function afterFailure(code: string, kind: ToolRef['kind']): { says: string; hasWords: boolean } {
  // an action that is "not there" was sent, and the look afterwards shows that it did not happen
  const way = kind === 'action' && code === 'not_there' ? 'once_more' : (wayOf(code) ?? 'look')
  return { says: way === 'absent' ? SAYS.absent : `${SAYS[way]} ${kind === 'read' ? NOT_SEEN : NOT_DONE}`, hasWords: way !== 'repair' && way !== 'silent' }
}

const FOR_GOOD = 'No other input helps. Do not call it again now: go on without it, or say in your answer that this cannot be done.'
/** The words of the gateway are written for an agent already. Of these it has to know too that there is no way around them. */
const OF_REFUSAL: Partial<Record<Refusal, string>> = {
  not_valid: FOR_GOOD,
  no_person: FOR_GOOD,
  not_named: FOR_GOOD,
  no_access: FOR_GOOD,
  not_for_class: FOR_GOOD,
  not_approved: FOR_GOOD,
  outdated: FOR_GOOD,
  said_no: 'Do not get the same done in another way, and do not write to them in another way. Say in your answer that only a person may do it.',
  not_at_this_hour: 'Do not get the same done in another way, and do not wait for it. Say in your answer from when on it may go out, so that somebody asks for it again then.',
  not_allowed: 'Do not get the same done in another way. Say in your answer that it is not allowed.',
  content: 'Leave that out if the rest is still of use. Never write it in another form to get it through.',
  many_messages: 'Do not send it to them in another way, and do not ask for it once more in this step. Say in your answer that it did not go out.',
  over_limit: 'Do a part of it only when your task says so. If not, say in your answer that a person has to look at it.',
  stopped: 'Go on without it, and say in your answer what you could not look up or do because of that.',
  unavailable: 'You may call it once more later in this step. If it is refused again, say in your answer that it could not be done now.',
}
const REFUSED: ReadonlyMap<string, string> = new Map(Object.entries(OF_REFUSAL))
/** What stands behind a refusal of ours, when its own words do not say it. */
export const afterRefusal = (code: string): string | undefined => REFUSED.get(code)
