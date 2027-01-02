/**
 * The last step of a question over several sources (docs/agents/questions-across.md): the rows of the parts come from their sources, a closed process puts them together, and what it says is the
 * answer. What is asked of the parts is a `CheckedQuestion`, as for one database, and its tables are the parts. So a plan needs no language of its own for its last step, and no text of a
 * model gets into the SQL: our program writes it, with names of its own for the tables and columns, and the texts go beside it.
 *
 * Who asks and which rows of each part they may see comes with every call. Nobody has a default for that.
 */
import type { KeyReading } from '@nexgile/agent-spec/schema'
import type { Columns } from '@nexgile/agent-spec/meanings'
import { type CheckedColumn, type CheckedQuestion, everyTableOf } from '@nexgile/agent-spec/asked'
import type { Expr } from '@nexgile/agent-spec/expr'
import type { TableDescription } from '@nexgile/agent-ontology/from-sql'
import { canBeKey, commonKeySql, NotWritten, type QuestionTable, writeQuestion, type WrittenQuestion } from '@nexgile/agent-ontology/questions'
import { askClosed, type ClosedFailure, type ClosedProcess, type ClosedTable, type ClosedUse, type ClosedWork, type ColumnType, type TableFacts } from './process.ts'
import { duckdbSql, hasLongNumber, LANGUAGE, LETTERS, type Letters, TooManyDivisions } from './sql.ts'

/** A key that is made here out of fields of the part, when its source cannot do it: with a key rule of the map. */
export interface MadeKey {
  /** The field of the part that holds it. It is a text. */
  field: string
  /** The fields that it is made of, in the order of the key. Each holds a text, a number or a day. */
  of: readonly string[]
  rule: KeyReading
  /** The field with the new number of a row that got one. Where a key stands in it, that is the key of the row. */
  moved?: string
  /** A field that comes with the rows and holds a common key already, such as that of a partner that a match found. Where it is filled, it is the key of the row. Then `of` can be empty. */
  known?: string
}
export interface Part {
  /** The `id` of its table in the question. */
  id: string
  /** What people call it, for a sentence: "the orders of the ERP". */
  name: string
  /** Its fields, with their types. Those that are made here (`keys`) are among them. */
  fields: Columns
  /** The clock of its days. */
  zone: string
  /** The clock of its times, when they are written by another one. `UTC`: they can also have a zone behind them. */
  timesBy?: string
  /** Which rows the one who asks may see. Null: all of them. It is never left out: a part without it is refused. */
  seen: Expr | null
  /** Its rows, with the fields in the order of `fields` and without those of `keys`. */
  rows: ClosedTable['rows']
  keys?: readonly MadeKey[]
  /** Its texts in which big and small letters are the same, because they are so where it comes from. The others follow `letters`. */
  anyCapitals?: ReadonlySet<string>
  /** Of the rows with the same value in this field only one counts: the one with the fewest empty fields, and always the same one. Those without a value all count. For a thing that its source has twice. */
  once?: string
  /** With `once`: which row that is. One that did not move (`MadeKey.moved`) goes before one that did, then the earlier one by the field `by`, and then the order of these fields counts. A row without a day comes last. */
  /** With `now`: the row that holds on this day by its first and its last one, and otherwise the one that began last. */
  first?: { by?: string; now?: { from: string; until: string; day: string }; then: readonly string[] }
}
export interface Together {
  parts: readonly Part[]
  /** A row of `part` counts only when `other` has one with the same value in its field. They are looked at in this order, and after `once`. */
  needs?: ReadonlyArray<{ part: string; field: string; other: { part: string; field: string } }>
  /** Questions about the same rows. */
  asks: readonly CheckedQuestion[]
  /** What is good to know beside the answer, such as how many orders had no partner. Where one of them has no answer, the others stay. */
  also?: readonly CheckedQuestion[]
  /** Who asks. */
  asker: { id: string; email: string | null }
  letters?: Letters
}

export interface TogetherAnswer {
  columns: CheckedColumn[]
  /** One value for each column, as the answer of one database has them. */
  rows: Array<Array<string | null>>
  more: boolean
  /** With `more`: the first row behind them. */
  next?: Array<string | null>
}
export type TogetherWhy = Exclude<ClosedFailure['why'], 'bad_statement'> | 'nobody' | 'no_rights' | 'not_possible'
export type TogetherResult =
  | { ok: true; answers: TogetherAnswer[]; also: Array<TogetherAnswer | null>; used: Omit<ClosedUse, 'rows'> & { rows: Record<string, number>; /** So many rows of a part were there a second time (`once`). */ twice: Record<string, number> } }
  /** `message`: one sentence, or two, for whoever asked. It holds no value of a row. `part`: the one that it is about. */
  | { ok: false; why: TogetherWhy; message: string; part?: string }

