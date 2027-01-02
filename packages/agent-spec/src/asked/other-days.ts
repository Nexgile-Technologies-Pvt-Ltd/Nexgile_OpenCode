/**
 * "How many jobs were finished in December?" and the number counts the jobs that were planned for December, because that is the day by which it goes (#2481). It gave 34, and 32 were finished. The name
 * of a day says what happened on it, and here the question names another day of the same rows than the query goes by.
 */
import { rightsOf } from '../meanings/index.ts'
import { nameWords } from '../names/index.ts'
import type { ObjectField } from '../schema/objects.ts'
import type { Askable, AskableTable } from './askable.ts'
import type { CheckedQuestion } from './check.ts'
import { isDay } from './slips.ts'
import { columnsNamed } from './usual.ts'
import { isFormOf, wasDone, wordsOf } from './words.ts'

/** In the names of days, and they say nothing of what happened: "last month" asks for no "last contact". */
const OF_ANY_DAY = new Set((
  'date dates day days time times timestamp datetime month year week last next first from until since valid start begin begins ended over with this that into when '
  + 'datum tage zeit zeitpunkt monat jahr woche letzte letzter letztes naechste nachste erste erster gueltig gultig fecha hora jour heure dernier derniere data giorno ultima ultimo primo proxima proximo primeira primeiro'
).split(' '))
/** `during('2026-12')` and `date_trunc('month')` name no column: they go by the day of the number. */
const DURING_ITS_DAY = /\bduring\s*\(\s*'[^']*'(?:\s*,\s*'[^']*')*\s*\)/i
const BY_ITS_DAY = /\b(?:during|date_trunc|extract)\s*\(\s*'[^']*'\s*\)/i

export interface OtherDay {
  /** The day by which the query goes, as people call it. */
  by: string
  /** The one that the question names, by the names that a query has for it. */
  table: string
  column: string
  /** The word of the question. */
  word: string
  /** The word stands in a question from which this one goes on, and not in this one. */
  isOfBefore: boolean
}
const wordsOfDay = (name: string, { title }: ObjectField): string[] => [...nameWords(name), ...(title === undefined ? [] : nameWords(title))].flatMap(wordsOf).filter((word) => word.length > 3 && !OF_ANY_DAY.has(word))
const isSaid = (word: string, name: string): boolean => isFormOf(word, name) || wasDone(word, name)
/**
 * The query without the names that it gives its own columns. `SELECT jobs AS jobs_finished … WHERE during('2026-12')` goes by the day of the plan as much as `SELECT jobs`, and with "finished" in that
 * name nobody heard of it: 168 in place of 169 (#2481).
 */
export function withoutOwnNames(text: string): string {
  const given = new Set([...text.matchAll(OWN_NAME)].flatMap(([, name]) => (name === undefined ? [] : [plain(name)])))
  // ORDER BY names the column once more
  return given.size === 0 ? text : text.replace(WORD_OF_QUERY, (found) => (!found.startsWith("'") && given.has(plain(found)) ? ' ' : found))
}
const plain = (name: string): string => name.replaceAll('"', '').toLowerCase()
const OWN_NAME = /'(?:[^']|'')*'|\bas\s+("[^"]*"|[\p{L}_][\p{L}\p{M}\p{N}_]*)/giu
const WORD_OF_QUERY = /'(?:[^']|'')*'|"[^"]*"|[\p{L}_][\p{L}\p{M}\p{N}_]*/gu

/**
 * `left`: the words of the question that the query says nothing about (`wordsLeft`). `text`: the query as it was written. `before`: the same of the questions from which it goes on. "By team please" after
 * the jobs that were finished in December came by the day of the plan (#2557). `asking`: the question itself, whose own day goes before theirs.
 */
