/**
 * ACR-3 (#2458): the parts of a question over several sources, each asked the one way to a database (`ask` of data-connections/ask.ts) in the name of one person: their rights, hidden columns,
 * rows, limits, record and audit log count for every single question, as if they had typed it. Nothing here makes one of them larger.
 *
 * A source gives so many lines at once (`linesAtOnce`), and takes a statement of so many letters. So a part is asked in portions of lines, and for some of its keys at a time. Keys and the place where a portion
 * begins are values of a source: they go into the statement and not into the record.
 */
import type { TableDescription } from '@nexgile/agent-ontology/from-sql'
import { CHECKED_SQL, NotWritten, type QuestionTable, sayWithoutZone, type WrittenQuestion, writeQuestion } from '@nexgile/agent-ontology/questions'
import { type CheckedQuestion, everyTableOf } from '@nexgile/agent-spec/asked'
import type { PlanPart, SeesSome } from '@nexgile/data-across/plan'
import { type AmongKeys, ANY_CAPITALS, inPortions, portionsOf, type Source } from '@nexgile/data-across/run'
import { DATA_ACROSS_LIMITS, DATA_LIMITS, type DataQuestionState, type DataReason, type DataRows } from '@nexgile/platform-client'
import type { Asked, RowsPart } from '../../data-connections/ask.ts'
import type { DataEnv } from '../../data-connections/env.ts'
import { clockOf } from '../../data-connections/place.ts'
import type { ConnectionRow, QuestionRow } from '../../data-connections/store.ts'
import { withValues } from '../../data-connections/statement/values.ts'
import type { PartRecord } from './asked.ts'

/** Where the tables of a part lie, as this person may ask for them. */
export interface Place {
  row: ConnectionRow
  /** By the id of the object. */
  tables: ReadonlyMap<string, TableDescription>
}
export interface Statement {
  /** As it goes to `ask`. */
  text: string
  /** As it stands in the record, where keys or values of a row are in it. */
  recorded: string | undefined
  written: WrittenQuestion
}
export interface PersonAsks {
  id: string
  email: string | null
}

/** A part has no answer. `reason`: that of its source. Null: the question needs more than it may have. */
export class NoPart extends Error {
  constructor(readonly part: string, readonly state: Exclude<DataQuestionState, 'running' | 'ok'>, readonly reason: DataReason | null, message: string) {
    super(message)
  }
}

/** So many keys go into one question to a source, or fewer when they are long. SQL Server takes no more than 2,100 values. */
const MOST_KEYS = 2_000
/** A part is asked as long as nobody has refused it. */
const HEARD_OR_WAITS: ReadonlySet<PartRecord['state']> = new Set(['waiting', 'running', 'ok'])
/** A portion of fewer rows is not worth a question. */
const FEWEST_LINES = 20
/** All portions of a part together have at most as many lines as so many answers of this source. */
export const linesOfPart = ({ limits }: Pick<ConnectionRow, 'limits'>): number => DATA_ACROSS_LIMITS.questionsOfPart * limits.rows
/**
 * The lines of a part are no answer: no person and no agent sees them, they are put together here. So a portion may have more of them than an answer may have rows, and never so many that the part
 * could have more than `linesOfPart`. A source that adds up reads the whole table for each portion, and so much counts for the day of the person: few portions are what protects it.
 */
export const linesAtOnce = (row: Pick<ConnectionRow, 'limits'>, { linesAtOnce: most = DATA_LIMITS.rowsMax }: Pick<DataEnv, 'linesAtOnce'>): number => Math.min(most, linesOfPart(row))

const many = (count: number): string => count.toLocaleString('en-US')
/** What the record says in place of them. */
const notWritten = (text: string, among: AmongKeys | null, isLater: boolean): string =>
  [text, ...(among ? [`-- It was asked for ${many(among.keys.length)} ${among.keys.length === 1 ? 'key' : 'keys'} of another source. They are values of its rows, so they are not written down.`] : []), ...(isLater ? ['-- It was asked for what comes behind the rows of the question before. Where that is, is a value of a row, so it is not written down.'] : [])].join('\n')

