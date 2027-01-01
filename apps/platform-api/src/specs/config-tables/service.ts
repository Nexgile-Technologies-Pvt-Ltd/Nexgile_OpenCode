/**
 * DBR-2 (#1009): importing, comparing and removing configuration tables (docs/specs/config-tables.md). The routes decide
 * who may; every function works in the caller's transaction.
 *
 * The file is read twice: `check` says what it holds and stores nothing, `create` and `importAgain` read it once more with
 * what the person chose, and refuse what may not be stored whatever was chosen (`privacy.ts`). The file is not kept.
 *
 * A list of feature flags (DBR-5) goes the same way: `flags-file.ts` makes the five columns of one out of its file, and
 * `flags.ts` says what its rows mean. So does the plan of a night batch (DBR-6): `jobs-file.ts` and `jobs.ts`.
 */
import type { OrgTx } from '@nexgile/db'
import {
  CONFIG_TABLE_LIMITS,
  type CheckConfigTableBody,
  type CheckedConfigTable,
  type CheckedFlags,
  type CheckedJobs,
  type ConfigTable,
  type ConfigTableDetail,
  type ConfigTableImported,
  type ConfigTableKind,
  type CreateConfigTableBody,
  type ImportConfigTableBody,
  type RequirementSourceProblem,
} from '@nexgile/platform-client'
import { FLAG_COLUMNS } from '@nexgile/spec-model/feature-flags'
import { JOB_COLUMNS, JOB_COLUMNS_NEEDED } from '@nexgile/spec-model/job-plan'
import { ApiError } from '../../http/errors.ts'
import { personalDataOn, personalDataPolicy } from '../../knowledge/personal-data/policy.ts'
import { holdsPersonalData } from '../../knowledge/personal-data/store.ts'
import { recordSpecsEvent, type SpecsEventContext } from '../activity.ts'
import type { TellEnv } from '../source-changes/tell.ts'
import { tellOfChanges } from '../source-changes/tell.ts'
import type { SpecsChangeActor } from '../store.ts'
import { columnAt, differenceOf, guessKey, keyProblem, rowOf, type TableContent } from './compare.ts'
import { ConfigTableRefused, foldName, readTableFile, type ReadTable } from './file.ts'
import { judgeEach, judgeFile, type JudgedFile } from './privacy.ts'
import { readFlagFile } from './flags-file.ts'
import { flagDifference, sameSinceOf } from './flags.ts'
import { readJobFile } from './jobs-file.ts'
import { cellOf, contentOf, findTable, followSources, importsOf, rowsPage, tableJson, tablesNamed, tablesOf, textArray, writeImport, type NamedCell, type TableRow } from './store.ts'

/** The kill switch: nothing is imported, read or named, and no change of a cell is shown; what is stored stays. */
export const CONFIG_TABLES_FLAG = 'specs.config_tables'

const L = CONFIG_TABLE_LIMITS
const DAY_MS = 24 * 3_600_000

export interface ConfigTablesEnv {
  events: SpecsEventContext
  notifier?: TellEnv['notifier']
  now: () => number
  onLimit?: (limit: string) => void
}

export const conflict = (reason: string, message: string, more: Record<string, unknown> = {}) => new ApiError('conflict', message, { details: { reason, ...more } })

/** The columns of a list of flags, and of a plan of jobs, that hold our own words. */
const OWN_WORDS = new Set<string>([FLAG_COLUMNS[2], FLAG_COLUMNS[3]])
const OWN_JOB_WORDS = new Set<string>(['starts', 'usual duration (min)', 'latest end'])
/** Names of jobs and files, which are no list of people: the ones that a plan is nothing without. */
const JOB_NAMES = ['job', 'waits for jobs', 'waits for files']

/** What a file is read as: a list of flags (DBR-5) becomes the five columns of one, a plan of jobs (DBR-6) its eleven. */
type ReadAs = { kind: 'settings' } | { kind: 'flags'; environment?: string | undefined; now: Date } | { kind: 'jobs'; before: { columns: string[]; rows: string[][] } | undefined }