/** Of our tables in DuckDB, so that no name of a source is ever a name there. */
const SCHEMA = 'parts'
const nameOfPart = (at: number): string => `p${at}`
const nameOfColumn = (at: number): string => `c${at}`

/** So long whoever asks waits for what is only good to know. */
const ALSO_MS = 3_000
const MANY = 'Ask for a shorter time, for fewer customers or products, or for totals.'
const AGAIN = 'Ask again in a moment.'
function sentenceOf(failure: Exclude<ClosedFailure, { why: 'bad_statement' | 'broken_table' }>): string {
  switch (failure.why) {
    case 'too_many_rows': return `The sources gave more rows than one question may put together. ${MANY}`
    case 'too_much': return `Putting the rows of the sources together needed more memory than one question may have. ${MANY}`
    case 'too_long': return `Putting the rows of the sources together took longer than one question may. ${MANY}`
    case 'too_much_answer': return `The answer is too large. ${MANY}`
    case 'numbers': return 'A number of this question has more digits than can be kept exactly, so there is no number in place of a wrong one. Ask for a shorter time, or for the numbers of each source alone.'
    case 'no_room': return `Nothing was put together, because this machine has no memory left at the moment. ${AGAIN}`
    case 'stopped': return `Nothing was put together, because this service was told to stop, for example for an update. ${AGAIN}`
    default: return `The program that puts the rows of the sources together has ended by itself, so there is no answer. ${AGAIN}`
  }
}

class Refused extends Error {
  constructor(readonly why: TogetherWhy, message: string, readonly part?: string) {
    super(message)
  }
}

/** Of a field of a part. Days and times stay what they are, and a number is exact. */
function typeOf(part: Part, field: string, { capitals }: Letters): { type: ColumnType; column: TableDescription['columns'][number] } {
  const schema = part.fields[field]!
  const sort = ((): { kind: 'text' | 'decimal' | 'boolean' | 'date' | 'moment'; type: ColumnType } => {
    if (schema.type === 'integer') return { kind: 'decimal', type: 'number' }
    if (schema.type === 'boolean') return { kind: 'boolean', type: 'boolean' }
    if (schema.type !== 'string') throw new Refused('not_possible', `"${field}" of ${part.name} holds several values in one row, and nobody can put rows together by it. Leave it out of the question.`, part.id)
    switch (schema.format) {
      case 'decimal': return { kind: 'decimal', type: 'number' }
      case 'date': return { kind: 'date', type: 'date' }
      case 'date-time': return { kind: 'moment', type: (part.timesBy ?? part.zone) === 'UTC' ? 'instant' : 'timestamp' }
      default: return { kind: 'text', type: capitals === 'same' || part.anyCapitals?.has(field) ? 'varchar collate nocase' : 'varchar' }
    }
  })()
  return { type: sort.type, column: { name: '', kind: sort.kind, type: sort.type, nullable: true } }
}

/** What a source keeps in cents came out of it in full. */
function inFull(field: Part['fields'][string]): Part['fields'][string] {
  if (field.type !== 'string' || field.kept_in === undefined) return field
  const { kept_in: _, ...own } = field
  return own
}

