/**
 * "How many repairs did the workshop open?" counted all 1,965 jobs, and 1,000 of them are inspections, recalls and damages (#2519). That a job is a repair stands in its column "Kind", the map has only
 * the name of that column, and nothing looks wrong. What stands there only the source can say. So here is which columns a query did not look at, and whether a word of the question stands in one.
 */
import { rightsOf } from '../meanings/index.ts'
import { isCurrency, nameWords } from '../names/index.ts'
import type { Askable, AskableTable } from './askable.ts'
import type { CheckedQuestion } from './check.ts'
import { isNamed, isState, lookedAt } from './unexplained.ts'
import { isFormOf, isWordFor, wasDone, wordsOf } from './words.ts'

const KINDS = new Set((
  'kind type category class classification art typ kategorie klasse gattung sorte gruppe group reason grund genre categorie classe nature motif raison tipo clase categoria motivo razon razao gruppo grupo soort groep reden '
  // what a call, a ticket or a visit was about. A subject is what somebody wrote, and seldom twice the same
  + 'topic thema sujet tema argomento onderwerp anliegen cause ursache causa purpose zweck '
  // what stands on the lines of an invoice: the rent, the transport, the insurance
  + 'article artikel item product produkt service leistung articulo articolo artigo produit producto prodotto produto prestation'
).split(' '))
/** "deliveries" and "delivery" too. */
const isSame = (one: string, other: string): boolean => isFormOf(one, other) || isFormOf(one.replace(/ies$/, 'y'), other.replace(/ies$/, 'y'))
/** "Mieterlöse" and "Transportkosten" name "Miete" and "Transport": German writes such words together. */
const isIn = (said: string, value: string): boolean => isSame(said, value) || (said.length > value.length && isWordFor(said, value))
/** And "customers who complained" the calls about a complaint. */
const isMeant = (said: string, value: string): boolean => isIn(said, value) || wasDone(said, value)
/** A column by which the rows of a table are of several kinds. */
export interface KindColumn {
  /** By the names that a query has for both. */
  table: string
  column: string
  title: string
  of: string
  /** What stands there, when the map says it: each value, with what people call it. Null: only the source knows. */
  known: Array<{ value: string; word: string }> | null
}

/** The columns of this kind of the tables that a query goes through, also inside of EXISTS, at which it does not look. `text`: the query as it was written. */
export function kindsIn(text: string, question: CheckedQuestion, askable: Askable): KindColumn[] {
  const { named } = lookedAt(text, question, askable)
  const ids = new Set([...question.tables, ...(question.chosen ?? []).flatMap(({ tables }) => tables)].map(({ id }) => id))
  return askable.tables.filter(({ id }) => ids.has(id)).flatMap((table) => Object.entries(table.fields).flatMap(([column, field]): KindColumn[] => {
    const rights = rightsOf(field)
    if (field.type !== 'string' || field.format !== undefined || field.personal === true || !rights.includes('show') || !rights.includes('group') || rights.includes('join')) return []
    if (named.has(column.toLowerCase()) || table.key.includes(column)) return []
    // "in euros" asks for no kind of order, and "open" can be said of something else in the question
    if (isNamed(isCurrency, column, field) || isState(column, field)) return []
    const words = (field.value_words ?? []).flatMap(({ word, values }) => values.map((value) => ({ value: String(value), word })))
    const known = [...words, ...(field.enum ?? []).map((value) => ({ value: String(value), word: String(value) }))]
    if (known.length === 0 && ![column, field.title ?? ''].some((name) => nameWords(name).some((word) => KINDS.has(word)))) return []
    return [{ table: table.name, column, title: field.title ?? column, of: table.title, known: known.length === 0 ? null : known }]
  }))
}

/** The words of a question of which neither the query nor the names of what it uses say anything. */
export function wordsLeft(asking: string, text: string, question: CheckedQuestion, { tables, numbers, overThings }: Askable): string[] {
  const used = new Set([...question.tables, ...(question.chosen ?? []).flatMap((one) => one.tables)].map(({ id }) => id))
  const ofNumbers = new Set(question.used.numbers)
  const names = ({ name, title, also }: Pick<AskableTable, 'name' | 'title' | 'also'>): string[] => [name, title, ...also]
  const said = [
    text, ...tables.filter(({ id }) => used.has(id)).flatMap(names),
    ...[...numbers, ...(overThings?.numbers ?? [])].filter(({ id }) => ofNumbers.has(id)).flatMap((one) => [...names(one), one.description ?? '']),
  ].flatMap(wordsOf)
  return [...new Set(wordsOf(asking))].filter((word) => word.length > 2 && !said.some((one) => isSame(one, word)))
}

/** What a query calls a column of its answer, or a table. */
const AS = /\bas\s+("[^"]*"|[\p{L}_][\p{L}\p{N}_]*)/giu
const NAME = /[\p{L}_][\p{L}\p{N}_]*/gu
/**
 * The words of a question that stand in a name which says more than they do: a "Repair job" is every job, and a question for "repairs" can mean those that are repairs alone. So can the name that the
 * query itself gives a number, such as `sum(cost) AS repair_cost`. Whoever asks for "repair jobs" has said the whole name, and means what it is.
 */
export function wordsApart(asking: string, text: string, question: CheckedQuestion, { tables, numbers, overThings }: Askable): string[] {
  const asked = [...new Set(wordsOf(asking))]
  const used = new Set([...question.tables, ...(question.chosen ?? []).flatMap((one) => one.tables)].map(({ id }) => id))
  const ofNumbers = new Set(question.used.numbers)
  const named = [...tables.filter(({ id }) => used.has(id)), ...[...numbers, ...(overThings?.numbers ?? [])].filter(({ id }) => ofNumbers.has(id))]
  const names = named.flatMap(({ name, title, also }) => [name, title, ...also])
  const { whole = [], part = [] } = Object.groupBy(names.map(wordsOf), (words) => (words.every((word) => asked.some((one) => isSame(one, word))) ? 'whole' : 'part'))
  const called: string[] = []
  const rest = text.replace(AS, (_, name: string) => { called.push(name); return ' ' }).replace(NAME, (name) => (names.some((one) => one.toLowerCase() === name.toLowerCase()) ? ' ' : name))
  const [said, open] = [[...wordsOf(rest), ...whole.flat()], [...part.flat(), ...called.flatMap(wordsOf)]]
  return asked.filter((word) => word.length > 2 && open.some((one) => isSame(one, word)) && !said.some((one) => isSame(one, word)))
}
/** The value for which a question has a word, such as "repair" for "How many repairs …": all words of it stand in the question, and one of them is said nowhere else. `left`: `wordsLeft` and `wordsApart`. */
export function valueSaid(asking: string, left: readonly string[], values: ReadonlyArray<{ value: string; word: string }>): { value: string; word: string } | null {
  const said = wordsOf(asking)
  return values.find(({ word }) => {
    const own = wordsOf(word)
    return own.length > 0 && own.every((one) => one.length > 2 && said.some((other) => isMeant(other, one))) && own.some((one) => left.some((other) => isMeant(other, one)))
  }) ?? null
}