async function read(tx: OrgTx, body: { file: { name: string; content: string }; sheet?: string | undefined }, as: ReadAs): Promise<{ table: ReadTable; judged: JudgedFile; flags: CheckedFlags | null; jobs: CheckedJobs | null }> {
  const bytes = Buffer.from(body.file.content, 'base64')
  const policy = personalDataOn(tx.orgId) ? await personalDataPolicy(tx) : null
  const must = (judged: JudgedFile, table: ReadTable, needed: readonly string[]) => {
    const names = table.columns.filter((name, at) => needed.includes(name) && judged.columns[at]!.found)
    if (names.length > 0) throw new ConfigTableRefused('must_leave_out', { columns: names })
    return judged
  }
  if (as.kind === 'flags') {
    const { table, facts } = readFlagFile(bytes, { sheet: body.sheet, environment: as.environment, now: as.now })
    return { table, judged: must(judgeEach(table, policy, OWN_WORDS), table, FLAG_COLUMNS.slice(0, 2)), flags: facts, jobs: null }
  }
  if (as.kind === 'jobs') {
    const { table, facts } = readJobFile(bytes, { sheet: body.sheet, fileName: body.file.name, before: as.before })
    return { table, judged: must(judgeEach(table, policy, OWN_JOB_WORDS), table, JOB_NAMES), flags: null, jobs: facts }
  }
  const table = readTableFile(bytes, body.sheet)
  return { table, judged: judgeFile(table, policy), flags: null, jobs: null }
}

export async function requireTable(tx: OrgTx, projectId: string, id: string, lock = false): Promise<TableRow> {
  const table = await findTable(tx, projectId, { id }, { lock })
  if (!table) throw new ApiError('not_found')
  return table
}

/** A list of feature flags (DBR-5); 409 `not_flags` for a table of settings. */
export async function requireFlags(tx: OrgTx, projectId: string, id: string): Promise<TableRow> {
  const table = await requireTable(tx, projectId, id)
  if (table.kind !== 'flags') throw conflict('not_flags', 'This table holds settings, not feature flags.')
  return table
}

/** The plan of a night batch (DBR-6); 409 `not_jobs` for any other table. */
export async function requireJobs(tx: OrgTx, projectId: string, id: string, lock = false): Promise<TableRow> {
  const table = await requireTable(tx, projectId, id, lock)
  if (table.kind !== 'jobs') throw conflict('not_jobs', 'This table is no plan of batch jobs.')
  return table
}

const kindOf = (body: { flags?: unknown; jobs?: unknown }): ConfigTableKind => (body.flags !== undefined ? 'flags' : body.jobs !== undefined ? 'jobs' : 'settings')
/** The columns that tell the rows of these kinds apart, whatever a person says. */
const OWN_KEY: Record<Exclude<ConfigTableKind, 'settings'>, string[]> = { flags: FLAG_COLUMNS.slice(0, 2), jobs: JOB_COLUMNS.slice(0, 1) }

/** What the file holds, and what would be left out of it. Nothing is stored. */
export async function check(tx: OrgTx, projectId: string, body: CheckConfigTableBody, now: Date): Promise<CheckedConfigTable> {
  const before = body.tableId ? await requireTable(tx, projectId, body.tableId) : null
  const kind = before?.kind ?? kindOf(body)
  const { table, judged, flags, jobs } = await read(tx, body, kind === 'flags' ? { kind, ...body.flags, now } : kind === 'jobs' ? { kind, before: before ? await contentOf(tx, before) : undefined } : { kind })
  const names = (list: readonly string[] | undefined) => new Set((list ?? []).map(foldName))
  const wasLeftOut = names(before?.leftOut)
  const wasKept = names(before?.kept)
  const leave = table.columns.map((name, at) => {
    const { found, mayKeep } = judged.columns[at]!
    return wasLeftOut.has(foldName(name)) || (found !== null && !(mayKeep && wasKept.has(foldName(name))))
  })
  const stay = table.columns.flatMap((_, at) => (leave[at] ? [] : [at]))
  const cells = table.rows.map((_, row) => table.columns.map((_, column) => judged.cell(row, column)))
  const key = kind !== 'settings' ? OWN_KEY[kind].map((name) => table.columns.indexOf(name)) : before ? before.key.map((name) => columnAt(table.columns, name)).filter((at) => at >= 0) : guessKey(table.columns, cells, stay)
  return {
    sheets: table.sheets,
    sheet: table.sheet,
    rows: table.rows.length,
    columns: table.columns.map((name, at) => ({
      name,
      filled: table.rows.filter((row) => row.cells[at] !== '').length,
      ...judged.columns[at]!,
      leave: leave[at]!,
      sample: judged.columns[at]!.found || leave[at] ? [] : cells.slice(0, L.sampleRows).map((row) => row[at]!),
    })),
    key: key.map((at) => table.columns[at]!),
    hidden: judged.hidden(stay),
    rounded: table.rounded ?? [],
    // what was chosen before is chosen again, as far as the file has it
    flags: flags && { ...flags, live: before ? before.live.map((name) => sameName(flags.environments, name) ?? '').filter((name) => name !== '') : flags.live },
    jobs,
  }
}