/** A part as a table: what the closed process gets, and what the program that writes the SQL has to know. */
function tableOf(part: Part, at: number, letters: Letters): { closed: ClosedTable; asked: Omit<QuestionTable, 'alias'>; first: NonNullable<ClosedWork['first']>; named: string; places: ReadonlyMap<string, string> } {
  const fields = Object.keys(part.fields)
  const made = new Map((part.keys ?? []).map((key) => [key.field, key]))
  // those that are made come last, because their rows have no value for them
  const given = fields.filter((field) => !made.has(field))
  const places = new Map([...given, ...fields.filter((field) => made.has(field))].map((field, place) => [field, nameOfColumn(place)]))
  const types = new Map(fields.map((field) => [field, typeOf(part, field, letters)]))
  for (const [field] of made) if (types.get(field)?.column.kind !== 'text') throw new Error(`The key "${field}" of ${part.id} is no field of it that holds a text.`)
  const named = `"${SCHEMA}"."${nameOfPart(at)}"`
  const columnAt = (one: string) => {
    const sort = types.get(one)?.column
    if (made.has(one) || !sort || !canBeKey(sort)) throw new Error(`A key of ${part.id} is made of "${one}", which is no text, no number and no day of its rows.`)
    return { field: one, name: places.get(one)!, sort }
  }
  const onlyOnce = part.once === undefined ? [] : [(({ once }) => {
    const key = places.get(once)
    if (key === undefined) throw new Error(`"${once}" is no field of ${part.id}.`)
    const count = (order: string, values: string[] = []) => ({ sql: `delete from ${named} where rowid in (select r from (select rowid as r, row_number() over (partition by ${key} order by ${order}, rowid) as n from ${named} where ${key} is not null) where n > 1)`, ...(values.length > 0 && { values }) })
    if (part.first !== undefined) {
      const { of, rule, moved, known } = made.get(once)!
      const values: string[] = []
      const own = (moved === undefined && known === undefined) || of.length === 0 ? null : commonKeySql('duckdb', of.map(columnAt), rule, (value) => `$${values.push(value)}`)
      const nameOf = (field: string): string => { const name = places.get(field); if (name === undefined) throw new Error(`"${field}" is no field of ${part.id}.`); return name }
      const fields = [...(part.first.by === undefined ? [] : [part.first.by]), ...part.first.then].map((field) => `${nameOf(field)} nulls last`)
      if (part.first.now !== undefined) {
        const [from, until, day] = [nameOf(part.first.now.from), nameOf(part.first.now.until), `cast($${values.push(part.first.now.day)} as date)`]
        fields.unshift(`if(cast(${from} as date) <= ${day} and (${until} is null or cast(${until} as date) >= ${day}), 0, 1)`, `${from} desc nulls last`)
      }
      // its own number is another one than the one under which it counts
      return count([...(own === null ? [] : [`if(${own} is distinct from ${key}, 1, 0)`]), ...fields].join(', ') || key, values)
    }
    const all = [...places].flatMap(([field, name]) => ((part.keys ?? []).some(({ known }) => known === field) ? [] : [name]))
    // the row that says the most
    const order = [all.map((name) => `if(${name} is null, 1, 0)`).join(' + '), ...all.map((name) => `${name} nulls last`)].join(', ')
    return count(order)
  })(part as { once: string })]
  return {
    named, places,
    closed: { name: [SCHEMA, nameOfPart(at)], columns: given.map((field) => ({ name: places.get(field)!, type: types.get(field)!.type })), rows: part.rows },
    asked: {
      fields: Object.fromEntries(fields.map((field) => [field, { ...inFull(part.fields[field]!), column: places.get(field)! }])),
      table: { kind: 'table', schema: SCHEMA, name: nameOfPart(at), columns: fields.map((field) => ({ ...types.get(field)!.column, name: places.get(field)! })), primaryKey: null, uniqueKeys: [], foreignKeys: [], rows: { count: null, how: 'unknown' }, readable: true },
      clocks: { from: part.timesBy ?? part.zone, to: part.zone },
      seen: part.seen,
    },
    first: [...made].flatMap(([field, { of, rule, moved, known }]) => {
      const values: string[] = []
      const keys = [...(known === undefined ? [] : [columnAt(known).name]), ...(of.length === 0 && known !== undefined ? [] : [commonKeySql('duckdb', of.map(columnAt), rule, (value) => `$${values.push(value)}`, moved === undefined ? undefined : columnAt(moved))])]
      const own = places.get(field)!
      return [{ sql: `alter table ${named} add column ${own} ${types.get(field)!.type}` }, { sql: `update ${named} set ${own} = coalesce(${keys.join(', ')})`, values }]
    }).concat(onlyOnce),
  }
}

/** Nobody asks for everybody. */
function held({ parts, asks, also = [], asker, letters = LETTERS }: Together): void {
  if (!asker || typeof asker.id !== 'string' || asker.id === '') throw new Refused('nobody', 'Nobody knows who asks this question, so it has no answer. Sign in again, and ask once more.')
  for (const part of parts) if (part.seen === undefined) throw new Refused('no_rights', `Nobody knows which rows of ${part.name} the one who asks may see, so the question has no answer. Ask whoever looks after the map to check this source.`, part.id)
  if (new Set(parts.map(({ id }) => id)).size < parts.length) throw new Error('Two parts of a question have the same id.')
  if (letters.order !== null && !LANGUAGE.test(letters.order)) throw new Error('This is no language for an order of letters.')
  for (const question of [...asks, ...also]) {
    for (const { as, id } of everyTableOf(question)) {
      if (!/^[a-z][a-z0-9_]{0,30}$/.test(as)) throw new Error('A table of a question has a short name of our own.')
      if (!parts.some((part) => part.id === id)) throw new Error(`The question asks "${id}", and no part has its rows.`)
    }
  }
}

function written(question: CheckedQuestion, tables: ReadonlyMap<string, Omit<QuestionTable, 'alias'>>, { asker, letters = LETTERS }: Together): WrittenQuestion & { sql: string } {
  const made = writeQuestion(duckdbSql(letters), question, new Map(everyTableOf(question).map(({ as, id }) => [as, { ...tables.get(id)!, alias: as }])), { today: question.today, person: asker })
  const values: string[] = []
  const sql = made.parts.map((part) => (typeof part === 'string' ? part : `$${values.push(made.values[part]!)}`)).join('')
  if (hasLongNumber(sql)) throw new Refused('numbers', sentenceOf({ ok: false, why: 'numbers' }))
  return { ...made, sql, values }
}

