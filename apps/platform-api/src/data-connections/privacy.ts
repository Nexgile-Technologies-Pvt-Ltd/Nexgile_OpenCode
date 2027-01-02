/**
 * The databases that a chat can ask in exports (WIS-4). An organisation gets its connections without their secrets, who may ask them, and the record of the
 * questions, also of those over several sources (ACR-3), and the notes on tables and words (WIS-5); a person gets the questions that they asked, in `data-questions.json` and `data-questions-across.json`, and the notes that they wrote or
 * their agents proposed, in `data-notes.json`, the pages that they kept with what they have asked by the clock, in `data-pages.json`, and by what the rows of a database
 * are theirs, in `data-person.json` (ACR-5). What is in a database is not in it: that is read there again.
 *
 * The columns are in `EXPORTED_COLUMNS` (privacy/export-tables.ts), held equal to docs/privacy/data-inventory.md by privacy/__tests__/export.test.ts.
 */
import { TABLE_COUNT, type TableFile, writeTableFile } from '../privacy/export-tables.ts'
import { type ExportPartContext, registerExportPart } from '../privacy/index.ts'
import { DATA_ORG_COLUMNS } from './export-columns.ts'

export const DATA_EXPORT_PART = 'data_connections'
const MINE_FILE = 'data-questions.json'
const ACROSS_FILE = 'data-questions-across.json'
const NOTES_FILE = 'data-notes.json'
const PAGES_FILE = 'data-pages.json'
const PERSON_FILE = 'data-person.json'
const PAGE = 200

type Row = Record<string, unknown>
const at = (after: Row | null, key = 'id') => (after ? (after[key] as string) : null)

