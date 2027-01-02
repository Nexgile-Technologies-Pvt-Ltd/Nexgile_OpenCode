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
const BY_ITS_DAY = /\b(?:during|date_trunc|extract)\s*\(\s*'[^']*'\s*\)/i

export interface OtherDay {
  /** The day by which the query goes, as people call it. */
  by: string
  /** The one that the question names, by the names that a query has for it. */
  table: string
  column: string
  /** The word of the question. */
  word: string
}
const wordsOfDay = (name: string, { title }: ObjectField): string[] => [...nameWords(name), ...(title === undefined ? [] : nameWords(title))].flatMap(wordsOf).filter((word) => word.length > 3 && !OF_ANY_DAY.has(word))
const isSaid = (word: string, name: string): boolean => isFormOf(word, name) || wasDone(word, name)

/** `left`: the words of the question that the query says nothing about (`wordsLeft`). `text`: the query as it was written. */
export function otherDayIn(left: readonly string[], text: string, question: CheckedQuestion, askable: Askable): OtherDay | null {
  const named = columnsNamed(text)
  for (const { table, column } of daysOf(text, question, askable, named)) {
    const own = wordsOfDay(column, table.fields[column]!)
    for (const [other, field] of Object.entries(table.fields)) {
      if (other === column || named.has(other.toLowerCase()) || !isDay(field) || field.personal === true || !rightsOf(field).includes('show')) continue
      const word = left.find((one) => one.length > 3 && !OF_ANY_DAY.has(one) && wordsOfDay(other, field).some((name) => isSaid(one, name)) && !own.some((name) => isSaid(one, name)))
      if (word !== undefined) return { by: table.fields[column]!.title ?? column, table: table.name, column: other, word }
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
