/**
 * What starts the scheduled tasks of Cowork from outside, in the organisation's export (AUT-1): the tasks as their workspace told them last, their addresses
 * without the secrets, their triggers (AUT-2), what looks at a message first (AUT-4), and what came in for them. The keys in a message were hidden before it was written.
 */
import type { TableFile } from './export-tables.ts'

type Row = Record<string, unknown>
const at = (after: Row | null, key: string) => (after ? (after[key] as string) : null)

export const COWORK_TABLE_FILES: Record<string, TableFile> = {
  cowork_tasks: {
    columns: ['org_id', 'workspace_id', 'task_id', 'name', 'project_id', 'project_slug', 'project_name', 'enabled', 'enabled_at', 'runs', 'uses', 'last_number', 'last_message_at', 'full_by', 'full_at', 'full_until', 'full_waits',
      'full_skips', 'limit_skipped', 'limit_by', 'limit_told_at', 'gone_at', 'created_at', 'updated_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_cowork_tasks')<Row>`
      select org_id, workspace_id, task_id, name, project_id, project_slug, project_name, enabled, enabled_at, runs, uses, last_number, last_message_at, full_by, full_at, full_until, full_waits, full_skips,
        limit_skipped, limit_by, limit_told_at, gone_at, created_at, updated_at
      from cowork_tasks where org_id = ${tx.orgId} and (${at(after, 'workspace_id')}::uuid is null or (workspace_id, task_id) > (${at(after, 'workspace_id')}::uuid, ${at(after, 'task_id')}::text))
      order by workspace_id, task_id limit ${limit}`,
  },
  cowork_task_starts: {
    columns: ['id', 'org_id', 'workspace_id', 'task_id', 'kind', 'enabled', 'settings', 'ends', 'signing_ends', 'signing_since', 'version', 'made_by', 'made_at', 'last_used_at', 'event', 'source_id', 'created_at', 'updated_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_cowork_task_starts')<Row>`
      select id, org_id, workspace_id, task_id, kind, enabled, settings, ends, signing_ends, signing_since, version, made_by, made_at, last_used_at, event, source_id, created_at, updated_at
      from cowork_task_starts where org_id = ${tx.orgId} and (${at(after, 'id')}::uuid is null or id > ${at(after, 'id')}::uuid) order by id limit ${limit}`,
  },
  cowork_task_messages: {
    columns: ['id', 'org_id', 'workspace_id', 'task_id', 'kind', 'number', 'received_at', 'times', 'last_came_at', 'title', 'content', 'bytes', 'state', 'reason', 'detail', 'in_name_of', 'again_of', 'project_id', 'thread_id', 'session_id',
      'nothing_new', 'spent_usd', 'taken_at', 'ended_at', 'start_id', 'event', 'why', 'check_answer', 'check_reason', 'check_problem', 'check_result', 'check_usd', 'checked_at', 'decided_by', 'decided_at'],
    // a message has up to 256 KB
    pageRows: 100,
    page: (tx, after, limit) => tx.named('privacy.export_t_cowork_task_messages')<Row>`
      select id, org_id, workspace_id, task_id, kind, number, received_at, times, last_came_at, title, content, bytes, state, reason, detail, in_name_of, again_of, project_id, thread_id, session_id,
        nothing_new, spent_usd, taken_at, ended_at, start_id, event, why, check_answer, check_reason, check_problem, check_result, check_usd, checked_at, decided_by, decided_at
      from cowork_task_messages where org_id = ${tx.orgId} and (${at(after, 'id')}::uuid is null or id > ${at(after, 'id')}::uuid) order by id limit ${limit}`,
  },
  cowork_task_checks: {
    columns: ['org_id', 'workspace_id', 'task_id', 'kind', 'sentence', 'model', 'script', 'network', 'not_sure', 'failed', 'month_usd', 'version', 'made_by', 'made_at', 'since', 'decided', 'turned', 'spent_month', 'spent_usd',
      'created_at', 'updated_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_cowork_task_checks')<Row>`
      select org_id, workspace_id, task_id, kind, sentence, model, script, network, not_sure, failed, month_usd, version, made_by, made_at, since, decided, turned, spent_month, spent_usd, created_at, updated_at
      from cowork_task_checks where org_id = ${tx.orgId} and (${at(after, 'workspace_id')}::uuid is null or (workspace_id, task_id) > (${at(after, 'workspace_id')}::uuid, ${at(after, 'task_id')}::text))
      order by workspace_id, task_id limit ${limit}`,
  },
  // DOR-4: the chat programs with their channels, the accounts that wrote to the bot, and which thread belongs to which conversation. A login, what is left of
  // a link, and what people wrote there are in none of them.
  cowork_chat_programs: {
    columns: ['id', 'org_id', 'kind', 'outside_id', 'name', 'bot_name', 'problem', 'problem_word', 'problem_at', 'missing_rights', 'checked_at', 'heard_at',
      'paused_at', 'version', 'connected_by', 'created_at', 'updated_by', 'updated_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_cowork_chat_programs')<Row>`
      select id, org_id, kind, outside_id, name, bot_name, problem, problem_word, problem_at, missing_rights, checked_at, heard_at, paused_at, version,
        connected_by, created_at, updated_by, updated_at
      from cowork_chat_programs where org_id = ${tx.orgId} and (${at(after, 'id')}::uuid is null or id > ${at(after, 'id')}::uuid) order by id limit ${limit}`,
  },
  cowork_chat_rooms: {
    columns: ['id', 'org_id', 'program_id', 'outside_id', 'name', 'is_private', 'is_shared', 'is_there', 'is_archived', 'repository_id', 'who', 'people',
      'shows_reports', 'shows_code', 'shows_cost', 'shows_data', 'version', 'created_at', 'updated_by', 'updated_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_cowork_chat_rooms')<Row>`
      select id, org_id, program_id, outside_id, name, is_private, is_shared, is_there, is_archived, repository_id, who, people, shows_reports, shows_code,
        shows_cost, shows_data, version, created_at, updated_by, updated_at
      from cowork_chat_rooms where org_id = ${tx.orgId} and (${at(after, 'id')}::uuid is null or id > ${at(after, 'id')}::uuid) order by id limit ${limit}`,
  },
  cowork_chat_accounts: {
    columns: ['id', 'org_id', 'program_id', 'outside_id', 'name', 'stranger', 'user_id', 'linked_at', 'asked_at', 'last_message_at', 'refused', 'created_at',
      'updated_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_cowork_chat_accounts')<Row>`
      select id, org_id, program_id, outside_id, name, stranger, user_id, linked_at, asked_at, last_message_at, refused, created_at, updated_at
      from cowork_chat_accounts where org_id = ${tx.orgId} and (${at(after, 'id')}::uuid is null or id > ${at(after, 'id')}::uuid) order by id limit ${limit}`,
  },
  // AUT-8: which workstream lives in which channel, and what was reported there last
  cowork_chat_homes: {
    columns: ['id', 'org_id', 'program_id', 'room_id', 'workspace_id', 'project_id', 'name', 'owner_id', 'every', 'day', 'at', 'time_zone', 'was_private', 'started_at', 'last', 'version', 'created_at', 'updated_by', 'updated_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_cowork_chat_homes')<Row>`
      select id, org_id, program_id, room_id, workspace_id, project_id, name, owner_id, every, day, at, time_zone, was_private, started_at, last, version, created_at, updated_by, updated_at
      from cowork_chat_homes where org_id = ${tx.orgId} and (${at(after, 'id')}::uuid is null or id > ${at(after, 'id')}::uuid) order by id limit ${limit}`,
  },
  cowork_chat_conversations: {
    columns: ['id', 'org_id', 'program_id', 'room_id', 'home_id', 'runner_thread', 'account_id', 'thread_id', 'round', 'repository_id', 'stopped_at', 'created_at', 'updated_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_cowork_chat_conversations')<Row>`
      select id, org_id, program_id, room_id, home_id, runner_thread, account_id, thread_id, round, repository_id, stopped_at, created_at, updated_at
      from cowork_chat_conversations where org_id = ${tx.orgId} and (${at(after, 'id')}::uuid is null or id > ${at(after, 'id')}::uuid) order by id limit ${limit}`,
  },
}
