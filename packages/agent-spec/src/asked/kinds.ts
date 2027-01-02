/**
 * "How many repairs did the workshop open?" counted all 1,965 jobs, and 1,000 of them are inspections, recalls and damages (#2519). That a job is a repair stands in its column "Kind", the map has only
 * the name of that column, and nothing looks wrong. What stands there only the source can say. So here is which columns a query did not look at, and whether a word of the question stands in one.
 */
import { rightsOf } from '../meanings/index.ts'
import { isCurrency, nameWords } from '../names/index.ts'
import type { Askable, AskableTable } from './askable.ts'
import type { CheckedQuestion } from './check.ts'
import { markOf } from './marked.ts'
import { isMark, isNamed, isOfToday, isState, lookedAt } from './unexplained.ts'
import { columnsNamed, ledTo, usualOf } from './usual.ts'
import { isFormOf, isWordFor, wasDone, wordsOf } from './words.ts'
import { isDense } from '../writing/index.ts'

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
  /** What somebody has written about the column. "Which kind of customer this is" says nothing of "B" (`explainsCodes`). */
  description: string | null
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
    return [{ table: table.name, column, title: field.title ?? column, of: table.title, known: known.length === 0 ? null : known, description: field.description ?? null }]
  }))
}

/**
 * "Turnover with companies" counted over the bills of everybody: that a customer is a company stands in the "Kind" of the customer, as "B", and the query never comes near the customers. Here are the
 * columns of this kind that nobody has explained, of the tables of which each row of the query has one. Empty when each word of the question is called so somewhere in the map: then a model knows where to
 * look. `left`: `wordsLeft`, without the words in which people ask.
 */
export function kindsBehind(left: readonly string[], text: string, question: CheckedQuestion, askable: Askable): KindColumn[] {
  const { tables, numbers, overThings } = askable
  const names = [...tables.flatMap(({ name, title, also, fields }) => [name, title, ...also, ...Object.entries(fields).flatMap(([column, field]) => [column, field.title ?? ''])]), ...[...numbers, ...(overThings?.numbers ?? [])].flatMap(({ name, title, also }) => [name, title, ...also])]
  const known = [...new Set(names.flatMap(nameWords).flatMap(wordsOf))]
  if (left.every((word) => known.some((one) => isMeant(word, one)))) return []
  const here = new Set([...question.tables, ...(question.chosen ?? []).flatMap((one) => one.tables)].map(({ id }) => id))
  const behind = [...ledTo(askable, question.tables.map(({ id }) => id))].filter((id) => !here.has(id))
  // a customer stands there as the thing and as the table of each system that has them, and is asked about once
  const inThings = new Set(tables.flatMap(({ id, thing }) => (thing && behind.includes(id) ? thing.parts.map(({ table }) => table.id) : [])))
  const far = { ...question, tables: behind.filter((id) => !inThings.has(id)).map((id) => ({ as: id, id, isOptional: false, on: null })), chosen: [] }
  return kindsIn(text, far, askable).filter((one) => one.known === null)
}

/**
 * "Turnover with mobile cranes" counted over everything: that a machine is a mobile crane stands in its class, four links away from the bill. Here are the columns of this kind in every table of the same
 * sources that the query does not use.
 */
export function kindsElsewhere(text: string, question: CheckedQuestion, askable: Askable): KindColumn[] {
  const used = askable.tables.filter(({ id }) => [...question.tables, ...(question.chosen ?? []).flatMap((one) => one.tables)].some((one) => one.id === id)).flatMap((one) => [one, ...(one.thing?.parts.map(({ table }) => table) ?? [])])
  const far = askable.tables.filter(({ id, thing, connection }) => !thing && used.every((one) => one.id !== id) && used.some((one) => one.connection === connection))
  return kindsIn(text, { ...question, tables: far.map(({ id }) => ({ as: id, id, isOptional: false, on: null })), chosen: [] }, askable)
}

