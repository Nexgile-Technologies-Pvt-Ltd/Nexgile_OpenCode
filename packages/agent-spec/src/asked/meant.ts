/**
 * Which numbers of the map a person names in their words, and which of these words mean more than one thing in it (#2465). A number that the company has approved
 * goes before a column of the same name, so nobody is asked about that, and neither about a word whose meaning the other words of the question tell.
 */
import { rightsOf } from '../meanings/index.ts'
import { openColumns, type Askable, type AskableTable } from './askable.ts'
import { placeOf } from './things.ts'
import { fold, Question, wordsOf } from './words.ts'

/** What a word can mean: a number, a thing, a table of one source, or a column of a table. */
export interface Meaning {
  kind: 'number' | 'thing' | 'object'
  id: string
  /** With it, the column of this table. */
  field: string | null
  /** In a query: `turnover`, `order.net_amount`. */
  name: string
  title: string
  description: string | null
}
export interface Meant {
  /** The numbers that the words name. A longer name goes before the shorter one in it: "turnover per customer" is not "turnover". */
  numbers: Meaning[]
  /** Words of the question that mean several things, and nothing in it says which. */
  several: Array<{ word: string; means: Meaning[] }>
  /** Words that mean several things, and what each of them means for this person, who chose it before. */
  settled: Array<{ word: string; means: Meaning }>
  /** Words that mean several things, and the one of them that the other words of the question tell, such as "the pieces that we sold". */
  clear: Array<{ word: string; means: Meaning }>
}
/** By the word as `fold` writes it, the meaning that a person chose for it: `number/turnover`, `object/order#net_amount`. */
export type ChosenWords = ReadonlyMap<string, string>
export const meaningKey = ({ kind, id, field }: Pick<Meaning, 'kind' | 'id' | 'field'>): string => `${kind}/${id}${field === null ? '' : `#${field}`}`
/** `tells`: words that are not its name and say all the same that it is meant, such as the table of a column. */
export interface Called { meaning: Meaning; words: string[]; tells: string[] }

const unique = (words: readonly string[]): string[] => [...new Map(words.map((word) => [fold(word), word])).values()].filter((word) => wordsOf(word).length > 0)
export const numbersOf = ({ numbers, overThings }: Askable): Called[] => [...numbers, ...(overThings?.numbers ?? [])].map(({ id, name, title, description, also }) => ({
  meaning: { kind: 'number', id, field: null, name, title, description }, words: unique([title, ...also]), tells: [name.replaceAll('_', ' ')],
}))
/** The tables of the sources that are a part of a thing are that thing. */
export function tablesOf({ tables }: Askable): Called[] {
  const inThings = new Set(tables.flatMap(({ thing }) => thing?.parts.map(({ table }) => table.id) ?? []))
  return tables.filter(({ id, thing }) => thing || !inThings.has(id)).map(({ id, name, title, description, also, thing }) => ({ meaning: { kind: thing ? 'thing' : 'object', id, field: null, name, title, description }, words: unique([title, ...also]), tells: [name.replaceAll('_', ' ')] }))
}
/** Every column that a question may name. What a part adds to its thing is the column of that thing, and not a second one of the same name. */
export function columnsIn(tables: readonly AskableTable[]): Array<{ table: AskableTable; column: string }> {
  const all = tables.flatMap((table) => openColumns(table).map((column) => ({ table, column, place: placeOf(table, column) })))
  const inThings = new Set(all.flatMap(({ table, place: { object, field } }) => (table.thing ? [`${object}\n${field}`] : [])))
  return all.filter(({ table, column }) => table.thing || !inThings.has(`${table.id}\n${column}`))
}
function calledIn(tables: readonly AskableTable[]): Called[] {
  return columnsIn(tables).filter(({ table, column }) => rightsOf(table.fields[column]!).includes('add_up')).map(({ table, column }) => {
    const field = table.fields[column]!
    return { meaning: { kind: table.thing ? 'thing' : 'object', id: table.id, field: column, name: `${table.name}.${column}`, title: field.title ?? column.replaceAll('_', ' '), description: field.description ?? null }, words: unique([field.title ?? column.replaceAll('_', ' '), ...(field.also ?? [])]), tells: [table.title, ...table.also] }
  })
}

