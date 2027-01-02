/**
 * DRF-2 (#2447): where the company counts today, as far as this person may look (docs/cloud/company-map-drafts.md).
 *
 * - **Views**: those that they may ask, by the text that the catalogue has. A view that reads something which is not open for them says only that, and never what it is.
 * - **Procedures**: their text, where the account may read it, and never by running one. Of one that reads a table which is not open for them nothing is said, not even that it is there.
 * - **Kept answers** of Cowork that they may open.
 * - **Questions** that were asked again and again: everybody's for whoever looks after the databases, and else their own. Who asked them, and in which words, goes nowhere.
 *
 * All of it is text that is read. Nothing of it is asked here.
 */
import { init, Parser } from '@guanmingchiu/sqlparser-ts'
import type { CountingPlace } from '@nexgile/agent-ontology/drafting/numbers'
import type { DraftSource } from '@nexgile/agent-ontology/drafting'
import { isTangled, placeOf, SqlFailed, tableKey, type TableDescription } from '@nexgile/agent-ontology/from-sql'
import type { WrittenDay } from '@nexgile/agent-spec/schema'
import { countedIn, numbersIn, type Query, queryIn, type QueryTable, type Tables } from '@nexgile/agent-ontology/from-queries'
import type { OrgTx } from '@nexgile/db'
import { type SystemKind, WRITING } from '../../../data-connections/statement/systems.ts'
import { isOpenFor } from '../../../data-connections/store.ts'
import { textArray } from '../../../modules/directory/store.ts'
import { askerOf, type Viewer } from '../../access.ts'
import type { HowItCounts } from '../../across/source.ts'

/** Of one source: the newest kept answers, and the newest questions in which one is looked for that came again. */
const MOST_ANSWERS = 100
const MOST_QUESTIONS = 1_000
/** Different ones of them. */
const MOST_STATEMENTS = 300
const MOST_LETTERS = 200_000

export type SourceOfNumbers = Pick<DraftSource, 'tables' | 'connection' | 'name'> & { connectionId: string; counts: HowItCounts }

let ready: Promise<unknown> | null = null
/** Null: nobody here can read it. A statement that does more than read is none either. */
export async function readQuery(system: SystemKind, text: string): Promise<Query | null> {
  await (ready ??= init())
  return queryOf(system, text)
}
function queryOf(system: SystemKind, text: string): Query | null {
  const tree = treeOf(system, text)
  return tree === null ? null : queryIn(tree)
}
function treeOf(system: SystemKind, text: string): unknown {
  if (text.length > MOST_LETTERS || isTangled(text)) return null
  try {
    const statements = JSON.parse(Parser.parseToJson(text.trim().replace(/;\s*$/, ''), WRITING[system].dialect)) as unknown[]
    return statements.length === 1 ? statements[0] : null
  } catch { return null }
}

/** The views of a source, and what stands behind a name in one of its queries, for this person. Each text is read once. */
export interface ReadViews {
  views: { table: TableDescription; place: CountingPlace }[]
  tables(inMap?: (place: string) => TableInMap | null): Tables
}
/** What the map says of a table: the columns that make its rows different, and those with days that the system keeps as digits. */
export interface TableInMap { keys: readonly string[] | null; days: ReadonlyMap<string, WrittenDay> }
/** After so many of them others get their turn: a data warehouse has thousands of views. */
const IN_ONE_GO = 20
export async function readViews({ tables, connection, counts }: SourceOfNumbers): Promise<ReadViews> {
  await (ready ??= init())
  const queries = new Map<string, Query | null>()
  const views: ReadViews['views'] = []
  for (const table of tables) {
    if (table.kind !== 'view') continue
    if (views.length % IN_ONE_GO === IN_ONE_GO - 1) await new Promise((go) => setImmediate(go))
    const definition = counts.views.get(tableKey(table)) ?? null
    const query = definition === null ? null : queryOf(counts.system, definition)
    queries.set(tableKey(table), query)
    views.push({ table, place: { id: `view ${placeOf(table)}`, kind: 'view', connection, name: placeOf(table), query, ...(query === null && { why: { code: definition === null ? 'text_closed' : 'not_readable' } }) } })
  }
  return { views, tables: (inMap = () => null) => tablesIn(tables, counts.schema, queries, inMap) }
}

function tablesIn(tables: readonly TableDescription[], usual: string | null, queries: ReadonlyMap<string, Query | null>, inMap: (place: string) => TableInMap | null): Tables {
  const named = (text: string, isExact: boolean) => (other: string): boolean => (isExact ? other === text : other.toLowerCase() === text.toLowerCase())
  const described = new Map<string, QueryTable>()
  const describedAs = (table: TableDescription): QueryTable => {
    const key = tableKey(table)
    const before = described.get(key)
    if (before) return before
    const known = inMap(placeOf(table))
    const now: QueryTable = {
      id: placeOf(table), keys: [known?.keys ?? table.primaryKey ?? [], ...table.uniqueKeys].filter((one) => one.length > 0),
      columns: new Map(table.columns.map(({ name, kind, nullable }) => { const written = known?.days.get(name); return [name, { kind, canBeMissing: nullable, ...(written && { written }) }] })),
    }
    described.set(key, now)
    return now
  }
  const byName = Map.groupBy(tables, ({ name }) => name.toLowerCase())
  const tablesHere: Tables = (name) => {
    const [last, schema] = [name.at(-1)?.text ?? '', name.at(-2)?.text ?? null]
    const of = (isExact: boolean) => {
      const same = (byName.get(last.toLowerCase()) ?? []).filter((table) => named(last, isExact)(table.name) && (schema === null || named(schema, isExact)(table.schema)))
      return same.length > 1 && schema === null ? same.filter((table) => table.schema === usual) : same
    }
    const [exact, loose] = [of(true), of(false)]
    const table = exact.length === 1 ? exact[0] : loose.length === 1 ? loose[0] : undefined
    if (!table) return { is: 'closed' }
    const query = queries.get(tableKey(table))
    return query ? { is: 'query', id: placeOf(table), query, tables: tablesHere } : { is: 'table', table: describedAs(table) }
  }
  return tablesHere
}

