/**
 * How a source is asked for the records that documents name (USE-11, #2475). Each question is one to this source alone, with the rows that this person may see and
 * over the columns that agents may use. Whoever calls says how it goes out (`AskRows`): in a run over the gateway, with a line in its record.
 *
 * - A record that is not there and one that this person may not see give the same answer: none.
 * - Rows go through here and stay nowhere.
 */
import { type Askable, checkQuestion, openColumns } from '@nexgile/agent-spec/asked'
import type { Expr } from '@nexgile/agent-spec/expr'
import { commonKeyMaker } from '@nexgile/agent-spec/key-rules'
import { askedFor, FIELDS, type ListRow, namesMeant } from '@nexgile/data-across/match'
import { inList, listOf } from '@nexgile/data-across/plan'
import type { RowsInto, ToolOutcome } from '../contracts/index.ts'
import type { AskedOperation, AskedPart } from '../gateway/of-documents.ts'
import { shownOf } from './around.ts'
import { headOf, type RecordSource } from './source.ts'

/** One question to a source, whose rows go to `into`. */
export type AskRows = (source: RecordSource, operation: AskedOperation, into: RowsInto, signal: AbortSignal) => Promise<Pick<ToolOutcome, 'kind'> & { code?: string; message?: string }>

export interface RecordDoorParts {
  asker: AskedOperation['asker']
  /** What this person may ask of the object of a source today. Null: nobody may, the map has an entry for it that is not in use. */
  askableOf(source: RecordSource): Promise<Askable | null>
  today(zone: string | null): string
  ask: AskRows
}

/** A record as its source has it now, for this person. */
export interface RecordNow {
  /** As the source writes its key. Null: agents may not say it. */
  key: string | null
  name: string | null
  /** Where it is, for a person who has to say which one of several is meant. */
  town: string | null
  /** The common keys by which it is known: its own one first, and then those that it had before. */
  keys: string[]
}
/** Some rows of a source as they stand there, for a page. */
export interface RowsNow {
  /** In the order of the object. */
  fields: string[]
  rows: Row[]
  hasMore: boolean
}
/** `away`: the source gave no answer, for a reason of its own. `many`: there are more rows than one may read here. */
export interface NoRecords { why: 'away' | 'many'; code: string }
export const isNone = (found: object): found is NoRecords => 'why' in found

const MOST_BYTES = 1024 * 1024
export const MOST_BYTES_OF_LIST = 128 * 1024 * 1024
/** So many are named when what somebody has typed fits several. */
export const MOST_FOUND = 5
const MOST_ROWS = 50
/** A customer who was joined with another one, and that one with a third. */
const MOST_MOVES = 4

export type Row = Array<string | null>

export class RecordDoor {
  constructor(private readonly parts: RecordDoorParts) {}

  /** The records of these common keys, by the key that was asked. One that got another number is the one that it is now. */
  async seen(source: RecordSource, keys: readonly string[], signal: AbortSignal): Promise<Map<string, RecordNow> | NoRecords> {
    const found = new Map<string, RecordNow>()
    if (keys.length === 0) return found
    const columns = columnsOf(source)
    const key = keyOf(source)
    const rows = new Map<string, Row>()
    const moved = new Map<string, string>()
    let next = [...new Set(keys)]
    for (let step = 0; next.length > 0 && step <= MOST_MOVES; step++) {
      const got = await this.rows(source, columns, { among: { columns: [inList(source.key)], rule: source.rule, keys: next }, isFirstRows: false }, null, next.length * 10 + MOST_ROWS, signal)
      if (isNone(got)) return got
      const asked = new Set(next)
      for (const row of got) {
        const own = key(row[0])
        if (own === null || !asked.has(own)) continue
        rows.set(own, earlier(source, rows.get(own), row))
      }
      next = []
      for (const one of asked) {
        const to = source.moved === null ? null : key(rows.get(one)?.[1])
        if (to === null || to === one) continue
        moved.set(one, to)
        if (!rows.has(to)) next.push(to)
      }
    }
    for (const asked of new Set(keys)) {
      const way = [asked]
      for (let to = moved.get(asked); to !== undefined && !way.includes(to); to = moved.get(to)) way.push(to)
      const row = rows.get(way.at(-1)!)
      if (row) found.set(asked, recordOf(source, row, [...way].reverse()))
    }
    return found
  }