const sameName = (names: readonly string[], name: string): string | undefined => names.find((n) => n === name) ?? names.find((n) => foldName(n) === foldName(name))

interface Chosen {
  content: TableContent
  /** Of a list of flags: the environments that customers use, as the file writes them. */
  live: string[]
  leftOut: string[]
  kept: string[]
}

/** The file with what the person chose: only what may be stored, or `ConfigTableRefused`. `keptBefore`: columns somebody gave a reason for already. */
async function choose(tx: OrgTx, body: ChoiceBody, as: ReadAs, key: readonly string[], keptBefore: readonly string[]): Promise<Chosen> {
  const { table, judged, flags } = await read(tx, body, as)
  const live = flags ? liveOf(table, flags, body) : []
  const left = new Set(
    (body.leaveOut ?? []).map((name) => {
      const at = columnAt(table.columns, name)
      if (at < 0) throw new ConfigTableRefused('column_unknown', { column: name })
      return at
    }),
  )
  // without its state a flag says nothing
  if (as.kind === 'flags' && left.has(FLAG_COLUMNS.indexOf('state'))) throw new ConfigTableRefused('flags_no_state')
  const needed = as.kind === 'jobs' ? JOB_COLUMNS_NEEDED.find((name) => left.has(table.columns.indexOf(name))) : undefined
  if (needed) throw new ConfigTableRefused('jobs_needs_column', { column: needed })
  const stay = table.columns.flatMap((_, at) => (left.has(at) ? [] : [at]))
  const nameOf = (at: number) => table.columns[at]!
  const found = stay.filter((at) => judged.columns[at]!.found)
  const never = found.filter((at) => !judged.columns[at]!.mayKeep)
  if (never.length > 0) throw new ConfigTableRefused('must_leave_out', { columns: never.map(nameOf) })
  const known = new Set(keptBefore.map(foldName))
  const unexplained = found.filter((at) => !known.has(foldName(nameOf(at))))
  if (unexplained.length > 0 && !body.keepReason) throw new ConfigTableRefused('reason_missing', { columns: unexplained.map(nameOf) })
  // everybody in the project reads it, and it goes into the audit log
  if (found.length > 0 && body.keepReason && holdsPersonalData(body.keepReason)) throw new ConfigTableRefused('reason_personal')

  const keyAt = key.map((name) => {
    const at = columnAt(table.columns, name)
    if (at < 0 || left.has(at)) throw new ConfigTableRefused('key_missing', { column: name })
    return at
  })
  if (new Set(keyAt).size < keyAt.length) throw new ConfigTableRefused('column_twice', { column: nameOf(keyAt.find((at, i) => keyAt.indexOf(at) < i)!) })
  if (stay.length <= keyAt.length) throw new ConfigTableRefused('nothing_left')
  const rows = table.rows.map((_, row) => stay.map((at) => judged.cell(row, at)))
  const problem = keyProblem(rows, keyAt.map((at) => stay.indexOf(at)))
  if (problem) throw new ConfigTableRefused(problem.problem === 'twice' ? 'key_not_unique' : 'key_empty', { rows: problem.rows.map((row) => table.rows[row]!.number) })
  let chars = 0
  for (const row of rows) for (const cell of row) chars += cell.length
  if (chars > L.tableChars) throw new ConfigTableRefused('too_large')
  return { live, content: { columns: stay.map(nameOf), key: keyAt.map(nameOf), rows }, leftOut: [...left].sort((a, b) => a - b).map(nameOf), kept: found.map(nameOf) }
}

