/**
 * Which numbers of the map a person names in their words, and which of these words mean more than one thing in it (#2465). A number that the company has approved
 * goes before a column of the same name, so nobody is asked about that, and neither about a word whose meaning the other words of the question tell.
 */
import { rightsOf } from '../meanings/index.ts'
import { openColumns, type Askable, type AskableTable } from './askable.ts'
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
}
/** By the word as `fold` writes it, the meaning that a person chose for it: `number/turnover`, `object/order#net_amount`. */
export type ChosenWords = ReadonlyMap<string, string>
export const meaningKey = ({ kind, id, field }: Pick<Meaning, 'kind' | 'id' | 'field'>): string => `${kind}/${id}${field === null ? '' : `#${field}`}`
/** `tells`: words that are not its name and say all the same that it is meant, such as the table of a column. */
interface Called { meaning: Meaning; words: string[]; tells: string[] }

const unique = (words: readonly string[]): string[] => [...new Map(words.map((word) => [fold(word), word])).values()].filter((word) => wordsOf(word).length > 0)
const numbersOf = ({ numbers, overThings }: Askable): Called[] => [...numbers, ...(overThings?.numbers ?? [])].map(({ id, name, title, description, also }) => ({
  meaning: { kind: 'number', id, field: null, name, title, description }, words: unique([title, ...also]), tells: [name.replaceAll('_', ' ')],
}))
/** The tables of the sources that are a part of a thing are that thing. */
function tablesOf({ tables }: Askable): Called[] {
  const inThings = new Set(tables.flatMap(({ thing }) => thing?.parts.map(({ table }) => table.id) ?? []))
  return tables.filter(({ id, thing }) => thing || !inThings.has(id)).map(({ id, name, title, description, also, thing }) => ({ meaning: { kind: thing ? 'thing' : 'object', id, field: null, name, title, description }, words: unique([title, ...also]), tells: [name.replaceAll('_', ' ')] }))
}
function columnsOf(table: AskableTable): Called[] {
  return openColumns(table).filter((column) => rightsOf(table.fields[column]!).includes('add_up')).map((column) => {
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
/** Where one of them is told from the others by a word of the question, such as "north" of "Turnover north" and "Turnover south", it is that one. */
function saidWhich(means: readonly Called[], question: Question): Called[] {
  const words = means.map((one) => new Set([...one.words, ...one.tells].flatMap(wordsOf).filter((word) => word.length > 2)))
  const told = means.filter((_, at) => [...words[at]!].some((word) => question.has(word) && !words.some((others, other) => other !== at && others.has(word))))
  return told.length === 1 ? told : [...means]
}

/** `said`: the words of the person. `chosen`: a word of the question that says which one goes before what they chose once. */
export function meantBy(askable: Askable, said: readonly string[], chosen: ChosenWords = new Map()): Meant {
  const question = new Question(said)
  const numbers = named(numbersOf(askable), question)
  const several: Meant['several'] = []
  const settled: Meant['settled'] = []
  const left = new Map(numbers.map(({ meaning }) => [meaning.id, meaning]))
  const ask = (all: readonly Called[]): void => {
    const byWord = new Map<string, { word: string; means: Called[] }>()
    for (const one of all) for (const word of one.words) if (question.has(word)) { const key = fold(word); const known = byWord.get(key) ?? { word, means: [] }; known.means.push(one); byWord.set(key, known) }
    const seen = new Set<string>()
    const itIs = (means: readonly Called[], { meaning: one }: Called): void => { for (const { meaning } of means) if (meaning !== one) left.delete(meaning.id) }
    for (const { word, means } of byWord.values()) {
      if (means.length < 2) continue
      const which = saidWhich(means, question)
      if (which.length === 1) { itIs(means, which[0]!); continue }
      const before = which.find(({ meaning }) => meaningKey(meaning) === chosen.get(fold(word)))
      if (before) { itIs(means, before); settled.push({ word, means: before.meaning }); continue }
      const key = which.map(({ meaning }) => meaningKey(meaning)).sort().join(' ')
      if (!seen.has(key)) { seen.add(key); several.push({ word, means: which.map(({ meaning }) => meaning) }) }
    }
  }
  ask(numbers)
  // a word that is an approved number is asked about no more
  const isNumber = new Set(numbers.flatMap(({ words }) => words.filter((word) => question.has(word)).map(fold)))
  const without = (all: readonly Called[]): Called[] => all.map((one) => ({ ...one, words: one.words.filter((word) => !isNumber.has(fold(word))) }))
  ask(without(named(tablesOf(askable), question)))
  ask(without(askable.tables.flatMap(columnsOf)))
  return { numbers: [...left.values()], several, settled }
}