/** Views that only count, such as the turnover of each month. They are places of numbers, and no things of the company. */
export async function viewsThatCount(source: SourceOfNumbers): Promise<Set<string>> {
  const { views, tables } = await readViews(source)
  const known = tables()
  return new Set(views.flatMap(({ place: { name, query } }) => {
    const columns = query === null ? [] : numbersIn(query, known).columns
    return columns.length > 0 && columns.every(({ is }) => is === 'number' || is === 'group') && columns.some(({ is }) => is === 'number') ? [name!] : []
  }))
}

/** What its procedures count. Null: the source does not say now how they are made. */
export async function readProcedures({ connection, counts }: SourceOfNumbers, known: Tables): Promise<CountingPlace[] | null> {
  await (ready ??= init())
  const places: CountingPlace[] = []
  const routines = await counts.procedures().catch((error: unknown) => { if (error instanceof SqlFailed) return null; throw error })
  if (routines === null) return null
  for (const [at, { schema, name, ...routine }] of routines.entries()) {
    if (at % IN_ONE_GO === IN_ONE_GO - 1) await new Promise((go) => setImmediate(go))
    const queries = countedIn(routine, (text) => treeOf(counts.system, text)).filter((query) => !isClosed(query, known))
    for (const [nth, query] of queries.entries()) places.push({ id: `procedure ${schema}.${name}${nth === 0 ? '' : ` ${nth + 1}`}`, kind: 'procedure', connection, name: `${schema}.${name}`, query })
  }
  return places
}
/** It reads something that is not open for this person. */
function isClosed(query: Query, known: Tables): boolean {
  const { refused, columns } = numbersIn(query, known)
  return refused?.code === 'closed_column' || columns.some((one) => one.is === 'left' && one.why.code === 'closed_column')
}

interface Written { id: string; statement: string }
/** Kept answers of this source, the newest first. */
export async function answersOf(tx: OrgTx, viewer: Viewer, { connectionId }: Pick<SourceOfNumbers, 'connectionId'>): Promise<Written[]> {
  const rows = await tx.named('company_map.draft_kept_answers')<Written>`
    select p.id, p.statement from data_pages p join data_connections c on c.org_id = p.org_id and c.id = p.connection_id
    where p.org_id = ${tx.orgId} and p.connection_id = ${connectionId} and ${isOpenFor(tx, askerOf(viewer))} order by p.created_at desc, p.id limit ${MOST_ANSWERS}`
  return rows.map((row) => ({ ...row }))
}

/** Which of these kept answers this person may open. */
export async function openAnswers(tx: OrgTx, viewer: Viewer, ids: readonly string[]): Promise<Set<string>> {
  if (ids.length === 0) return new Set()
  const rows = await tx.named('company_map.draft_open_answers')<{ id: string }>`
    select p.id from data_pages p join data_connections c on c.org_id = p.org_id and c.id = p.connection_id where p.org_id = ${tx.orgId} and p.id = any(${textArray(ids)}::uuid[]) and ${isOpenFor(tx, askerOf(viewer))}`
  return new Set(rows.map(({ id }) => id))
}

/**
 * What people asked in a chat of Cowork and got an answer to, each statement once, with how often it was asked. Whoever does not look after the databases gets their own alone, as on the page with
 * the questions. What programs ask has no chat and is not here: a number that nobody needs would become one that is asked often.
 */
export async function questionsOf(tx: OrgTx, viewer: Viewer, { connectionId }: Pick<SourceOfNumbers, 'connectionId'>): Promise<Array<{ statement: string; times: number }>> {
  const asker = askerOf(viewer)
  const rows = await tx.named('company_map.draft_often_asked')<{ statement: string; times: number }>`
    select n.statement, count(*)::int as times from (
      select q.statement from data_questions q join data_connections c on c.org_id = q.org_id and c.id = q.connection_id
      where q.org_id = ${tx.orgId} and q.connection_id = ${connectionId} and ${isOpenFor(tx, asker)} and q.state = 'ok' and q.across_id is null and coalesce(q.workspace_id::text, q.session_id, q.chat_id) is not null
        and (${asker.manages} or q.user_id = ${asker.userId}::uuid) order by q.asked_at desc limit ${MOST_QUESTIONS}) n
    group by n.statement order by 2 desc, 1 limit ${MOST_STATEMENTS}`
  return rows.map((row) => ({ ...row }))
}
