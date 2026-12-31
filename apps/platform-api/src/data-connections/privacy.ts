/**
 * The databases that a chat can ask in exports (WIS-4). An organisation gets its connections without their secrets, who may ask them, and the record of the
 * questions; a person gets the questions that they asked, in `data-questions.json`. What is in a database is not in it: that is read there again.
 *
 * The columns are in `EXPORTED_COLUMNS` (privacy/export-tables.ts), held equal to docs/privacy/data-inventory.md by privacy/__tests__/export.test.ts.
 */
import { TABLE_COUNT, type TableFile, writeTableFile } from '../privacy/export-tables.ts'
import { type ExportPartContext, registerExportPart } from '../privacy/index.ts'
import { DATA_ORG_COLUMNS } from './export-columns.ts'

export const DATA_EXPORT_PART = 'data_connections'
const MINE_FILE = 'data-questions.json'
const PAGE = 200

type Row = Record<string, unknown>
const at = (after: Row | null, key = 'id') => (after ? (after[key] as string) : null)

const FILES: Record<string, TableFile> = {
  data_connections: {
    columns: DATA_ORG_COLUMNS.data_connections,
    page: (tx, after, limit) => tx.named('privacy.export_t_data_connections')<Row>`
      select t.id, t.org_id, t.name, t.about, t.system, t.way, t.settings, t.account, t.secret_set_at, t.relay_system_id, t.seen, t.hidden, t.trusted_views, t.max_seconds, t.max_rows, t.max_bytes::float8 as max_bytes,
        t.person_day_bytes::float8 as person_day_bytes, t.asks_without_estimate, t.usd_per_terabyte::float8 as usd_per_terabyte, t.usd_per_hour::float8 as usd_per_hour, t.audience, t.is_paused, t.proof, t.proven_at, t.catalogue_at,
        t.catalogue_is_cut, t.version, t.created_by, t.created_at, t.updated_at
      from data_connections t where t.org_id = ${tx.orgId} and (${at(after)}::uuid is null or t.id > ${at(after)}::uuid) order by t.id limit ${limit}`,
  },
  data_connection_people: {
    columns: DATA_ORG_COLUMNS.data_connection_people,
    page: (tx, after, limit) => tx.named('privacy.export_t_data_connection_people')<Row>`
      select org_id, connection_id, user_id from data_connection_people
      where org_id = ${tx.orgId} and (${at(after, 'connection_id')}::uuid is null or (connection_id, user_id) > (${at(after, 'connection_id')}::uuid, ${at(after, 'user_id')}::uuid)) order by connection_id, user_id limit ${limit}`,
  },
  data_questions: {
    columns: DATA_ORG_COLUMNS.data_questions,
    // a statement has up to 50,000 characters
    pageRows: PAGE,
    page: (tx, after, limit) => tx.named('privacy.export_t_data_questions')<Row>`
      select t.id, t.org_id, t.connection_id, t.connection_name, t.user_id, t.workspace_id, t.session_id, t.title, t.statement, t.state, t.reason, t.message, t.tables, t.row_count, t.stated_bytes::float8 as stated_bytes,
        t.read_bytes::float8 as read_bytes, t.usd::float8 as usd, t.ms, t.asked_at
      from data_questions t where t.org_id = ${tx.orgId} and (${at(after)}::uuid is null or t.id > ${at(after)}::uuid) order by t.id limit ${limit}`,
  },
}

async function orgPart(ctx: ExportPartContext): Promise<void> {
  for (const [table, file] of Object.entries(FILES)) ctx.count(`${TABLE_COUNT}${table}`, await writeTableFile(ctx, table, file))
}

interface Asked {
  id: string
  connection: string
  workspaceId: string | null
  title: string
  statement: string
  state: string
  reason: string | null
  message: string | null
  tables: string[]
  rows: number | null
  at: Date
}

async function minePart(ctx: ExportPartContext): Promise<void> {
  const orgs = await ctx.db.withUser(
    ctx.userId,
    (tx) => tx.named('data.export_orgs')<{ id: string }>`
      select m.org_id as id from memberships m join organizations o on o.id = m.org_id where m.user_id = ${ctx.userId} and o.deleted_at is null order by m.created_at, m.org_id`,
    { name: 'data.export_orgs' },
  )
  const mine: object[] = []
  for (const { id: orgId } of orgs) {
    for (let after: string | null = null; ; ) {
      const rows: Asked[] = await ctx.db.withOrg(
        orgId,
        (tx) => tx.named('data.export_mine')<Asked>`
          select id, connection_name as connection, workspace_id as "workspaceId", title, statement, state, reason, message, tables, row_count as rows, asked_at as at
          from data_questions where org_id = ${tx.orgId} and user_id = ${ctx.userId} and (${after}::uuid is null or id > ${after}::uuid) order by id limit ${PAGE}`,
        { name: 'data.export_mine' },
      )
      mine.push(...rows.map(({ id: _, at: when, ...asked }) => ({ orgId, ...asked, at: when.toISOString() })))
      if (rows.length < PAGE) break
      after = rows.at(-1)!.id
    }
  }
  ctx.archive.addRedactedJson(MINE_FILE, mine)
  ctx.count('dataQuestions', mine.length)
}

let isRegistered = false

/** Adds both parts, once in a process (main.ts, at the start of the worker). */
export function registerDataExportParts(): void {
  if (isRegistered) return
  registerExportPart('org', DATA_EXPORT_PART, orgPart)
  registerExportPart('personal', DATA_EXPORT_PART, minePart)
  isRegistered = true
}
