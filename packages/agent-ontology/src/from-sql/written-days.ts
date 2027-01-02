/**
 * Days that a database keeps as something else: `20261104` in a column for whole numbers, `2026-11-04` in one for texts. Nothing in the catalogue says it, so a part of the rows is counted:
 * how many hold something, and how many of those a day of the calendar. Only these numbers leave the database.
 */
import type { WrittenDay } from '@nexgile/agent-spec/schema'
import { QUESTION_SQL } from '../questions/sql.ts'
import { asNumber, type SqlConnection } from './connection.ts'
import type { AskedEngine, ColumnDescription, DatabaseReader, TableDescription } from './describe.ts'
import { wordsOf } from './names.ts'

/** A column that could hold days, written in this way. */
export interface DayQuestion {
  column: ColumnDescription
  written: WrittenDay
}
export interface DayAnswer {
  /** Rows in which something stands. What such systems write for "none" is nothing: 0, 00000000, 99999999. */
  filled: number
  /** Of those, the ones in which a day stands, from 1900 to 2100, or the last one of all, 31 December 9999. */
  days: number
  different: number
}

/** 4 November 2026, as it stands there. */
export const DAY_AS: Record<WrittenDay, string> = { yyyymmdd: '20261104', 'yyyy-mm-dd': '2026-11-04' }

/** More questions are never asked about one table. Those come first whose column is called like a day. */
const MOST = 60
const AT_ONCE = 30
/** As short as a day, or nearly. */
const [EIGHT, TEN, SHORT] = [8, 10, 12]
/** So many of a hundred filled rows have to hold a day: in old data a few are wrong. */
const NEARLY_ALL = 98
/** So many different days are no accident in a column that is not called like one. */
const DIFFERENT = 10
/** A longer text is no day, whatever its column is called. */
const LONGEST = 255

const WORDS = new Set(['day', 'days', 'dt', 'tag', 'von', 'bis', 'from', 'until', 'since', 'seit', 'ab', 'begin', 'beginn', 'start', 'end', 'ende', 'due', 'on', 'am', 'fecha', 'jour', 'giorno', 'dia'])
/** What happened on that day. Alone it says too little, but the values of a long text are looked at for it. */
const DONE = new Set(['posted', 'shipped', 'created', 'changed', 'updated', 'paid', 'ordered', 'delivered', 'received', 'signed', 'closed', 'opened', 'valid', 'gebucht', 'geliefert', 'erstellt', 'angelegt', 'geaendert', 'bezahlt', 'bestellt', 'erhalten', 'geschlossen', 'gueltig', 'gultig'])
/** Not `update`, `candidate`, `mandate`. */
const ENDS = /(?:dat|datum|(?<!up|candi|man|vali)date|begda|endda|tag|fecha)$/
/** `ABGDAT`, `Faellig am`, `valid_from`, `invoice_date`. */
export const isCalledLikeDay = (name: string): boolean => { const words = wordsOf(name); return words.some((word) => WORDS.has(word) || ENDS.test(word)) }

/** A text of any length that no database puts into groups. */
const isOfAnyLength = (type: string): boolean => /\b(?:n?clob|long|n?text|xml)\b|\(max\)/i.test(type)

/** The columns of which the catalogue leaves open whether they hold days. */
export function dayQuestions(engine: DatabaseReader['engine'], table: TableDescription): DayQuestion[] {
  const isOnlyKey = ({ name }: ColumnDescription) => table.primaryKey?.length === 1 && table.primaryKey[0] === name
  const asked = table.columns.flatMap((column): (DayQuestion & { isCalled: boolean })[] => {
    const isCalled = isCalledLikeDay(column.name)
    const couldBe = isCalled || wordsOf(column.name).some((word) => DONE.has(word))
    // the number of each row, counted up, is no day
    if (column.notAsked || column.choices !== undefined || column.counted === true || (isOnlyKey(column) && !isCalled)) return []
    const one = (written: WrittenDay) => ({ column, written, isCalled })
    switch (column.kind) {
      case 'integer': return /^(?:small|tiny)int\b/i.test(column.type) ? [] : [one('yyyymmdd')]
      case 'decimal': return isCalled ? [one('yyyymmdd')] : []
      case 'text': {
        if (isOfAnyLength(column.type) && (engine === 'sqlserver' || engine === 'oracle')) return []
        const [length, isShort] = [column.maxLength ?? Infinity, column.maxLength !== undefined && column.maxLength <= SHORT]
        if (length < EIGHT || (!isShort && !(couldBe && (column.maxLength === undefined || length <= LONGEST)))) return []
        return length < TEN ? [one('yyyymmdd')] : [one('yyyymmdd'), one('yyyy-mm-dd')]
      }
      default: return []
    }
  })
  return [...asked.filter(({ isCalled }) => isCalled), ...asked.filter(({ isCalled }) => !isCalled)].slice(0, MOST).map(({ column, written }) => ({ column, written }))
}