/** Puts the parts together and answers. It rejects when the signal ends it, and with the error of a source whose rows do not come: then there is no answer, and never half of one. */
export async function putTogether(question: Together, { signal, ask = askClosed }: { signal?: AbortSignal; ask?: ClosedProcess['ask'] } = {}): Promise<TogetherResult> {
  const { parts, asks, also = [], letters = LETTERS } = question
  try {
    held(question)
    const tables = parts.map((part, at) => tableOf(part, at, letters))
    const byId = new Map(parts.map(({ id }, at) => [id, tables[at]!.asked]))
    const asked = asks.map((one) => written(one, byId, question))
    const beside = also.map((one) => written(one, byId, question))
    const statementOf = (all: readonly CheckedQuestion[]) => ({ sql, values }: ReturnType<typeof written>, at: number) => ({ sql, values, limit: all[at]!.limit })
    const readBy = (one: CheckedQuestion, { read }: ReturnType<typeof written>, { rows, more, next }: { rows: Array<Array<string | null>>; more: boolean; next?: Array<string | null> }): TogetherAnswer => ({ columns: one.columns, rows: rows.map((cells) => read(cells)), more, ...(next && { next: read(next) }) })
    const placeOf = ({ part, field }: { part: string; field: string }): { table: string; column: string } => {
      const own = tables[parts.findIndex(({ id }) => id === part)]
      const column = own?.places.get(field)
      if (!own || column === undefined) throw new Error(`"${field}" is no field of ${part}.`)
      return { table: own.named, column }
    }
    const without = (question.needs ?? []).map(({ other, ...own }) => ({ sql: `delete from ${placeOf(own).table} as own where not exists (select 1 from ${placeOf(other).table} as other where other.${placeOf(other).column} = own.${placeOf(own).column})` }))
    const counted = parts.flatMap(({ id, once }, at) => (once === undefined ? [] : [{ id, at }]))
    let facts: readonly TableFacts[] = []
    const answer = await ask({
      tables: tables.map(({ closed }) => closed),
      statements: (known) => {
        facts = known
        return {
          ofEach: tables.flatMap(({ first }) => (first.length > 0 ? [first] : [])),
          first: without,
          // how many rows are left of those that may be there only once
          questions: [...asked.map(statementOf(asks)), ...counted.map(({ at }) => ({ sql: `select cast(count(*) as varchar) from ${tables[at]!.named}`, limit: 1 }))],
          ...(beside.length > 0 && { also: { questions: beside.map(statementOf(also)), mostMs: ALSO_MS } }),
        }
      },
    }, signal && { signal })
    if (answer.ok) {
      const { ms, bytes, memoryBytes } = answer.used
      return {
        ok: true,
        answers: asks.map((one, at) => readBy(one, asked[at]!, answer.answers[at]!)),
        also: also.map((one, at) => { const own = answer.also[at]; return own ? readBy(one, beside[at]!, own) : null }),
        used: {
          ms, bytes, memoryBytes, rows: Object.fromEntries(parts.map(({ id }, at) => [id, facts[at]!.rows])),
          twice: Object.fromEntries(counted.map(({ id, at }, index) => [id, facts[at]!.rows - Number(answer.answers[asks.length + index]!.rows[0]![0])])),
        },
      }
    }
    if (answer.why === 'bad_statement') {
      if (/collat/i.test(answer.said)) throw new Refused('not_possible', `This program does not know the order of letters of "${letters.order}". Choose another one in the map.`)
      throw new Error(`DuckDB does not take the last step that this program wrote: ${answer.said}`)
    }
    if (answer.why !== 'broken_table') throw new Refused(answer.why, sentenceOf(answer))
    const at = Number(answer.table.slice(answer.table.lastIndexOf('.') + 2))
    const part = parts[at]!
    const field = Object.entries(tables[at]!.asked.fields).find(([, { column }]) => column === answer.column)![0]
    throw new Refused('broken_table', `"${field}" of ${part.name} holds something that is not what its entry says: ${expected(part, field)}. Correct the entry, or the value in the source.`, part.id)
  } catch (error) {
    if (error instanceof Refused) return { ok: false, why: error.why, message: error.message, ...(error.part === undefined ? {} : { part: error.part }) }
    if (error instanceof TooManyDivisions) return { ok: false, why: 'not_possible', message: 'This question divides too often in one number. Ask for its parts alone.' }
    if (error instanceof NotWritten) return { ok: false, why: 'not_possible', message: error.message }
    throw error
  }
}

function expected(part: Part, field: string): string {
  const { type, format } = part.fields[field] as { type: string; format?: string }
  if (type === 'boolean') return 'yes or no'
  return format === 'date' ? 'a day' : format === 'date-time' ? 'a time' : 'a number'
}