const isIn = (short: readonly string[], long: readonly string[]): boolean => short.length < long.length && ` ${long.join(' ')} `.includes(` ${short.join(' ')} `)
/** Those that the question names, by the longest words by which it does. */
function named(all: readonly Called[], question: Question): Array<Called & { by: string[] }> {
  const found = all.flatMap((one) => { const by = one.words.filter((word) => question.has(word) || question.hasHead(word)).map(wordsOf); return by.length === 0 ? [] : [{ ...one, by: by.reduce((a, b) => (b.length > a.length ? b : a)) }] })
  return found.filter(({ by }) => !found.some((other) => isIn(by, other.by)))
}
/** Its name in a query, as it stands in a question for whoever chose it from a list (offer.ts). */
export const byName = (name: string): string => `(${name})`
/** Where one of them is told from the others by its name, or by a word of the question, such as "north" of "Turnover north" and "Turnover south", it is that one. */
function saidWhich(means: readonly Called[], question: Question, said: readonly string[]): Called[] {
  const chosen = means.filter(({ meaning }) => said.some((text) => text.includes(byName(meaning.name))))
  if (chosen.length === 1) return chosen
  const words = means.map((one) => new Set([...one.words, ...one.tells].flatMap(wordsOf).filter((word) => word.length > 2)))
  const told = means.filter((_, at) => [...words[at]!].some((word) => question.has(word) && !words.some((others, other) => other !== at && others.has(word))))
  return told.length === 1 ? told : [...means]
}

/** What stands under this key today. Null: nothing, or nothing that this person may ask. */
export function meaningOf(askable: Askable, key: string): Meaning | null {
  const [, kind, id, field = null] = /^(number|thing|object)\/([^#]+)(?:#(.+))?$/.exec(key) ?? []
  const all = kind === 'number' ? numbersOf(askable) : field === null ? tablesOf(askable) : askable.tables.filter((table) => table.id === id).flatMap((table) => calledIn([table]))
  return all.find(({ meaning }) => meaningKey(meaning) === key)?.meaning ?? null
}
/** What sets it apart from another one of the same title, in the words of the map. */
export const aboutOf = (askable: Askable, { kind, id, field, description }: Meaning): string | null =>
  description ?? (kind !== 'number' && field === null ? null : (askable.tables.find((table) => table.id === (kind === 'number' ? askable.numbers.find((number) => number.id === id)?.table : id))?.title ?? null))

/** `said`: the words of the person. `chosen`: a word of the question that says which one goes before what they chose once. */
export function meantBy(askable: Askable, said: readonly string[], chosen: ChosenWords = new Map()): Meant {
  const question = new Question(said)
  const numbers = named(numbersOf(askable), question)
  const several: Meant['several'] = []
  const settled: Meant['settled'] = []
  const clear: Meant['clear'] = []
  const left = new Map(numbers.map(({ meaning }) => [meaning.id, meaning]))
  const ask = (all: readonly Called[]): void => {
    const byWord = new Map<string, { word: string; means: Called[] }>()
    for (const one of all) for (const word of one.words) if (question.has(word)) { const key = fold(word); const known = byWord.get(key) ?? { word, means: [] }; known.means.push(one); byWord.set(key, known) }
    const itIs = (means: readonly Called[], { meaning: one }: Called): void => { for (const { meaning } of means) if (meaning !== one) left.delete(meaning.id) }
    // two words for the same things, such as "turnover" and "sales", are one question
    const open = new Map<string, Array<{ word: string; means: Called[] }>>()
    for (const { word, means } of byWord.values()) {
      if (means.length < 2) continue
      const which = saidWhich(means, question, said)
      if (which.length === 1) { itIs(means, which[0]!); clear.push({ word, means: which[0]!.meaning }); continue }
      const key = which.map(({ meaning }) => meaningKey(meaning)).sort().join(' ')
      open.set(key, [...(open.get(key) ?? []), { word, means: which }])
    }
    for (const words of open.values()) {
      const { word, means } = words[0]!
      const before = words.flatMap((one) => one.means.filter(({ meaning }) => meaningKey(meaning) === chosen.get(fold(one.word))).map((of) => ({ word: one.word, of })))[0]
      if (before) { itIs(means, before.of); settled.push({ word: before.word, means: before.of.meaning }) }
      else several.push({ word, means: means.map(({ meaning }) => meaning) })
    }
  }
  ask(numbers)
  // a word that is an approved number is asked about no more
  const isNumber = new Set(numbers.flatMap(({ words }) => words.filter((word) => question.has(word)).map(fold)))
  const without = (all: readonly Called[]): Called[] => all.map((one) => ({ ...one, words: one.words.filter((word) => !isNumber.has(fold(word))) }))
  ask(without(named(tablesOf(askable), question)))
  ask(without(calledIn(askable.tables)))
  return { numbers: [...left.values()], several, settled, clear }
}
