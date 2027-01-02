/**
 * The tables of a package (`tables/<id>.csv`), for a read with `question` whose connection is of the kind `tables`. They came with the release and are
 * signed with it, so there is no address, no account and no database here: each question is worked out over the rows of the file, in a process of its own.
 * What stands in them is a text from outside all the same: it passes the checks of the content like every other answer, and gives no right.
 * (docs/agents/questions.md, "Tables from files")
 */
import type { TableDescription } from '@nexgile/agent-ontology/from-sql'
import { KnownReaches, NotWritten, QUESTION_SQL, type QuestionTable, writeQuestion } from '@nexgile/agent-ontology/questions'
import { everyTableOf, TooManyLines } from '@nexgile/agent-spec/asked'
import { columnTypeOf } from '@nexgile/agent-spec/own-tables'
import { nameOfPart, type AgentPackage } from '@nexgile/agent-spec/schema'
import type { AskedDatabase, ToolConnector, ToolOutcome } from '../../contracts/index.ts'
import { askTables, type FileTable, type ReadsGivenTables, titleOf } from '../../own-tables/index.ts'
import { CallFailure, outcomeOf } from '../failure.ts'
import { fitted, outputSchemaOf } from '../output.ts'
import { questionAnswer, smallerWords } from '../question-answer.ts'
import { endingIn } from '../sql/asked.ts'
import { type AskedOperation, type AskedTable, isAskedOperation, keysInWords } from '../sql/operation.ts'

export const OWN_TABLES = 'tables'
const FROM_PACKAGE = 'These rows came as a file with the agent. They are as fresh as that file, and no live system was asked.'
/** So many rows go on at once to whoever puts the rows of several sources together. */
const PIECE_ROWS = 2_000
const fromFile = (title: string): string => `These rows stand in the file ${title} that you have added.`

export function createOwnTables({ tables }: Pick<AgentPackage, 'tables'>, { now = () => new Date(), ask = askTables, given = null }: { now?: () => Date; ask?: typeof askTables; given?: ReadsGivenTables | null } = {}): ToolConnector {
  const reaches = new KnownReaches(now)
  const filesOf = (table: string): string[] => {
    const files: string[] = []
    for (let part = 1; Object.hasOwn(tables, nameOfPart(table, part)); part++) files.push(tables[nameOfPart(table, part)]!)
    if (files.length === 0) throw new CallFailure('refused', 'map_outdated', `There is no table "${table}" in this package.`)
    return files
  }

  /** About: a text in a row can have lines of its own. */
  const rowsIn = (table: string): number | null => {
    if (!Object.hasOwn(tables, nameOfPart(table, 1))) return null
    return filesOf(table).reduce((sum, file) => { let lines = 0; for (let at = file.indexOf('\n'); at >= 0; at = file.indexOf('\n', at + 1)) lines++; return sum + lines }, 0)
  }

  /** The files of the case are looked up once more by the person who asks, so nothing but the place of a file goes along with a question. */
  async function rowsOf(areaId: string, operation: AskedOperation, signal: AbortSignal): Promise<{ tables: FileTable[]; notes: string[] }> {
    const { asker, tables } = operation
    const notes = new Set<string>()
    const rows: FileTable[] = []
    for (const { id, place, fields, zone, seen, given: at } of tables) {
      const table = { id, fields, zone: zone ?? 'UTC', seen: seen.where }
      if (!at) {
        rows.push({ ...table, files: filesOf(place) })
        notes.add(FROM_PACKAGE)
        continue
      }
      const all = await given?.givenTables({ areaId, caseId: at.caseId, personId: asker.id, timeZone: table.zone }, signal)
      const found = all?.tables.find((one) => one.place.file === at.file && one.place.sheet === at.sheet)
      if (!found) throw new CallFailure('refused', 'map_outdated', 'The file with this table is not there any more. It has to be added again.')
      rows.push({ ...table, files: [found.csv] })
      notes.add(fromFile(titleOf(found)))
    }
    return { tables: rows, notes: [...notes] }
  }

  async function answered(areaId: string, operation: AskedOperation, signal: AbortSignal): Promise<Awaited<ReturnType<typeof askTables>> & { ok: true; from: string[] }> {
    const { asks, asker, part } = operation
    const { tables: asked, notes } = await rowsOf(areaId, operation, signal)
    const answer = await ask({ asks, asker, tables: asked, among: part?.among ?? null }, signal)
    if (answer.ok) {
      const upTo = await endingIn(operation, reaches, async (small) => {
        const found = await ask({ asks: small, asker, tables: asked.filter(({ id }) => small.tables.some((one) => one.id === id)), among: null }, signal)
        if (!found.ok) throw new CallFailure('refused', found.why, 'This file does not say it.')
        return found.lines
      }, true)
      return { ...answer, from: [...notes, ...upTo] }
    }
    if (answer.why === 'broken_table') throw new CallFailure('refused', 'map_outdated', `The table of "${answer.table}" is not as the business map describes it, so nobody can ask about it now.`)
    if (answer.why === 'no_room') throw new CallFailure('not_known', 'no_room', 'The Runtime has no memory left for this question at the moment.')
    throw new CallFailure('refused', 'too_expensive', `This question takes more time or memory than one may have here.${part ? '' : ` ${smallerWords(asks)}`}`)
  }

  return {
    kind: OWN_TABLES,
    async read(call, outer) {
      const schema = outputSchemaOf(call.outputSchema)
      const signal = AbortSignal.any([AbortSignal.timeout(call.timeoutMs), ...(outer ? [outer] : [])])
      let asked: AskedDatabase | null = null
      const said = (outcome: ToolOutcome): ToolOutcome => ({ ...outcome, ...(asked && { asked }) })
      let isAsked = false
      try {
        if (!isAskedOperation(call.operation)) throw new CallFailure('refused', 'bad_read', 'The tables of a package answer questions, and this read asks none.')
        const operation = call.operation as unknown as AskedOperation
        const { asks, part } = operation
        asked = asQuery(operation)
        const [at, from] = [now(), performance.now()]
        isAsked = true
        const { lines, more, next, from: files } = await answered(call.areaId, operation, signal)
        if (part && more && !part.isFirstRows) throw new CallFailure('refused', 'too_many_rows', `One question gives up to ${asks.limit.toLocaleString('en-US')} rows, and there are more.`)
        if (part) for (let at = 0; at < lines.length; at += PIECE_ROWS) await call.rowsInto!.take(lines.slice(at, at + PIECE_ROWS))
        const answer = part ? null : questionAnswer(asks, lines, more, next)
        return said({
          kind: 'done', at: at.toISOString(), version: null, output: answer && fitted(schema, answer.output, 'these tables'), more: answer?.more ?? more, notes: [...asks.notes, ...files],
          used: { statedBytes: null, readBytes: null, ms: Math.round(performance.now() - from) },
        })
      } catch (error) {
        if (error instanceof CallFailure) return said(outcomeOf(error, 'read'))
        if (error instanceof TooManyLines) return said({ kind: 'refused', code: 'too_many_rows', message: error.message })
        if (outer?.aborted) return said({ kind: 'not_known', code: 'canceled', message: 'The question was ended.' })
        if (isAsked && signal.aborted) {
          const { asks, part } = call.operation as unknown as AskedOperation
          return said({ kind: 'not_known', code: 'timeout', message: `The question took too long.${part ? '' : ` ${smallerWords(asks)}`}` })
        }
        throw error
      }
    },
    forParts({ tables: asked }) {
      // the files are there, and each question goes through all of their rows
      const rows = new Map((asked as unknown as readonly AskedTable[]).map(({ id, place, given: at }) => [id, at ? null : rowsIn(place)]))
      return Promise.resolve({ mostKeys: Infinity, readsWhole: true, anyCapitals: false, canChoose: true, rows })
    },
    write() {
      return Promise.resolve({ kind: 'refused', code: 'read_only', message: 'The tables of a package are only read.' })
    },
  }
}