interface ChoiceBody {
  file: { name: string; content: string }
  sheet?: string | undefined
  leaveOut?: readonly string[] | undefined
  keepReason?: string | undefined
  takenOn: string
  flags?: { environment?: string | undefined; live: readonly string[] } | undefined
}

/** The environments that customers use, checked against the file, with what else a list of flags needs. */
function liveOf(table: ReadTable, facts: CheckedFlags, body: ChoiceBody): string[] {
  if (facts.needsEnvironment && !body.flags?.environment) throw new ConfigTableRefused('flags_which_environment')
  const environments = [...new Set(table.rows.map((row) => row.cells[1]!))]
  const live = [...new Set((body.flags?.live ?? []).map((name) => sameName(environments, name.trim()) ?? name))]
  if (live.length === 0) throw new ConfigTableRefused('flags_live')
  const missing = live.find((name) => !environments.includes(name))
  if (missing !== undefined) throw new ConfigTableRefused('flags_live', { column: missing })
  // a flag that was changed after the export: the day of the export is not right
  const latest = table.rows.reduce((day, row) => (row.cells[3]! > day ? row.cells[3]! : day), '')
  if (latest > new Date(Date.parse(body.takenOn) + DAY_MS).toISOString().slice(0, 10)) throw new ConfigTableRefused('flags_since', { takenOn: latest })
  return live
}

/** Today where the day begins first: the person's day may be ahead of the server's. */
function checkDay(takenOn: string, now: Date, last: string | null): void {
  if (takenOn > new Date(now.getTime() + DAY_MS).toISOString().slice(0, 10)) throw new ConfigTableRefused('future', { takenOn })
  if (last !== null && takenOn < last) throw new ConfigTableRefused('older', { takenOn: last })
}

interface Written {
  table: TableRow
  sourcesChanged: number
}

async function write(tx: OrgTx, env: ConfigTablesEnv, actor: SpecsChangeActor, projectId: string, table: { id: string; version: number; kind: ConfigTableKind }, chosen: Chosen, body: { takenOn: string; keepReason?: string | undefined }, was: { content: TableContent; keepReason: string | null } | null, now: Date): Promise<Written> {
  const isFlags = table.kind === 'flags'
  const difference = was && (isFlags ? flagDifference(was.content, chosen.content) : differenceOf(was.content, chosen.content))
  const sameSince = isFlags ? await sameSinceOf(tx, table.id, was?.content ?? null, chosen.content, body.takenOn) : undefined
  const keepReason = chosen.kept.length > 0 ? (body.keepReason ?? was?.keepReason ?? null) : null
  await writeImport(tx, table.id, table.version, { ...chosen, sameSince, keepReason, takenOn: body.takenOn, userId: actor.userId }, difference, now)
  // also for a table that was taken off the project before: sources that name a cell of it are followed again
  const sourcesChanged = await followSources(tx, { id: table.id, takenOn: body.takenOn, version: table.version }, chosen.content, now)
  await recordSpecsEvent(tx, env.events, {
    projectId, verb: 'specs.config_table.imported', objectType: 'config_table', objectId: table.id, source: 'person', actorUserId: actor.userId, meta: actor.meta,
    data: { project_id: projectId, table_id: table.id, version: table.version, rows: chosen.content.rows.length, columns_left_out: chosen.leftOut.length, columns_kept_with_reason: chosen.kept.length, sources_changed: sourcesChanged },
  })
  if (sourcesChanged > 0) await tellOfChanges(tx, { events: env.events, ...(env.notifier ? { notifier: env.notifier } : {}), now: env.now }, { configTableId: table.id })
  return { table: (await findTable(tx, projectId, { id: table.id }))!, sourcesChanged }
}

const imported = async (tx: OrgTx, { table, sourcesChanged }: Written): Promise<ConfigTableImported> => ({ table: tableJson(table), import: (await importsOf(tx, table.id))[0]!, sourcesChanged })

