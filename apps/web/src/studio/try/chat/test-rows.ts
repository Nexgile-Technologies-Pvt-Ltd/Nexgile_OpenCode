/**
 * The rows in a test out of a conversation (DAT-6, docs/agents/tests.md, "The rows that have to come back"): those that a question has to give, and those that
 * the tables of a database hold in the test when somebody makes them up.
 */
import type { TFunction } from 'i18next'
import { columnsFor } from '@nexgile/agent-spec/asked'
import { rowProblemWords } from '@nexgile/agent-spec/check'
import type { PackageModel } from '@nexgile/agent-spec/files'
import { problemsOfRows, textOfRows, typedMadeUp, typedRowsBack, type TypedRows } from '@nexgile/agent-spec/own-tables'
import { connectionsOfRead, PACKAGE_LIMITS, type MadeUpRows, type RowsBack } from '@nexgile/agent-spec/schema'
import type { TryTool } from '@nexgile/agent-spec/studio-link'
import { headOf } from '@nexgile/ui/figures'
import { formatNumber } from '../../../format'
import { asksTables, tableIn } from '../TableOfTool'

/** `text`: one line for each row, as in a spreadsheet. */
export interface RowsWanted { isWanted: boolean; inOrder: boolean; text: string }
export const NO_ROWS: RowsWanted = { isWanted: false, inOrder: false, text: '' }
/** The text for each business object of a database, by its connection. A database that is missing here gives what it answered. */
export type MadeUpTexts = ReadonlyMap<string, ReadonlyMap<string, string>>
export const NOTHING_MADE_UP: MadeUpTexts = new Map()

/** Nobody reads through more of them before they say that this is what has to come back. */
const MOST_PROPOSED = 50

/** The question on which an answer rests: the last one that gave its rows. */
export const questionIn = (model: Pick<PackageModel, 'reads'>, tools: readonly TryTool[]): TryTool | undefined => tools.findLast((tool) => tool.state === 'done' && tableIn(model, tool) !== null)
const queryOf = ({ input }: TryTool): string => {
  const asked = 'value' in input && typeof input.value === 'object' && input.value !== null ? (input.value as Record<string, unknown>).query : undefined
  return typeof asked === 'string' ? asked : ''
}

export function proposedRows(model: Pick<PackageModel, 'reads'>, tools: readonly TryTool[]): RowsWanted {
  const tool = questionIn(model, tools)
  const answer = tool && tableIn(model, tool)
  if (!tool || !answer) return NO_ROWS
  const { rows, more } = answer
  return { isWanted: rows.length <= MOST_PROPOSED && more !== true, inOrder: rows.length > 1 && /\border\s+by\b/i.test(queryOf(tool)), text: textOfRows(rows.slice(0, PACKAGE_LIMITS.testRows)) }
}
/** Whether the test works this question out again: over tables that came as files, or over rows that it makes up, in each of its sources. A database that is not asked gives its old answer to any query, which shows nothing. */
export const isWorkedOut = ({ reads, connections }: Pick<PackageModel, 'reads' | 'connections'>, tools: readonly TryTool[], madeUp: MadeUpTexts): boolean => {
  const tool = questionIn({ reads }, tools)
  if (!tool) return false
  return connectionsOfRead(reads[tool.id]!).every((connection) => madeUp.has(connection) || connections?.connections[connection]?.kind === 'tables')
}
/** `Country, Turnover (EUR)` */
export const headsOf = (model: Pick<PackageModel, 'reads'>, tools: readonly TryTool[]): string[] => {
  const tool = questionIn(model, tools)
  return ((tool && tableIn(model, tool))?.columns ?? []).map(headOf)
}

export interface AskedTable { id: string; title: string; columns: string[] }
export interface AskedDatabase { connection: string; title: string; tables: AskedTable[] }

/** The databases that the agent asked in its own words, each with the tables that stood in the questions. A table that came as a file is there in every test. */
export function databasesOf(model: PackageModel, tools: readonly TryTool[]): AskedDatabase[] {
  const found = new Map<string, Map<string, Set<string>>>()
  for (const tool of tools) {
    if (!asksTables(model, tool) || !tool.query || tool.state !== 'done') continue
    const databases = new Set(connectionsOfRead(model.reads[tool.id]!).filter((name) => model.connections?.connections[name]?.kind === 'sql'))
    const { tables, numbers } = tool.query
    for (const id of tables) {
      const connection = Object.hasOwn(model.objects, id) ? model.objects[id]!.questions?.connection : undefined
      if (connection === undefined || !databases.has(connection)) continue
      const of = found.get(connection) ?? new Map<string, Set<string>>()
      found.set(connection, of.set(id, new Set([...(of.get(id) ?? []), ...columnsFor(model, id, { query: queryOf(tool), numbers, tables })])))
    }
  }
  return [...found].map(([connection, tables]) => ({
    connection, title: model.connections!.connections[connection]!.title ?? connection,
    tables: [...tables].map(([id, columns]) => ({ id, title: model.objects[id]!.title, columns: Object.keys(model.objects[id]!.fields).filter((name) => columns.has(name)) })),
  }))
}
/** Only the names of the columns: somebody writes the rows below them. */
export const emptyRows = ({ tables }: AskedDatabase): ReadonlyMap<string, string> => new Map(tables.map(({ id, columns }) => [id, `${textOfRows([columns])}\n`]))

const lineWords = (t: TFunction, { line, why }: Extract<TypedRows<unknown>, { ok: false }>): string => t(`studio.try.chat.test.rows.${why}`, { line: formatNumber(line) })

/** What cannot be read of the rows that have to come back. */
export function problemOfWanted(t: TFunction, { isWanted, text }: RowsWanted): string | null {
  if (!isWanted) return null
  const typed = typedRowsBack(text)
  return !typed.ok ? lineWords(t, typed) : typed.rows.length > PACKAGE_LIMITS.testRows ? t('studio.try.chat.test.rows.most', { number: formatNumber(PACKAGE_LIMITS.testRows) }) : null
}
/** What does not fit of the rows for a table, the first of it. */
export function problemOfMadeUp(t: TFunction, { objects }: Pick<PackageModel, 'objects'>, id: string, text: string): string | null {
  const typed = typedMadeUp(text)
  if (!typed.ok) return lineWords(t, typed)
  if (typed.rows.length > PACKAGE_LIMITS.testRows) return t('studio.try.chat.test.rows.most', { number: formatNumber(PACKAGE_LIMITS.testRows) })
  const [problem] = problemsOfRows(objects[id]!, typed.rows)
  return problem ? t('studio.try.chat.test.rows.inRow', { row: formatNumber(problem.row + 1), message: rowProblemWords(objects[id]!, problem) }) : null
}

export const wantedRows = ({ isWanted, text }: RowsWanted): RowsBack | undefined => {
  const typed = isWanted ? typedRowsBack(text) : null
  return typed?.ok ? typed.rows : undefined
}
/** What stands in `start` of the test. */
export const madeUpStart = (texts: MadeUpTexts): Array<[connection: string, rows: MadeUpRows]> =>
  [...texts].map(([connection, tables]) => [connection, Object.fromEntries([...tables].map(([id, text]) => { const typed = typedMadeUp(text); return [id, typed.ok ? typed.rows : []] }))])