export function otherDayIn(left: readonly string[], text: string, question: CheckedQuestion, askable: Askable, { before = [], asking = '' }: { before?: readonly string[]; asking?: string } = {}): OtherDay | null {
  const named = columnsNamed(text)
  for (const { table, column } of daysOf(text, question, askable, named)) {
    const own = wordsOfDay(column, table.fields[column]!)
    for (const [other, field] of Object.entries(table.fields)) {
      if (other === column || named.has(other.toLowerCase()) || !isDay(field) || field.personal === true || !rightsOf(field).includes('show')) continue
      const isOfOther = (one: string): boolean => one.length > 3 && !OF_ANY_DAY.has(one) && wordsOfDay(other, field).some((name) => isSaid(one, name)) && !own.some((name) => isSaid(one, name))
      const said = left.find(isOfOther)
      const word = said ?? (wordsOf(asking).some((one) => own.some((name) => isSaid(one, name))) ? undefined : before.find(isOfOther))
      if (word !== undefined) return { by: table.fields[column]!.title ?? column, table: table.name, column: other, word, isOfBefore: said === undefined }
    }
  }
  return null
}

export interface TwoDays {
  /** The number whose day chooses the time, and that day, as people call it. */
  number: string
  chosen: string
  /** The day of the same rows by which there is a line each, and its name in a query. */
  line: string
  column: string
  /** The word of the question that names this one. Null: it names none of the two. */
  word: string | null
}
/**
 * "On time by month of 2026" as `date_trunc('month', ordered_on) … WHERE during('2026')` (#2481): the time is that in which the orders left, and each line has those that were ordered in its month. Nobody
 * asks for that, and the lines look like months of one and the same day. Null: both go by one day, or the query names the day of its time. `asking`: the question, which may name one of them.
 */
export function twoDaysIn(text: string, { tables: used, keys, used: { numbers } }: CheckedQuestion, { tables, numbers: all, overThings }: Askable, asking = ''): TwoDays | null {
  if (!DURING_ITS_DAY.test(text)) return null
  for (const key of keys) {
    if (key.kind !== 'part') continue
    const dot = key.field.lastIndexOf('.')
    const [of, line] = [key.field.slice(0, dot), key.field.slice(dot + 1)]
    const table = tables.find(({ id }) => id === (used.find(({ as }) => as === of)?.id ?? of))
    if (!table || !isDay(table.fields[line])) continue
    for (const { id, name, table: own, written: { day } } of [...all, ...(overThings?.numbers ?? [])]) {
      if (day === undefined || !numbers.includes(id)) continue
      const at = day.lastIndexOf('.')
      const chosen = day.slice(at + 1)
      if (!(at < 0 ? table.id === own : table.name === day.slice(0, at)) || chosen === line || !isDay(table.fields[chosen])) continue
      const [ofLine, ofTime] = [line, chosen].map((one) => wordsOfDay(one, table.fields[one]!)) as [string[], string[]]
      const word = wordsOf(asking).find((one) => one.length > 3 && !OF_ANY_DAY.has(one) && ofLine.some((its) => isSaid(one, its)) && !ofTime.some((its) => isSaid(one, its)))
      return { number: name, chosen: table.fields[chosen]!.title ?? chosen, line: table.fields[line]!.title ?? line, column: line, word: word ?? null }
    }
  }
  return null
}

/** The days by which a query goes: those that it names, and that of its numbers where it names none. */
function daysOf(text: string, { tables: used, used: { numbers } }: CheckedQuestion, { tables, numbers: all, overThings }: Askable, named: ReadonlySet<string>): Array<{ table: AskableTable; column: string }> {
  const found = tables.filter(({ id }) => used.some((one) => one.id === id)).flatMap((table) => Object.keys(table.fields).filter((name) => named.has(name.toLowerCase()) && isDay(table.fields[name])).map((column) => ({ table, column })))
  if (!BY_ITS_DAY.test(text)) return found
  const ofNumbers = [...all, ...(overThings?.numbers ?? [])].flatMap(({ id, table: own, written: { day } }) => {
    if (day === undefined || !numbers.includes(id)) return []
    const dot = day.lastIndexOf('.')
    const column = day.slice(dot + 1)
    const table = tables.find((one) => (dot < 0 ? one.id === own : one.name === day.slice(0, dot)))
    return table && isDay(table.fields[column]) ? [{ table, column }] : []
  })
  return [...found, ...ofNumbers]
}
