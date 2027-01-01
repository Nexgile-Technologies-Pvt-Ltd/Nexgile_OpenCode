/**
 * What an answer about single records says of fields that several systems have (ONE-5, #2445): after the answer is there, the other systems are asked for the same few records, and where one of them
 * says something else, both values are named. The answer itself stays the one that it was: its question is asked as before, with the key of each record beside its line.
 *
 * It holds for an answer with one line for each record, or for each record with something added up. What an answer over many records says, `tell.ts` has, out of the numbers of the last count.
 */
import { type AskablePart, type AskableTable, type CheckedColumn, type CheckedKey, type CheckedQuestion, saysWhichRow } from '@nexgile/agent-spec/asked'
import { parseExact, writeExact } from '@nexgile/agent-spec/expr'
import { commonKeyMaker } from '@nexgile/agent-spec/key-rules'
import { type Columns, rightsOf } from '@nexgile/agent-spec/meanings'
import type { Row } from '../join/index.ts'
import type { PlanPart } from '../plan/types.ts'
import type { AmongKeys } from '../run/index.ts'
import { comparing, type Held, heldIn, type Said, valueIn } from './same.ts'
import { isBetter } from './look.ts'
import { RowsThatCount, type WhichRow } from './which.ts'

type Field = Columns[string]
/** An answer with more records is one about many of them. */
export const MOST_RECORDS = 200
/** Of one question to another system. Two rows with one key are rare, and here are five. */
const ROWS_OF_A_KEY = 5
/** Where the map says that several rows are one, such as the letters of one claim. */
const ROWS_OF_ONE = 50

interface Shown {
  /** As the thing calls it. */
  field: string
  title: string
  /** Its place among the columns of the answer. */
  column: number
  held: Held
  /** The column with the currency of each line. */
  currency: number | null
  /** Whose value the answer has. */
  part: string
  /** `decided`: that part counts. `open`: nobody has decided. `elsewhere`: the one that counts is not there for whoever asks. */
  state: 'decided' | 'open' | 'elsewhere'
}
interface OtherPart {
  name: string
  part: PlanPart
  which: WhichRow
  fields: Array<{ shown: Shown; at: number; held: Held; currencyAt: number | null }>
}
/** One thing in the question. */
export interface Beside {
  /** Its name in the map. */
  thing: string
  /** Places of its key among the columns. */
  keyAt: number[]
  key: AskablePart['key']
  numbers: ReadonlySet<string>
  /** By which a person knows the record: a column of the answer, the first one with a text of this thing. Null: none. */
  label: number | null
  shown: Shown[]
  others: OtherPart[]
}

const kindOf = (field: Field): CheckedColumn['kind'] => (field.type === 'integer' ? 'whole' : field.type === 'boolean' ? 'flag' : field.type !== 'string' ? 'text' : field.format === 'decimal' ? 'number' : field.format === 'date-time' ? 'time' : field.format === 'date' ? 'day' : 'text')
/** A day is asked for as one, so that each database writes it in the same way. */
export const keyFor = (path: string, field: Field): CheckedKey => (kindOf(field) === 'day' ? { kind: 'part', part: 'day', field: path } : { kind: 'field', field: path })
export const columnFor = (title: string, field: Field, key: number): CheckedColumn => ({ title, isOwnTitle: false, how: null, kind: kindOf(field), unit: null, digits: null, isPersonal: false, number: null, from: { key } })
const isNumber = (field: Field | undefined): boolean => field?.type === 'integer' || (field?.type === 'string' && field.format === 'decimal')
const mayShow = (field: Field | undefined): boolean => field !== undefined && rightsOf(field).includes('show')
const columnIn = (field: Field | undefined, name: string): string => (field as { column?: string } | undefined)?.column ?? name

export interface ToBeside {
  question: CheckedQuestion
  /** What it was held against. */
  tables: readonly AskableTable[]
  /** Whether whoever asks may read these columns of an object in its source. A hidden one is never asked for beside a question that did not name it. */
  isOpen: (object: string, columns: readonly string[]) => boolean
}