const FILES: Record<string, TableFile> = {
  data_connections: {
    columns: DATA_ORG_COLUMNS.data_connections,
    page: (tx, after, limit) => tx.named('privacy.export_t_data_connections')<Row>`
      select t.id, t.org_id, t.name, t.about, t.system, t.way, t.settings, t.account, t.secret_set_at, t.relay_system_id, t.seen, t.hidden, t.trusted_views, t.row_rules, t.max_seconds, t.max_rows, t.max_bytes::float8 as max_bytes,
        t.person_day_bytes::float8 as person_day_bytes, t.asks_without_estimate, t.max_calls, t.day_calls, t.at_once, t.hour_minutes, t.people_only, t.reading_confirmed_by, t.reading_confirmed_at, t.usd_per_terabyte::float8 as usd_per_terabyte, t.usd_per_hour::float8 as usd_per_hour, t.audience, t.is_paused, t.proof, t.proven_at, t.catalogue_at,
        t.catalogue_is_cut, t.version, t.created_by, t.created_at, t.updated_at
      from data_connections t where t.org_id = ${tx.orgId} and (${at(after)}::uuid is null or t.id > ${at(after)}::uuid) order by t.id limit ${limit}`,
  },
  data_connection_people: {
    columns: DATA_ORG_COLUMNS.data_connection_people,
    page: (tx, after, limit) => tx.named('privacy.export_t_data_connection_people')<Row>`
      select org_id, connection_id, user_id from data_connection_people
      where org_id = ${tx.orgId} and (${at(after, 'connection_id')}::uuid is null or (connection_id, user_id) > (${at(after, 'connection_id')}::uuid, ${at(after, 'user_id')}::uuid)) order by connection_id, user_id limit ${limit}`,
  },
  data_people: {
    columns: DATA_ORG_COLUMNS.data_people,
    page: (tx, after, limit) => tx.named('privacy.export_t_data_people')<Row>`
      select t.org_id, t.user_id, t.fields, t.version, t.updated_by, t.updated_at
      from data_people t where t.org_id = ${tx.orgId} and (${at(after, 'user_id')}::uuid is null or t.user_id > ${at(after, 'user_id')}::uuid) order by t.user_id limit ${limit}`,
  },
  data_person_accounts: {
    columns: DATA_ORG_COLUMNS.data_person_accounts,
    page: (tx, after, limit) => tx.named('privacy.export_t_data_person_accounts')<Row>`
      select org_id, connection_id, user_id, account, set_at from data_person_accounts
      where org_id = ${tx.orgId} and (${at(after, 'connection_id')}::uuid is null or (connection_id, user_id) > (${at(after, 'connection_id')}::uuid, ${at(after, 'user_id')}::uuid)) order by connection_id, user_id limit ${limit}`,
  },
  data_questions: {
    columns: DATA_ORG_COLUMNS.data_questions,
    // a statement has up to 50,000 characters
    pageRows: PAGE,
    page: (tx, after, limit) => tx.named('privacy.export_t_data_questions')<Row>`
      select t.id, t.org_id, t.connection_id, t.connection_name, t.user_id, t.workspace_id, t.session_id, t.chat_id, t.own_rows, t.is_program, t.title, t.statement, t.state, t.reason, t.message, t.tables, t.row_count, t.stated_bytes::float8 as stated_bytes,
        t.read_bytes::float8 as read_bytes, t.usd::float8 as usd, t.calls, t.ms, t.asked_at, t.across_id, t.part
      from data_questions t where t.org_id = ${tx.orgId} and (${at(after)}::uuid is null or t.id > ${at(after)}::uuid) order by t.id limit ${limit}`,
  },
  data_questions_across: {
    columns: DATA_ORG_COLUMNS.data_questions_across,
    pageRows: PAGE,
    page: (tx, after, limit) => tx.named('privacy.export_t_data_questions_across')<Row>`
      select t.id, t.org_id, t.user_id, t.workspace_id, t.session_id, t.chat_id, t.title, t.question, t.state, t.reason, t.message, t.map_version_at, t.uses, t.parts, t.together, t.row_count, t.ms, t.asked_at
      from data_questions_across t where t.org_id = ${tx.orgId} and (${at(after)}::uuid is null or t.id > ${at(after)}::uuid) order by t.id limit ${limit}`,
  },
  data_notes: {
    columns: DATA_ORG_COLUMNS.data_notes,
    page: (tx, after, limit) => tx.named('privacy.export_t_data_notes')<Row>`
      select t.id, t.org_id, t.connection_id, t.schema_name, t.table_name, t.term, t.note, t.state, t.person_id, t.is_from_agent, t.kept_by, t.workspace_id, t.session_id, t.version, t.created_at, t.updated_at
      from data_notes t where t.org_id = ${tx.orgId} and (${at(after)}::uuid is null or t.id > ${at(after)}::uuid) order by t.id limit ${limit}`,
  },
  data_pages: {
    columns: DATA_ORG_COLUMNS.data_pages,
    // two statements, and up to 500 rows of numbers
    pageRows: PAGE,
    page: (tx, after, limit) => tx.named('privacy.export_t_data_pages')<Row>`
      select t.id, t.org_id, t.connection_id, t.title, t.statement, t.check_statement, t.look, t.note_ids::text[] as note_ids, t.opens_with, t.kept, t.kept_at, t.created_by, t.workspace_id, t.session_id, t.version, t.created_at, t.updated_at, t.source_ids::text[] as source_ids, t.kept_asked, t.map_version_at
      from data_pages t where t.org_id = ${tx.orgId} and (${at(after)}::uuid is null or t.id > ${at(after)}::uuid) order by t.id limit ${limit}`,
  },
  data_schedules: {
    columns: DATA_ORG_COLUMNS.data_schedules,
    page: (tx, after, limit) => tx.named('privacy.export_t_data_schedules')<Row>`
      select t.id, t.org_id, t.page_id, t.person_id, t.days, t.month_day, t.minute, t.time_zone, t.goes_to, t.program_id, t.room_id, t.when_away, t.paused, t.next_at, t.version, t.created_at, t.updated_at, t.map_told_at
      from data_schedules t where t.org_id = ${tx.orgId} and (${at(after)}::uuid is null or t.id > ${at(after)}::uuid) order by t.id limit ${limit}`,
  },
  data_page_changes_read: {
    columns: DATA_ORG_COLUMNS.data_page_changes_read,
    page: (tx, after, limit) => tx.named('privacy.export_t_data_page_changes_read')<Row>`
      select org_id, page_id, person_id, map_version_at, read_at from data_page_changes_read
      where org_id = ${tx.orgId} and (${at(after, 'page_id')}::uuid is null or (page_id, person_id) > (${at(after, 'page_id')}::uuid, ${at(after, 'person_id')}::uuid)) order by page_id, person_id limit ${limit}`,
  },
  data_schedule_runs: {
    columns: DATA_ORG_COLUMNS.data_schedule_runs,
    page: (tx, after, limit) => tx.named('privacy.export_t_data_schedule_runs')<Row>`
      select t.id, t.org_id, t.schedule_id, t.due_at, t.state, t.reason, t.message, t.tries, t.question_id, t.check_question_id, t.map_version_at, t.ended_at, t.created_at, t.away_source
      from data_schedule_runs t where t.org_id = ${tx.orgId} and (${at(after)}::uuid is null or t.id > ${at(after)}::uuid) order by t.id limit ${limit}`,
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

interface AskedAcross extends Omit<Asked, 'connection' | 'statement' | 'tables'> {
  question: string
}

interface Noted {
  schema: string | null
  table: string | null
  term: string | null
  note: string
  state: string
  isFromAgent: boolean
  createdAt: Date
  updatedAt: Date
}

interface Kept {
  title: string
  /** Of a page over the company map (USE-3) all of its sources. Null: they are gone. */
  database: string | null
  statement: string
  checkStatement: string | null
  opensWith: string
  keptAt: Date
}
interface Ordered {
  page: string
  days: number[] | null
  monthDay: number | null
  minute: number
  timeZone: string
  goesTo: string
  whenAway: string
  paused: string | null
}

async function minePart(ctx: ExportPartContext): Promise<void> {
  const orgs = await ctx.db.withUser(
    ctx.userId,
    (tx) => tx.named('data.export_orgs')<{ id: string }>`
      select m.org_id as id from memberships m join organizations o on o.id = m.org_id where m.user_id = ${ctx.userId} and o.deleted_at is null order by m.created_at, m.org_id`,
    { name: 'data.export_orgs' },
  )
  const mine: object[] = []
  const across: object[] = []
  const notes: object[] = []
  const pages: object[] = []
  const person: object[] = []
  for (const { id: orgId } of orgs) {
    const wrote = await ctx.db.withOrg(
      orgId,
      (tx) => tx.named('data.export_my_notes')<Noted>`
        select schema_name as schema, table_name as "table", term, note, state, is_from_agent as "isFromAgent", created_at as "createdAt", updated_at as "updatedAt" from data_notes
        where org_id = ${tx.orgId} and person_id = ${ctx.userId} order by id`,
      { name: 'data.export_my_notes' },
    )
    notes.push(...wrote.map(({ createdAt, updatedAt, ...note }) => ({ orgId, ...note, createdAt: createdAt.toISOString(), updatedAt: updatedAt.toISOString() })))
    const [kept, ordered] = await ctx.db.withOrg(
      orgId,
      async (tx) => [
        await tx.named('data.export_my_pages')<Kept>`
          select p.title, (select string_agg(c.name, ', ' order by lower(c.name)) from data_connections c where c.org_id = p.org_id and (c.id = p.connection_id or c.id = any(p.source_ids))) as database, p.statement, p.check_statement as "checkStatement",
            p.opens_with as "opensWith", p.kept_at as "keptAt" from data_pages p
          where p.org_id = ${tx.orgId} and p.created_by = ${ctx.userId} order by p.id`,
        await tx.named('data.export_my_schedules')<Ordered>`
          select p.title as page, s.days, s.month_day as "monthDay", s.minute, s.time_zone as "timeZone", s.goes_to as "goesTo", s.when_away as "whenAway", s.paused from data_schedules s join data_pages p on p.org_id = s.org_id and p.id = s.page_id
          where s.org_id = ${tx.orgId} and s.person_id = ${ctx.userId} order by s.id`,
      ] as const,
      { name: 'data.export_my_pages' },
    )
    if (kept.length + ordered.length > 0) pages.push({ orgId, kept: kept.map(({ keptAt, ...page }) => ({ ...page, keptAt: keptAt.toISOString() })), schedules: ordered.map((one) => ({ ...one })) })
    const [[own], accounts] = await ctx.db.withOrg(
      orgId,
      async (tx) => [
        await tx.named('data.export_my_fields')<{ fields: Record<string, string>; updatedAt: Date }>`select fields, updated_at as "updatedAt" from data_people where org_id = ${tx.orgId} and user_id = ${ctx.userId}`,
        await tx.named('data.export_my_accounts')<{ connection: string; account: string | null; setAt: Date }>`
          select c.name as connection, a.account, a.set_at as "setAt" from data_person_accounts a join data_connections c on c.org_id = a.org_id and c.id = a.connection_id where a.org_id = ${tx.orgId} and a.user_id = ${ctx.userId} order by c.name`,
      ] as const,
      { name: 'data.export_my_rows' },
    )
    if (own || accounts.length > 0) person.push({ orgId, fields: own?.fields ?? {}, fieldsAt: own?.updatedAt.toISOString() ?? null, accounts: accounts.map(({ setAt, ...account }) => ({ ...account, setAt: setAt.toISOString() })) })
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
    for (let after: string | null = null; ; ) {
      const rows: AskedAcross[] = await ctx.db.withOrg(
        orgId,
        (tx) => tx.named('data_across.export_mine')<AskedAcross>`
          select id, workspace_id as "workspaceId", title, question, state, reason, message, row_count as rows, asked_at as at
          from data_questions_across where org_id = ${tx.orgId} and user_id = ${ctx.userId} and (${after}::uuid is null or id > ${after}::uuid) order by id limit ${PAGE}`,
        { name: 'data_across.export_mine' },
      )
      across.push(...rows.map(({ id: _, at: when, ...asked }) => ({ orgId, ...asked, at: when.toISOString() })))
      if (rows.length < PAGE) break
      after = rows.at(-1)!.id
    }
  }
  ctx.archive.addRedactedJson(MINE_FILE, mine)
  ctx.count('dataQuestions', mine.length)
  ctx.archive.addRedactedJson(ACROSS_FILE, across)
  ctx.count('dataQuestionsAcross', across.length)
  ctx.archive.addRedactedJson(NOTES_FILE, notes)
  ctx.count('dataNotes', notes.length)
  ctx.archive.addRedactedJson(PAGES_FILE, pages)
  ctx.count('dataPages', pages.length)
  ctx.archive.addRedactedJson(PERSON_FILE, person)
  ctx.count('dataPerson', person.length)
}

let isRegistered = false

/** Adds both parts, once in a process (main.ts, at the start of the worker). */
export function registerDataExportParts(): void {
  if (isRegistered) return
  registerExportPart('org', DATA_EXPORT_PART, orgPart)
  registerExportPart('personal', DATA_EXPORT_PART, minePart)
  isRegistered = true
}