/** The first import of a table, or of one that was taken off the project before. */
export async function create(tx: OrgTx, env: ConfigTablesEnv, actor: SpecsChangeActor, projectId: string, body: CreateConfigTableBody): Promise<ConfigTableImported> {
  const now = new Date(env.now())
  const system = body.system ?? null
  checkDay(body.takenOn, now, null)
  const kind = kindOf(body)
  const chosen = await choose(tx, body, kind === 'flags' ? { kind, environment: body.flags?.environment, now } : kind === 'jobs' ? { kind, before: undefined } : { kind }, kind === 'settings' ? body.key : OWN_KEY[kind], [])
  // one at a time in a project, so that the limit and the name hold
  await tx.named('specs.config_tables.create_lock')`select 1 from spec_projects where id = ${projectId} and org_id = ${tx.orgId} for no key update`
  const there = await findTable(tx, projectId, { name: body.name, system }, { removed: true, lock: true })
  if (there && !there.removedAt) throw conflict('name_taken', 'The project has a table of this name from this system already: import it again there.', { tableId: there.id })
  if ((await tablesOf(tx, projectId)).length >= L.perProject) {
    env.onLimit?.('config_tables_per_project')
    throw new ApiError('limit_reached', `A project has at most ${L.perProject} configuration tables.`, { details: { limit: 'config_tables_per_project', max: L.perProject } })
  }
  const table = { id: there?.id ?? Bun.randomUUIDv7(), version: (there?.version ?? 0) + 1, kind }
  if (there) {
    await tx.named('specs.config_tables.again')`
      update config_tables set name = ${body.name}, system = ${system}, kind = ${kind}, document_id = case when ${kind}::text = 'jobs' then document_id end, live_environments = ${textArray(chosen.live)}::text[], key_columns = (select array_agg(k order by n) from jsonb_array_elements_text(${JSON.stringify(chosen.content.key)}::text::jsonb) with ordinality x(k, n)), version = ${table.version}, removed_at = null, updated_at = ${now}
      where org_id = ${tx.orgId} and id = ${table.id}`
  } else {
    await tx.named('specs.config_tables.new')`
      insert into config_tables (id, org_id, project_id, name, system, kind, live_environments, key_columns, version, created_at, updated_at)
      values (${table.id}, ${tx.orgId}, ${projectId}, ${body.name}, ${system}, ${kind}, ${textArray(chosen.live)}::text[], (select array_agg(k order by n) from jsonb_array_elements_text(${JSON.stringify(chosen.content.key)}::text::jsonb) with ordinality x(k, n)), ${table.version}, ${now}, ${now})`
  }
  return imported(tx, await write(tx, env, actor, projectId, table, chosen, body, null, now))
}

/** Another export of a table: what is different is kept with it, and sources whose cell is become ones to check. */
export async function importAgain(tx: OrgTx, env: ConfigTablesEnv, actor: SpecsChangeActor, projectId: string, tableId: string, body: ImportConfigTableBody): Promise<ConfigTableImported> {
  const now = new Date(env.now())
  const there = await requireTable(tx, projectId, tableId, true)
  if (there.version !== body.version) throw conflict('changed_meanwhile', 'The table was imported again meanwhile: look at what it holds now first.', { version: there.version })
  checkDay(body.takenOn, now, there.takenOn)
  const { kind } = there
  const was = await contentOf(tx, there)
  const chosen = await choose(tx, body, kind === 'flags' ? { kind, environment: body.flags?.environment, now } : kind === 'jobs' ? { kind, before: was } : { kind }, there.key, there.kept)
  // its columns are called as they were first: another tool may write their names in another way
  const content = { ...chosen.content, key: there.key, columns: chosen.content.columns.map((name) => there.columns[columnAt(there.columns, name)] ?? name) }
  const table = { id: there.id, version: there.version + 1, kind: there.kind }
  await tx.named('specs.config_tables.next')`update config_tables set version = ${table.version}, live_environments = ${textArray(chosen.live)}::text[], updated_at = ${now} where org_id = ${tx.orgId} and id = ${there.id}`
  return imported(tx, await write(tx, env, actor, projectId, table, { ...chosen, content }, body, { content: was, keepReason: there.keepReason }, now))
}