/** Null: the answer is not about single records, or no field in it stands in several systems. `question`: the same one with the keys of the records behind its columns, which nobody is shown. */
export function besideOf({ question, tables, isOpen }: ToBeside): { question: CheckedQuestion; of: Beside[] } | null {
  if (question.across || question.isPart) return null
  const [keys, columns] = [[...question.keys], [...question.columns]]
  const of: Beside[] = []
  for (const { as, id } of question.tables) {
    const table = tables.find((one) => one.id === id)
    const thing = table?.thing
    if (!thing) continue
    const shown = question.columns.flatMap((column, at): Shown[] => {
      const key = 'key' in column.from ? question.keys[column.from.key] : undefined
      const field = key && (key.kind === 'field' || (key.kind === 'part' && key.part === 'day')) && key.field.startsWith(`${as}.`) ? key.field.slice(as.length + 1) : null
      if (field === null || !Object.hasOwn(thing.shared, field)) return []
      const own = table.fields[field]!
      const held = heldIn(own, zoneOf(thing.parts, thing.from[field]!.part))
      // a time of which the answer has the day alone
      const sort = held?.sort === 'time' && key!.kind === 'part' ? 'day' : held?.sort
      return held === null ? [] : [{
        field, title: own.title ?? field, column: at, held: { ...held, sort: sort! }, currency: null, part: thing.from[field]!.part,
        state: thing.elsewhere.includes(field) ? 'elsewhere' : Object.hasOwn(thing.open, field) ? 'open' : 'decided',
      }]
    })
    if (shown.length === 0) continue
    const [lead] = thing.parts
    if (!isOpen(lead!.table.id, lead!.key.fields.map((name) => columnIn(lead!.table.fields[name], name)))) continue
    /** A column more for a field of the thing. Null: in an answer with groups that would be another question. */
    const more = (name: string): number | null => {
      const field = table.fields[name]!
      const wanted = keyFor(`${as}.${name}`, field)
      const known = keys.findIndex((one) => JSON.stringify(one) === JSON.stringify(wanted))
      if (known < 0 && question.isGrouped) return null
      const key = known < 0 ? keys.push(wanted) - 1 : known
      return columns.push(columnFor(name, field, key)) - 1
    }
    const before = [keys.length, columns.length] as const
    const keyAt = table.key.map(more)
    const others = thing.parts.flatMap((part) => otherPart(part, shown, thing, isOpen, question) ?? [])
    if (keyAt.includes(null) || others.length === 0) {
      keys.length = before[0]
      columns.length = before[1]
      continue
    }
    for (const one of shown) {
      const field = table.fields[one.field]!
      if (field.type === 'string' && field.currency_field !== undefined) one.currency = more(field.currency_field)
    }
    const label = question.columns.findIndex(({ from, kind, isPersonal }) => { const key = 'key' in from ? question.keys[from.key] : undefined; return kind === 'text' && !isPersonal && key?.kind === 'field' && key.field.startsWith(`${as}.`) })
    of.push({
      thing: table.id, keyAt: keyAt as number[], key: { fields: table.key, rule: ruleIn(lead!.key, table.key) }, numbers: new Set(table.key.filter((name) => isNumber(table.fields[name]))),
      label: label < 0 ? null : label, shown, others,
    })
  }
  return of.length === 0 ? null : { question: { ...question, keys, columns }, of }
}
const zoneOf = (parts: readonly AskablePart[], name: string): string | null => parts.find((part) => part.name === name)!.table.zone
/** The rule of a key whose fields have the names of the thing. */
const ruleIn = ({ fields, rule }: AskablePart['key'], names: readonly string[]): AskablePart['key']['rule'] =>
  (rule.by_field === undefined ? rule : { ...rule, by_field: Object.fromEntries(Object.entries(rule.by_field).map(([name, one]) => [names[fields.indexOf(name)] ?? name, one])) })