  /** What somebody means with a number or a name. `hasMore`: others fit, too. `isWhole`: a name counts only with all of its words, and not when a part of it was said. */
  async find(source: RecordSource, said: string, signal: AbortSignal, { isWhole = false }: { isWhole?: boolean } = {}): Promise<{ records: RecordNow[]; hasMore: boolean } | NoRecords> {
    const { keys, words } = askedFor(said, headOf(source))
    const byKey = await this.seen(source, keys, signal)
    if (isNone(byKey)) return byKey
    if (byKey.size > 0) return this.withOlder(source, different([...byKey.values()]), signal)
    if (words.length === 0 || source.names.length === 0) return { records: [], hasMore: false }
    for (const some of words.length === 1 || isWhole ? [words] : [words, words.slice(0, 1)]) {
      const rows = await this.named(source, some, signal)
      if (isNone(rows)) return rows
      const of = rows.map((row) => wordsIn(source, row, source.names))
      const { same, like } = namesMeant(said, of)
      // a name with all of its words is one that is meant, also when somebody has left out the half of it
      const places = same.length > 0 || isWhole ? same : some === words ? rows.map((_, at) => at) : like
      if (places.length === 0) continue
      const key = keyOf(source)
      const own = [...new Set(places.flatMap((at) => key(rows[at]![0]) ?? []))]
      const found = await this.seen(source, own.slice(0, MOST_FOUND + 1), signal)
      if (isNone(found)) return found
      return this.withOlder(source, different([...found.values()]), signal)
    }
    return { records: [], hasMore: false }
  }

  /** The rows that have one of these common keys, in the fields that agents may show. Of a record that got another number the one that counts, and of several rows that are one the first. */
  async rowsOf(source: RecordSource, keys: readonly string[], most: number, signal: AbortSignal): Promise<RowsNow | NoRecords> {
    const fields = shownOf(source.table)
    const { moved, firstBy } = source
    const columns = [...new Set([source.key, ...[moved, firstBy].filter((one) => one !== null), ...fields])]
    const got = await this.rows(source, columns, { among: { columns: [inList(source.key)], rule: source.rule, keys: [...new Set(keys)] }, isFirstRows: true }, source.only ?? null, most + 1, signal)
    if (isNone(got)) return got
    const [key, asked] = [keyOf(source), new Set(keys)]
    const at = (row: Row, column: string | null): string | null => (column === null ? null : (row[columns.indexOf(column)] ?? null))
    const own = got.filter((row) => { const one = key(row[0]); return one !== null && asked.has(one) })
    const counts = own.some((row) => at(row, moved) === null) ? own.filter((row) => at(row, moved) === null) : own
    const first = firstBy === null ? counts : counts.toSorted((a, b) => { const [one, other] = [at(a, firstBy), at(b, firstBy)]; return one === other ? 0 : one === null || (other !== null && other < one) ? 1 : -1 }).slice(0, 1)
    return { fields, rows: first.slice(0, most).map((row) => fields.map((field) => at(row, field))), hasMore: firstBy === null && got.length > most }
  }

  /** Every record, for whoever compares documents with all of them. The most bytes of it go on as they come. */
  async list(source: RecordSource, limit: number, take: (rows: ListRow[]) => void, signal: AbortSignal): Promise<{ count: number } | NoRecords> {
    const fields = FIELDS.map((field) => source.compared[field] ?? [])
    const columns = [source.key, ...(source.moved === null ? [] : [source.moved]), ...new Set(fields.flat())]
    const [all, at] = [[...new Set(columns)], new Map([...new Set(columns)].map((column, place) => [column, place]))]
    let count = 0
    const into: RowsInto = {
      mostBytes: MOST_BYTES_OF_LIST,
      take(rows) {
        count += rows.length
        take(rows.flatMap((row): ListRow[] => {
          const key = row[0]
          if (key === null || key === undefined) return []
          const valueOf = (names: readonly string[]): string | null => names.flatMap((name) => row[at.get(name)!] ?? []).join(' ').trim() || null
          return [[key, source.moved === null ? null : (row[at.get(source.moved)!] ?? null), ...fields.map(valueOf)]]
        }))
      },
    }
    const no = await this.asks(source, all, { among: null, isFirstRows: false }, null, limit, into, signal)
    return no ?? { count }
  }

  /** The numbers that it had before are its own, too: a document of last year has them. */
  private async withOlder(source: RecordSource, records: RecordNow[], signal: AbortSignal): Promise<{ records: RecordNow[]; hasMore: boolean } | NoRecords> {
    const [some, hasMore] = [records.slice(0, MOST_FOUND), records.length > MOST_FOUND]
    if (source.moved === null || some.length === 0) return { records: some, hasMore }
    const now = some.map(({ keys }) => keys[0]!)
    const rows = await this.rows(source, [source.key, source.moved], { among: { columns: [inList(source.key)], rule: source.rule, moved: inList(source.moved), keys: now }, isFirstRows: false }, null, MOST_ROWS * MOST_FOUND, signal)
    if (isNone(rows)) return rows
    const key = keyOf(source)
    return { records: some.map((one) => ({ ...one, keys: [...new Set([...one.keys, ...rows.flatMap((row) => (key(row[1]) === one.keys[0] ? (key(row[0]) ?? []) : []))])] })), hasMore }
  }