/** Throws `NotWritten`. */
export function statementOf({ row, tables }: Place, part: PlanPart, asks: CheckedQuestion, person: PersonAsks, { among = null, portion = null }: { among?: AmongKeys | null; portion?: Parameters<Parameters<typeof inPortions>[2]>[1] } = {}): Statement {
  const sql = CHECKED_SQL[row.system]
  const used = new Map(everyTableOf(asks).map(({ as, id }): [string, QuestionTable] => {
    const { fields, zone } = part.tables.find((table) => table.id === id)!
    return [as, { alias: as, fields, table: tables.get(id)!, clocks: { from: clockOf(row) ?? 'UTC', to: zone ?? 'UTC' }, seen: null }]
  }))
  const write = (more: { among?: AmongKeys; behind?: ReadonlyArray<string | null> }): { text: string; written: WrittenQuestion } => {
    const written = writeQuestion(sql, asks, used, { today: asks.today, person, ...(more.among && { among: { ...more.among, engine: row.system } }), ...(portion && { portion: { lines: portion.lines, ...(more.behind && { behind: more.behind }) } }) })
    return { text: withValues(row.system, written.parts.map((one) => (typeof one === 'string' ? one : sql.place(one + 1))).join(''), written.values), written }
  }
  const { text, written } = write({ ...(among && { among }), ...(portion?.behind && { behind: portion.behind }) })
  return { text, written, recorded: among || portion?.behind ? notWritten(write({}).text, among, portion?.behind !== undefined) : undefined }
}

/** That days were made of times whose clock nobody knows, as long as the connection does not say it. */
function saysClock({ row }: Place, { asks, tables }: PlanPart, { withoutZone }: WrittenQuestion): string[] {
  if (clockOf(row) !== null || withoutZone.length === 0) return []
  return sayWithoutZone(withoutZone, new Map(everyTableOf(asks).map(({ as, id }) => [as, tables.find((table) => table.id === id)!])))
}

/** One part, as it is at this moment. */
export const recordOf = ({ id, connection, title, keys, asks, isFirstLines, isExtra }: PlanPart, places: ReadonlyMap<string, Place>, parts: readonly PlanPart[]): PartRecord => {
  const { row } = places.get(connection)!
  return {
    id, connectionId: row.id, name: row.name, title: title.slice(0, 500), waitsFor: keys?.part ?? null, by: keys && byOf(keys, parts), isAddedUp: asks.isGrouped, isFirstLines, ...(asks.isFirstDay && { isFirstDay: true }), ...(isExtra && { isExtra }), state: 'waiting', reason: null, message: null, rows: null, keys: null, questions: 0,
    statedBytes: null, readBytes: null, usd: null, calls: null, ms: null, ownRows: false, dayBytes: row.limits.personDayBytes,
  }
}
/** The fields of the other part whose values choose the rows of this one, as people call them. */
function byOf({ part, pairs }: NonNullable<PlanPart['keys']>, parts: readonly PlanPart[]): string {
  const other = parts.find(({ id }) => id === part)!
  const names = pairs.flatMap(({ field }) => other.made.find((one) => one.field === field)?.of ?? [field]).map((field) => other.fields[field]?.title ?? field)
  return [...new Set(names)].join(', ').slice(0, 300)
}
const plus = (one: number | null, other: number | null): number | null => (one === null ? other : one + (other ?? 0))
/** One more question of it has ended. */
function addTo(record: PartRecord, { rows, statedBytes, readBytes, usd, calls, ms, ownRows, at }: QuestionRow): void {
  record.at = at.toISOString()
  record.rows = plus(record.rows, rows)
  record.statedBytes = plus(record.statedBytes, statedBytes)
  record.readBytes = plus(record.readBytes, readBytes)
  record.usd = plus(record.usd, usd)
  record.calls = plus(record.calls, calls)
  record.ms = plus(record.ms, ms)
  record.ownRows ||= ownRows
}

export interface AskOfPart {
  statement: string
  recorded: string | undefined
  part: string
  connectionId: string
  /** Of a part whose lines nobody sees: so many it may have. Without it, as many as an answer. */
  lines?: number
}
export interface PartsOptions {
  env: Pick<DataEnv, 'linesAtOnce'>
  places: ReadonlyMap<string, Place>
  records: ReadonlyMap<string, PartRecord>
  person: PersonAsks
  /** `ask`, in the name of the person as they are now. */
  ask: (asks: AskOfPart, signal: AbortSignal) => Promise<Asked>
  /** A part has begun, or ended. */
  onChange: () => void
}

