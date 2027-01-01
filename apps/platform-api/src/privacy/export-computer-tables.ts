/**
 * Computers of which a person lets their chats use folders (CLI-7) in an organisation's export: whose, what they allowed and until when, and the rule of the
 * organisation. Which folders they are is on the computer only.
 */
import type { TableFile } from './export-tables.ts'

type Row = Record<string, unknown>

export const COMPUTER_TABLE_FILES: Record<string, TableFile> = {
  computers: {
    columns: ['org_id', 'id', 'user_id', 'name', 'system', 'may_write', 'may_run', 'created_at', 'shared_at', 'until', 'used_at', 'ended_at', 'end_reason'],
    page: (tx, after, limit) => tx.named('privacy.export_t_computers')<Row>`
      select org_id, id, user_id, name, system, may_write, may_run, created_at, shared_at, until, used_at, ended_at, end_reason
      from computers where org_id = ${tx.orgId} and (${(after?.id as string) ?? null}::uuid is null or id > ${(after?.id as string) ?? null}::uuid) order by id limit ${limit}`,
  },
  computer_rules: {
    columns: ['org_id', 'reach', 'revision', 'updated_at', 'updated_by'],
    page: (tx, after, limit) => tx.named('privacy.export_t_computer_rules')<Row>`
      select org_id, reach, revision, updated_at, updated_by from computer_rules where org_id = ${tx.orgId} and ${after === null} limit ${limit}`,
  },
}