/**
 * "How many kWh of gas did we bill?" counted every bill of the customers who have a contract for gas, with their electricity in it (#2481). Each line of a bill says itself whether it is gas, and the query
 * chose by the contracts. Here are the kinds of the rows that are counted or added up, also where a number of the company has them, and the words of the question by which the query chooses elsewhere.
 */
export function kindsCounted(asking: string, text: string, question: CheckedQuestion, askable: Askable): { kinds: KindColumn[]; words: string[] } {
  const said = [...text.matchAll(/'((?:[^']|'')*)'/g)].flatMap(([, value]) => wordsOf(value!)).filter((word) => /\p{L}{3}/u.test(word))
  const words = [...new Set(wordsOf(asking))].filter((word) => said.some((one) => isSame(one, word)))
  if (words.length === 0) return { kinds: [], words }
  const counted = new Set(lookedAt(text, question, askable).rows.map(({ id }) => id))
  const own = askable.tables.filter(({ id }) => counted.has(id))
  const things = askable.tables.filter(({ thing }) => thing?.parts.length === 1 && counted.has(thing.parts[0]!.table.id) && !own.some(({ id }) => id === thing.parts[0]!.table.id))
  return { kinds: kindsIn(text, { ...question, tables: [...own, ...things].map(({ id }) => ({ as: id, id, isOptional: false, on: null })), chosen: [] }, askable), words }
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
  return [...new Set(wordsOf(asking))].filter((word) => (word.length > 2 || isDense(word)) && !said.some((one) => isSame(one, word)))
}

/** `isUsual`: it says that a row still holds, such as `active`. Every good query looks at it, and whoever reads the number has to know it. */
export type FlagColumn = Omit<KindColumn, 'known'> & { isUsual: boolean }
/**
 * The columns with yes or no of which a query takes only the rows with yes, and of which the question says no word: "Combien de gros clients avons-nous ?" came as the 292 key accounts. "Large" is not
 * "key account", and "grands comptes" is: which of the two it is only whoever asked knows, and nothing on the card said that there was a choice.
 */
export function flagsUnsaid(asking: string, text: string, question: CheckedQuestion, askable: Askable): FlagColumn[] {
  const ids = new Set([...question.tables, ...(question.chosen ?? []).flatMap(({ tables }) => tables)].map(({ id }) => id))
  const tables = askable.tables.filter(({ id }) => ids.has(id))
  const said = wordsOf(asking)
  const isSaid = (words: string): boolean => wordsOf(words).some((word) => word.length > 2 && said.some((one) => isIn(one, word)))
  // "the customers with a person of their own" says nothing of the customers
  const names = tables.flatMap(({ name, title, also }) => [name, title, ...also]).flatMap(wordsOf)
  const own = (description: string): string => wordsOf(description).filter((word) => word.length > 3 && !names.some((name) => isSame(name, word))).join(' ')
  const plain = text.replace(/'(?:[^']|'')*'/g, "''").replaceAll('"', '')
  return tables.flatMap((table) => Object.entries(table.fields).flatMap(([column, field]): FlagColumn[] => {
    const isUsual = isMark(column, field)
    // what most numbers of the company take too is no choice of this query
    if (field.type !== 'boolean' || (isUsual && (isOfToday(column, field) || markOf(column, field, table)?.isWith !== false || usualOf(askable, table.id).some((one) => columnsNamed(one).has(column.toLowerCase()))))) return []
    const isChosen = new RegExp(`\\b(?:where|and|or|on|when)\\s+\\(*\\s*(?:\\w+\\.)?${column}\\b(?!\\s*(?:=\\s*false|=\\s*0|<>|!=|is\\s+(?:not\\s+true|null|false|not\\s+null)))`, 'iu').test(plain)
    if (!isChosen || [column.replaceAll('_', ' '), field.title ?? '', ...(field.also ?? []), own(field.description ?? '')].some(isSaid)) return []
    return [{ table: table.name, column, title: field.title ?? column, of: table.title, description: field.description ?? null, isUsual }]
  }))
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