/** Takes a table off the project with its rows. Sources that name a cell of it keep what they rest on. */
export async function remove(tx: OrgTx, env: ConfigTablesEnv, actor: SpecsChangeActor, projectId: string, tableId: string): Promise<void> {
  const table = await requireTable(tx, projectId, tableId, true)
  const [used] = await tx.named('specs.config_tables.used')`select 1 from requirement_source_config_rows where org_id = ${tx.orgId} and table_id = ${tableId} limit 1`
  if (used) {
    const now = new Date(env.now())
    await tx.named('specs.config_tables.off')`update config_tables set removed_at = ${now}, updated_at = ${now} where org_id = ${tx.orgId} and id = ${tableId}`
    await tx.named('specs.config_tables.off_rows')`delete from config_table_rows where org_id = ${tx.orgId} and table_id = ${tableId}`
    await tx.named('specs.config_tables.off_changes')`update config_table_versions set changes = null where org_id = ${tx.orgId} and table_id = ${tableId} and changes is not null`
  } else await tx.named('specs.config_tables.delete')`delete from config_tables where org_id = ${tx.orgId} and id = ${tableId}`
  await recordSpecsEvent(tx, env.events, {
    projectId, verb: 'specs.config_table.removed', objectType: 'config_table', objectId: tableId, source: 'person', actorUserId: actor.userId, meta: actor.meta,
    data: { project_id: projectId, table_id: tableId, sources: table.sources },
    objectName: table.name,
  })
}

export async function list(tx: OrgTx, projectId: string): Promise<ConfigTable[]> {
  return (await tablesOf(tx, projectId)).map(tableJson)
}

export async function detail(tx: OrgTx, projectId: string, tableId: string, { search, offset }: { search: string; offset: number }): Promise<Omit<ConfigTableDetail, 'allowed'>> {
  const table = await requireTable(tx, projectId, tableId)
  return { table: tableJson(table), ...(await rowsPage(tx, table, search, offset, L.page)), imports: await importsOf(tx, tableId) }
}

// ── naming a cell ────────────────────────────────────────────────────────────

type Refused = { refused: Extract<RequirementSourceProblem, `config_${string}`> }

/** The cell that a person chose for a source. */
export async function chosenCell(tx: OrgTx, projectId: string, target: { tableId: string; key: readonly string[]; column: string }): Promise<{ cell: NamedCell } | Refused> {
  const table = await findTable(tx, projectId, { id: target.tableId })
  if (!table) return { refused: 'config_table_not_found' }
  if (columnAt(table.columns, target.column) < 0) return { refused: 'config_column_not_found' }
  const cells = target.key.length === table.key.length ? rowOf(await contentOf(tx, table), table.key.map((column, i) => ({ column, value: target.key[i]! }))) : null
  return cells ? { cell: cellOf(table, cells, target.column) } : { refused: 'config_row_not_found' }
}

/** A cell as an agent names it: the table by its name, the row by values that only it has, and the value it read there. */
export interface CellByName {
  table: string
  system?: string | undefined
  row: ReadonlyArray<{ column: string; value: string }>
  column: string
  value: string
}

/** The cell in the rows of the table it names. */
export function cellIn(table: TableRow, rows: string[][], named: CellByName): { cell: NamedCell } | Refused {
  if (columnAt(table.columns, named.column.trim()) < 0) return { refused: 'config_column_not_found' }
  const cells = rowOf({ columns: table.columns, rows }, named.row.map((r) => ({ column: r.column.trim(), value: r.value.trim() })))
  if (!cells) return { refused: 'config_row_not_found' }
  const cell = cellOf(table, cells, named.column.trim())
  return cell.value === named.value.trim() ? { cell } : { refused: 'config_value_differs' }
}

export async function namedCell(tx: OrgTx, projectId: string, named: CellByName): Promise<{ cell: NamedCell } | Refused> {
  const found = tablesNamed(await tablesOf(tx, projectId), named.table, named.system)
  return found.length === 1 ? cellIn(found[0]!, (await contentOf(tx, found[0]!)).rows, named) : { refused: 'config_table_not_found' }
}