/** What the readers ask. `part`: some rows of the table with these columns, as the reader takes them for its other questions. */
export async function countDays(connection: SqlConnection, engine: AskedEngine, asked: readonly DayQuestion[], part: (columns: string) => string): Promise<DayAnswer[]> {
  const sql = QUESTION_SQL[engine]
  const names = [...new Set(asked.map(({ column }) => column.name))]
  const sums = asked.flatMap(({ column, written }, index) => {
    const name = `v${names.indexOf(column.name)}`
    const isNumber = column.kind !== 'text'
    const [as, line] = [isNumber ? name : sql.text(name, column), isNumber || written === 'yyyymmdd' ? '' : '-']
    const say = (...parts: [string, string, string]) => (isNumber ? parts.join('') : `'${parts.join(line)}'`)
    const none = isNumber ? '0, 99999999' : `'0', '00000000', '99999999', '0000-00-00', '9999-99-99'`
    const isFilled = `${sql.hasValue(name, column)} and ${as} not in (${none})`
    const isDay = `${sql.writtenDay(name, column, written).day} is not null and (${as} between ${say('1900', '01', '01')} and ${say('2100', '12', '31')} or ${as} = ${say('9999', '12', '31')})`
    return [`sum(case when ${isFilled} then 1 else 0 end) as ${sql.quoted(`f${index}`)}`, `sum(case when ${isDay} then 1 else 0 end) as ${sql.quoted(`d${index}`)}`, `count(distinct case when ${isDay} then ${as} end) as ${sql.quoted(`n${index}`)}`]
  })
  const [row] = await connection.query(`with part as (${part(names.map((name, at) => `f.${sql.quoted(name)} as v${at}`).join(', '))}) select ${sums.join(', ')} from part`, [])
  return asked.map((_, index) => ({ filled: asNumber(row![`f${index}`]), days: asNumber(row![`d${index}`]), different: asNumber(row![`n${index}`]) }))
}

const areDays = ({ name }: ColumnDescription, { filled, days, different }: DayAnswer): boolean => days > 0 && days * 100 >= filled * NEARLY_ALL && (different >= DIFFERENT || isCalledLikeDay(name))

/** What the values say about the days of a table, by column. Where the database gives no answer in time, a column stays what its type says. */
export type DaysOfTable = Record<string, NonNullable<ColumnDescription['written']>>

export async function findDays(reader: DatabaseReader, table: TableDescription): Promise<DaysOfTable> {
  if (!reader.writtenDays || !table.readable) return {}
  const asked = dayQuestions(reader.engine, table)
  const found = new Map<string, NonNullable<ColumnDescription['written']>>()
  for (let at = 0; at < asked.length; at += AT_ONCE) {
    const part = asked.slice(at, at + AT_ONCE)
    const answers = await reader.writtenDays(table, part)
    for (const [index, answer] of (answers ?? []).entries()) {
      const { column, written } = part[index]!
      if (areDays(column, answer)) found.set(column.name, { as: written, filled: answer.filled, odd: answer.filled - answer.days })
    }
  }
  return Object.fromEntries(found)
}

/** The table with its days. A day is none of a few choices, and eight digits of it are no number of a person. */
export function withDays(table: TableDescription, days: DaysOfTable | undefined): TableDescription {
  const known = new Map(Object.entries(days ?? {}))
  if (known.size === 0) return table
  return { ...table, columns: table.columns.map((column) => {
    const written = known.get(column.name)
    if (!written) return column
    const { examples: _examples, aboutPerson: _about, ...others } = column
    return { ...others, written }
  }) }
}

/** What the columns hold, whatever their type is. For everything that goes by the meaning of a column. A query needs the type. */
export const asDays = (table: TableDescription): TableDescription => (table.columns.some(({ written }) => written) ? { ...table, columns: table.columns.map((column) => (column.written ? { ...column, kind: 'date' } : column)) } : table)
export const holdsDay = ({ kind, written }: Pick<ColumnDescription, 'kind' | 'written'>): boolean => kind === 'date' || written !== undefined