/** The question as a query, for whoever wants to see what was asked. No database runs it: the rows of the file are gone through one by one. */
function asQuery({ asks, tables, asker, part }: AskedOperation): AskedDatabase {
  const sql = QUESTION_SQL.postgresql
  const byAlias = new Map(everyTableOf(asks).map(({ as, id }): [string, QuestionTable] => {
    const table = tables.find((one) => one.id === id)!
    return [as, { alias: as, fields: table.fields, table: described(table), clocks: { from: 'UTC', to: table.zone ?? 'UTC' }, seen: table.seen.where }]
  }))
  try {
    const { parts, values } = writeQuestion(sql, asks, byAlias, { today: asks.today, person: asker })
    return { system: OWN_TABLES, sql: `${parts.map((one) => (typeof one === 'number' ? sql.place(one + 1) : one)).join('')}${part?.among ? `\n${keysInWords(part.among)}` : ''}`, values, mostBytes: null }
  } catch (error) {
    if (error instanceof NotWritten) throw new CallFailure('refused', 'bad_query', `This cannot be asked. ${error.message}`)
    throw error
  }
}

const KINDS = { text: 'text', whole: 'integer', decimal: 'decimal', date: 'date', time: 'moment', boolean: 'boolean' } as const

const described = ({ place, fields }: AskedTable): TableDescription => ({
  schema: OWN_TABLES, name: place, kind: 'table', primaryKey: null, uniqueKeys: [], foreignKeys: [], rows: { count: null, how: 'unknown' }, readable: true,
  columns: Object.entries(fields).flatMap(([name, field]) => {
    const kind = columnTypeOf(field)
    return kind === null ? [] : [{ name: field.column ?? name, kind: KINDS[kind], type: kind === 'time' ? 'timestamptz' : KINDS[kind], nullable: true }]
  }),
})
