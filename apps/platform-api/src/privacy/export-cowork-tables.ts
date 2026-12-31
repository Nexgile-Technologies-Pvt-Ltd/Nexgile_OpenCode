/**
 * What starts the scheduled tasks of Cowork from outside, in the organisation's export (AUT-1): the tasks as their workspace told them last, their addresses
 * without the secrets, and what came in for them. The keys in a message were hidden before it was written.
 */
import type { TableFile } from './export-tables.ts'

type Row = Record<string, unknown>
const at = (after: Row | null, key: string) => (after ? (after[key] as string) : null)

export const COWORK_TABLE_FILES: Record<string, TableFile> = {
  cowork_tasks: {
    columns: ['org_id', 'workspace_id', 'task_id', 'name', 'project_id', 'project_slug', 'project_name', 'enabled', 'runs', 'uses', 'last_number', 'last_message_at', 'full_by', 'full_at', 'full_until', 'full_waits',
      'full_skips', 'limit_skipped', 'limit_by', 'limit_told_at', 'gone_at', 'created_at', 'updated_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_cowork_tasks')<Row>`
      select org_id, workspace_id, task_id, name, project_id, project_slug, project_name, enabled, runs, uses, last_number, last_message_at, full_by, full_at, full_until, full_waits, full_skips,
        limit_skipped, limit_by, limit_told_at, gone_at, created_at, updated_at
      from cowork_tasks where org_id = ${tx.orgId} and (${at(after, 'workspace_id')}::uuid is null or (workspace_id, task_id) > (${at(after, 'workspace_id')}::uuid, ${at(after, 'task_id')}::text))
      order by workspace_id, task_id limit ${limit}`,
  },
  cowork_task_starts: {
    columns: ['id', 'org_id', 'workspace_id', 'task_id', 'kind', 'enabled', 'settings', 'ends', 'signing_ends', 'signing_since', 'version', 'made_by', 'made_at', 'last_used_at', 'created_at', 'updated_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_cowork_task_starts')<Row>`
      select id, org_id, workspace_id, task_id, kind, enabled, settings, ends, signing_ends, signing_since, version, made_by, made_at, last_used_at, created_at, updated_at
      from cowork_task_starts where org_id = ${tx.orgId} and (${at(after, 'id')}::uuid is null or id > ${at(after, 'id')}::uuid) order by id limit ${limit}`,
  },
  cowork_task_messages: {
    columns: ['id', 'org_id', 'workspace_id', 'task_id', 'kind', 'number', 'received_at', 'times', 'last_came_at', 'title', 'content', 'bytes', 'state', 'reason', 'detail', 'in_name_of', 'again_of', 'project_id', 'thread_id', 'session_id',
      'nothing_new', 'spent_usd', 'taken_at', 'ended_at'],
    // a message has up to 256 KB
    pageRows: 100,
    page: (tx, after, limit) => tx.named('privacy.export_t_cowork_task_messages')<Row>`
      select id, org_id, workspace_id, task_id, kind, number, received_at, times, last_came_at, title, content, bytes, state, reason, detail, in_name_of, again_of, project_id, thread_id, session_id,
        nothing_new, spent_usd, taken_at, ended_at
      from cowork_task_messages where org_id = ${tx.orgId} and (${at(after, 'id')}::uuid is null or id > ${at(after, 'id')}::uuid) order by id limit ${limit}`,
  },
}