  /** The first rows whose name has all of these words. */
  private async named(source: RecordSource, words: readonly string[][], signal: AbortSignal): Promise<Row[] | NoRecords> {
    const condition = words.map((ways) => `(${source.names.flatMap((name) => ways.map((way) => `contains(${name}, '${way.replaceAll("'", "''")}')`)).join(' or ')})`).join(' and ')
    return this.rows(source, columnsOf(source), { among: null, isFirstRows: true }, condition, MOST_ROWS, signal)
  }

  private async rows(source: RecordSource, columns: readonly string[], part: AskedPart, condition: string | null, limit: number, signal: AbortSignal): Promise<Row[] | NoRecords> {
    const found: Row[] = []
    const no = await this.asks(source, columns, part, condition, limit, { mostBytes: MOST_BYTES, take: (rows) => void found.push(...rows) }, signal)
    return no ?? found
  }

  /** Null: the rows are there. A source of which this person sees no row is not asked at all. */
  private async asks(source: RecordSource, columns: readonly string[], part: AskedPart, condition: string | null, limit: number, into: RowsInto, signal: AbortSignal): Promise<NoRecords | null> {
    const askable = await this.parts.askableOf(source)
    const table = askable?.tables.find(({ id }) => id === source.object)
    if (!askable || !table?.seen) return null
    const open = new Set(openColumns(table))
    if (columns.some((column) => !open.has(column))) return { why: 'away', code: 'not_open' }
    const today = this.parts.today(table.zone)
    let where: Expr | null = null
    if (condition !== null) {
      // the condition is read and held against the map as one that a model writes
      const checked = checkQuestion(`select ${source.names[0] ?? shownOf(source.table)[0] ?? source.key} from ${table.name} where ${condition}`, askable, { today, limit })
      if (!checked.ok) return { why: 'away', code: 'bad_query' }
      where = checked.question.where
    }
    const { id, place, key, fields, zone, seen } = table
    const operation: AskedOperation = { asks: listOf(table, columns, { where, limit, today }), tables: [{ id, place, key, fields, zone, seen: { where: seen.where } }], asker: this.parts.asker, limit, part }
    const outcome = await this.parts.ask(source, operation, into, signal)
    signal.throwIfAborted()
    return outcome.kind === 'done' ? null : { why: outcome.code === 'too_many_rows' ? 'many' : 'away', code: outcome.code ?? 'unknown' }
  }
}

/** The key, the new number, the field by which the first row counts, the name and the town. */
const columnsOf = ({ key, moved, firstBy, names, towns }: RecordSource): string[] => [...new Set([key, ...(moved === null ? [] : [moved]), ...(firstBy === null ? [] : [firstBy]), ...names, ...towns])]
const keyOf = ({ key, rule, isNumber }: RecordSource): ((value: string | null | undefined) => string | null) => {
  const make = commonKeyMaker([key], rule, new Set(isNumber ? [key] : []))
  return (value) => make([value])
}
const cell = (source: RecordSource, row: Row, column: string): string | null => row[columnsOf(source).indexOf(column)] ?? null
const wordsIn = (source: RecordSource, row: Row, fields: readonly string[]): string | null => fields.flatMap((field) => cell(source, row, field) ?? []).join(' ').trim() || null
const recordOf = (source: RecordSource, row: Row, keys: string[]): RecordNow => ({ key: source.isKeyShown ? (row[0]?.trim() ?? null) : null, name: wordsIn(source, row, source.names), town: wordsIn(source, row, source.towns), keys })

/** Of two rows with one key, the first one counts. */
function earlier(source: RecordSource, a: Row | undefined, b: Row): Row {
  if (a === undefined || source.firstBy === null) return a ?? b
  const [one, other] = [cell(source, a, source.firstBy), cell(source, b, source.firstBy)]
  return other !== null && (one === null || other < one) ? b : a
}
function different(records: readonly RecordNow[]): RecordNow[] {
  const known = new Map<string, RecordNow>()
  for (const one of records) {
    const before = known.get(one.keys[0]!)
    known.set(one.keys[0]!, before ? { ...before, keys: [...new Set([...before.keys, ...one.keys])] } : one)
  }
  return [...known.values()]
}