/** The question to one other system: the keys, and its values of what the answer shows. Null: it has none of them, or they are not for whoever asks. */
function otherPart({ name, table, key }: AskablePart, shown: readonly Shown[], thing: NonNullable<AskableTable['thing']>, isOpen: ToBeside['isOpen'], { today }: CheckedQuestion): OtherPart | null {
  const here = shown.filter((one) => one.part !== name).flatMap((one) => {
    const field = thing.shared[one.field]!.find(({ part }) => part === name)?.field
    const own = field === undefined ? undefined : table.fields[field]
    const held = own && mayShow(own) ? heldIn(own, table.zone) : null
    if (!held || !isOpen(table.id, [columnIn(own, field!)])) return []
    const currency = own!.type === 'string' ? own!.currency_field : undefined
    return [{ shown: one, field: field!, held, currency: currency !== undefined && isOpen(table.id, [columnIn(table.fields[currency], currency)]) ? currency : null }]
  })
  if (here.length === 0 || !isOpen(table.id, key.fields.map((one) => columnIn(table.fields[one], one)))) return null
  // what says which row counts is asked for too, and where somebody may not read that, nobody knows whose value it would be
  const chosen = saysWhichRow(key) ? [...(key.moved === undefined ? [] : [key.moved]), ...(key.firstBy === undefined ? [] : [key.firstBy])] : []
  if (!isOpen(table.id, chosen.map((one) => columnIn(table.fields[one], one)))) return null
  const then = saysWhichRow(key) ? table.key.filter((one) => rightsOf(table.fields[one]!).length > 0 && isOpen(table.id, [columnIn(table.fields[one], one)])) : []
  const names = [...new Set([...key.fields, ...chosen, ...then, ...here.flatMap(({ field, currency }) => [field, ...(currency === null ? [] : [currency])])])]
  const placeOf = (one: string | undefined): number | null => (one === undefined ? null : names.indexOf(one))
  const { connection, ...rest } = table
  return {
    name, which: {
      key, keyAt: key.fields.map((one) => names.indexOf(one)), numbers: new Set(names.filter((one) => isNumber(table.fields[one]))), movedAt: placeOf(key.moved), byAt: placeOf(key.firstBy),
      then: then.map((one) => ({ at: names.indexOf(one), isNumber: isNumber(table.fields[one]) })),
    },
    fields: here.map(({ shown, field, held, currency }) => ({ shown, held, at: names.indexOf(field), currencyAt: currency === null ? null : names.indexOf(currency) })),
    part: {
      id: `b_${name}`, connection, title: table.title, tables: [{ ...rest, seen: table.seen ?? { where: null } }], keys: null, fields: Object.fromEntries(names.map((one) => [one, table.fields[one]!])), made: [], once: null, isFirstLines: false, expected: null,
      asks: {
        isPart: true, tables: [{ as: 't0', id: table.id, isOptional: false, on: null }], where: null, keys: names.map((one) => keyFor(`t0.${one}`, table.fields[one]!)), isGrouped: false,
        columns: names.map((one, at) => columnFor(one, table.fields[one]!, at)), having: null, order: [], limit: MOST_RECORDS * (key.firstBy === undefined ? ROWS_OF_A_KEY : ROWS_OF_ONE), today, used: { numbers: [], links: [], periods: [], partly: [] }, notes: [],
      },
    },
  }
}

/** What another system says about one record of the answer. */
export interface OtherValue {
  part: string
  /** As a person reads it. */
  value: string
  said: Exclude<Said, 'same' | 'spelling'> | 'instead'
  /** As it can stand in the column of the answer, where the system that counts has none. Null: it cannot, such as an amount in another currency. */
  fills: string | null
}
export interface RecordDiffers {
  thing: string
  /** How many of the lines have it. */
  lines: number[]
  /** As the answer names it. Null: it has one line, or nothing by which somebody would know it. */
  label: string | null
  shown: Pick<Shown, 'field' | 'title' | 'part' | 'state' | 'column'>
  /** The one that stands in the answer. Null: the system that counts has none, and the first of `others` has one. */
  value: string | null
  others: OtherValue[]
}
export interface BesideAnswer {
  thing: string
  differs: RecordDiffers[]
  /** Parts that could not be asked. */
  away: string[]
  /** So many records were looked at. Null: there are too many of them in the answer. */
  records: number | null
}