const LESS = 'Ask for a shorter time, for fewer customers or products, or for totals.'
const LOST = 'Its answer was lost on the way. Ask the whole question once more.'
/** What the source says about its rows: that they are only those of this person, or that it is a copy which is behind. Once, whatever the number of its questions. */
type Notes = Map<string, Set<string>>

export interface PartsSource extends Source {
  /** A question to one source alone: its lines, and whether there are more. */
  /** `next`: the first row behind those that were asked for. */
  alone(part: PlanPart, signal: AbortSignal): Promise<{ rows: Array<Array<string | null>>; isCut: boolean; next?: Array<string | null> }>
  /** What each source said beside its rows, in the order of the parts. */
  notes(): string[]
  /** Of which tables only the rows of this person were read, and which those are. */
  part(): RowsPart[]
  /** Whether only the rows of this person were read of a table of a part. Of one that was not asked: no. */
  seesSome: SeesSome
  /** Waits until no question of it runs any more. */
  settled(): Promise<void>
  /** Why there is no answer: the first part that had none. What was stopped because of it says nothing. */
  why(): NoPart | null
}

export function partsSource({ env, places, records, person, ask, onChange }: PartsOptions): PartsSource {
  const running = new Set<Promise<unknown>>()
  const notes: Notes = new Map()
  const ownRows = new Map<string, RowsPart>()
  /** The parts of which whoever asks may see only some rows. The rules of a table can also give somebody all of them: then the question is about rows of theirs, and nothing is hidden from them. */
  const seesLess = new Set<string>()
  let why: NoPart | null = null
  const fails = (part: PlanPart, no: NoPart, isStopped = false): NoPart => {
    Object.assign(records.get(part.id)!, { state: no.state, reason: no.reason, message: no.message })
    // what was asked only to see who has no partner takes no answer away
    if (!isStopped && !part.isExtra) why ??= no
    onChange()
    return no
  }
  const placeOf = ({ connection }: PlanPart): Place => places.get(connection)!

  /** One question. Throws `NoPart` where there is no answer. Null: its rows are too many for one answer, and fewer of them are asked for. */
  async function one(part: PlanPart, statement: Statement, signal: AbortSignal, mayBeLess: boolean, lines?: number): Promise<DataRows | null> {
    const [record, { row }] = [records.get(part.id)!, placeOf(part)]
    if (record.questions >= DATA_ACROSS_LIMITS.questionsOfPart) {
      throw fails(part, new NoPart(part.id, 'over_limit', null, `"${part.title}" in "${row.name}" needs more than ${DATA_ACROSS_LIMITS.questionsOfPart} questions. ${LESS}`))
    }
    record.questions++
    if (record.state !== 'running') { record.state = 'running'; onChange() }
    const asked = ask({ statement: statement.text, recorded: statement.recorded, part: part.id, connectionId: row.id, ...(lines !== undefined && { lines }) }, signal)
    running.add(asked)
    try {
      const { question, answer, behind, part: own = [] } = await asked
      addTo(record, question)
      if (behind !== undefined) record.behind = behind === 'unknown' || record.behind === 'unknown' ? 'unknown' : Math.max(behind, record.behind ?? 0)
      if (answer !== null) {
        if (own.length > 0) seesLess.add(part.id)
        const said = notes.get(part.id) ?? notes.set(part.id, new Set()).get(part.id)!
        if (!part.isExtra) {
          for (const note of [...answer.notes, ...saysClock(placeOf(part), part, statement.written)]) said.add(`${row.name}: ${note}`)
          for (const one of own) ownRows.set(JSON.stringify([row.id, one.table]), one)
        }
        return answer
      }
      if (question.reason === 'too_large' && mayBeLess) return null
      throw fails(part, new NoPart(part.id, question.state === 'ok' || question.state === 'running' ? 'failed' : question.state, question.reason ?? 'connection_lost', question.message ?? LOST), signal.aborted)
    } finally {
      running.delete(asked)
    }
  }
  const written = <T>(part: PlanPart, write: () => T): T => {
    try {
      return write()
    } catch (error) {
      if (error instanceof NotWritten) throw fails(part, new NoPart(part.id, 'refused', 'not_read', error.message))
      throw error
    }
  }
  /** Fewer keys at once, as long as the statement is longer than one may be. */
  function* fitting(part: PlanPart, among: AmongKeys | null): Generator<AmongKeys | null> {
    if (among === null || among.keys.length < 2 || written(part, () => statementOf(placeOf(part), part, part.asks, person, { among })).text.length <= LETTERS_FOR_KEYS) { yield among; return }
    const halves = portionsOf(among.keys, Math.ceil(among.keys.length / 2))
    // keys that differ only in the size of letters stay together
    if (halves.length < 2) { yield among; return }
    for (const keys of halves) yield* fitting(part, { ...among, keys })
  }

  return {
    mostKeys: () => MOST_KEYS,
    seesAll: (part) => !seesLess.has(part.id),
    anyCapitals: (connection) => ANY_CAPITALS.has(places.get(connection)!.row.system),
    async *ask(part, among, signal) {
      const { row } = placeOf(part)
      const record = records.get(part.id)!
      // it was looked at with all the others, and would not be asked. With many keys it is asked several times, and has been heard already
      if (part.isExtra && !HEARD_OR_WAITS.has(record.state)) throw new NoPart(part.id, 'refused', record.reason, record.message ?? '')
      if (among !== null) record.keys = (record.keys ?? 0) + among.keys.length
      let lines = linesAtOnce(row, env)
      const isHeard = (): void => { if (record.state === 'running') { record.state = 'ok'; onChange() } }
      let isBroken = false
      try {
        for (const keys of fitting(part, among)) {
          yield* inPortions(part, lines, async (asks, portion) => {
            for (;;) {
              const left = linesOfPart(row) - (record.rows ?? 0)
              if (left <= 0) throw fails(part, new NoPart(part.id, 'over_limit', null, `"${part.title}" in "${row.name}" has more than ${many(linesOfPart(row))} lines for this question, which is ${DATA_ACROSS_LIMITS.questionsOfPart} times the rows that this connection gives in one answer. ${LESS} Whoever looks after the source can let it give more rows, under Settings, Databases.`))
              const mine = portion && { ...portion, lines: Math.min(lines, left, portion.lines) }
              const statement = written(part, () => statementOf(placeOf(part), part, asks, person, { among: keys, portion: mine }))
              const answer = await one(part, statement, signal, portion !== null && lines > FEWEST_LINES, mine?.lines ?? Math.min(lines, left))
              if (answer === null) { lines = Math.max(FEWEST_LINES, Math.floor(lines / 2)); continue }
              if (portion === null && answer.isCut && answer.rows.length < asks.limit) throw fails(part, new NoPart(part.id, 'over_limit', null, `"${row.name}" gives ${many(Math.min(lines, left))} lines at once, and this question needs more of them in their order. Ask for fewer lines.`))
              return { written: statement.written, cells: mine ? answer.rows.slice(0, mine.lines) : answer.rows, isCut: answer.isCut || (mine !== null && answer.rows.length > mine.lines) }
            }
          })
        }
        isHeard()
      } catch (error) {
        isBroken = true
        throw error
      } finally {
        // too many things fit, and nobody listens any longer: that is an answer too, and its source was not stopped
        if (part.isForKeys && !isBroken) isHeard()
      }
    },
    async alone(part, signal) {
      const statement = written(part, () => statementOf(placeOf(part), part, part.asks, person))
      const answer = (await one(part, statement, signal, false))!
      records.get(part.id)!.state = 'ok'
      onChange()
      const next = answer.rows[part.asks.limit]
      return { rows: answer.rows.slice(0, part.asks.limit).map((row) => statement.written.read(row)), ...(next && { next: statement.written.read(next) }), isCut: answer.isCut || answer.rows.length > part.asks.limit }
    },
    notes: () => [...new Set([...records.keys()].flatMap((id) => [...(notes.get(id) ?? [])]))],
    part: () => [...ownRows.values()],
    seesSome: (part, { place }) => {
      const own = [...ownRows].flatMap(([key, one]) => ((JSON.parse(key) as [string])[0] === placeOf(part).row.id ? [one.table.toLowerCase()] : []))
      const table = place.toLowerCase()
      // the map can leave the name of the schema out, and some systems put one more name in front
      return seesLess.has(part.id) && (part.tables.length === 1 || own.some((one) => one === table || one.endsWith(`.${table}`) || table.endsWith(`.${one}`)))
    },
    async settled() { while (running.size > 0) await Promise.allSettled([...running]) },
    why: () => why,
  }
}
/** A little less than a statement may have: a later portion says where it begins. */
const LETTERS_FOR_KEYS = DATA_LIMITS.statementChars - 8_000