/** `ask`: as the source of a plan is asked. One that fails is left out, and the answer stands. */
export async function lookBeside({ thing, keyAt, key, numbers, label, shown: all, others }: Beside, rows: readonly Row[], ask: (part: PlanPart, among: AmongKeys) => AsyncIterable<readonly Row[]>): Promise<BesideAnswer> {
  const make = commonKeyMaker(key.fields, key.rule, numbers)
  const lines = new Map<string, number[]>()
  for (const [line, row] of rows.entries()) {
    const own = make(keyAt.map((at) => row[at] ?? null))
    if (own !== null) lines.set(own, [...(lines.get(own) ?? []), line])
  }
  if (lines.size === 0) return { thing, differs: [], away: [], records: 0 }
  if (lines.size > MOST_RECORDS) return { thing, differs: [], away: [], records: null }
  const away: string[] = []
  const found = await Promise.all(others.map(async (other) => {
    const { fields, rule, moved } = other.which.key
    const own = new RowsThatCount(other.which, lines, isBetter)
    try {
      for await (const piece of ask(other.part, { columns: fields.map((name) => `t0.${name}`), rule, ...(moved !== undefined && { moved: `t0.${moved}` }), keys: [...lines.keys()] })) for (const row of piece) own.add(row)
    } catch { away.push(other.name); return null }
    return { other, own }
  }))
  const differs: RecordDiffers[] = []
  for (const [own, here] of lines) {
    const row = rows[here[0]!]!
    for (const shown of all) {
      const value = valueIn(row[shown.column], shown.held.sort)
      const currency = shown.currency === null ? null : (row[shown.currency] ?? null)
      const values = found.flatMap((one): OtherValue[] => {
        const field = one?.other.fields.find((each) => each.shown === shown)
        const there = field && one!.own.get(own)
        const other = there ? valueIn(there[field!.at], field!.held.sort) : null
        if (!there || other === null) return []
        const beside = field!.currencyAt === null ? null : (there[field!.currencyAt] ?? null)
        const written = said(other, field!.held, beside)
        if (value === null) return [{ part: one!.other.name, value: written, said: 'instead', fills: fits(shown.held, currency, field!.held, beside) ? there[field!.at]! : null }]
        const is = comparing(shown.held, field!.held)(value, other, [currency, beside])
        return is === 'same' || is === 'spelling' ? [] : [{ part: one!.other.name, value: written, said: is, fills: null }]
      })
      if (values.length === 0) continue
      const name = label === null || label === shown.column ? null : valueIn(row[label], 'text')
      differs.push({ thing, lines: here, label: name, shown, value: value === null ? null : said(value, shown.held, currency), others: values })
    }
  }
  return { thing, differs, away, records: lines.size }
}
/** Whether a value of the other system means the same in the column of this one. A line without a value has no currency that could be held against it, unless its own row says one. */
const fits = (here: Held, currency: string | null, there: Held, beside: string | null): boolean =>
  here.sort === there.sort && (here.sort !== 'number' || (currency ?? here.currency) === (beside ?? there.currency)) && (here.sort !== 'time' || here.zone === there.zone)
/** As a person reads it: a number without the zeros that only its type has, and an amount with its currency. */
function said(value: string, { sort, currency }: Held, own: string | null): string {
  if (sort !== 'number') return value
  const number = parseExact(value)
  const written = number && writeExact(number)
  const text = written && 'text' in written ? (written.text.includes('.') ? written.text.replace(/\.?0+$/, '') : written.text) : value
  const unit = own ?? currency
  return unit === null ? text : `${text} ${unit}`
}
