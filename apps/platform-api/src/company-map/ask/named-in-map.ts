/**
 * What a small model overlooks in the map that it was given, and a program that reads the same lines sees (#2430): that the map has the words which it says nobody explained, and that it chose among
 * other things than the question does, and that it asks back in another language than the person wrote in.
 */
import { wordsOf } from '@nexgile/agent-spec/asked'
import { languageOf } from '@nexgile/shared/databases/asked-in'
import type { KeptNote } from '../../data-connections/notes.ts'
import type { TableNames } from '../across/told.ts'

/** "claim" and "claims", "client" and "clients": one of them is the other with at most two letters more. */
const isSame = (one: string, other: string): boolean => one === other || (Math.min(one.length, other.length) >= 4 && Math.abs(one.length - other.length) <= 2 && (one.startsWith(other) || other.startsWith(one)))
/** All words of `name` are among these, and it has more than one of them or is all that was said: "claims" alone explains nothing of "customers with an open claim". */
const isNamed = (name: readonly string[], words: readonly string[]): boolean => name.length > 0 && (name.length > 1 || words.length === 1) && name.every((own) => words.some((word) => isSame(own, word)))

/** What in the map has the words of which the model says that nobody explained them, as the map writes it. Null: nothing. `told`: the lines of the map that the model was given, so nothing that this person may not ask. */
export function namedInMap(told: string, words: string): { name: string; title: string } | null {
  const said = wordsOf(words)
  for (const line of told.split('\n')) {
    const [, name, title] = /^- ([\p{L}\p{N}_]+)(?: \([^)]*\))?: ([^.]{1,200})\./u.exec(line) ?? []
    if (name !== undefined && [name.replaceAll('_', ' '), title!].some((one) => isNamed(wordsOf(one), said))) return { name, title: title! }
  }
  return null
}

/**
 * "What is our fee per contract?" counted by an average that the model wrote itself, where the company has a number "Fee per contract" that somebody approved: its conditions are missing, and the card does
 * not name it. Only a name of several words, as for what is explained. The longest one counts: "open claims of this year" before "open claims". `told`: the lines of the map that the model was given,
 * `unit`: what it says that it counts. Null: no number is called so, or it counts other things than the question does, such as claims where customers with open claims are asked for.
 */
export function numberInMap(told: string, tables: readonly TableNames[], question: string, unit: string | null): { title: string; line: string; name: string } | null {
  const said = wordsOf(question)
  let isNumber = false
  let found: { title: string; line: string; name: string; length: number } | null = null
  for (const line of told.split('\n')) {
    if (!line.startsWith('- ')) { isNumber = line.startsWith('Numbers of the company'); continue }
    const [, name, counted, title, also] = (isNumber && /^- ([\p{L}\p{N}_]+)(?: \(in ([^)]*)\))?: ([^.]{1,200})\.(?:.*? Also called ([^.]{1,400})\.)?/u.exec(line)) || []
    if (name === undefined || title === undefined) continue
    const length = Math.max(0, ...[name.replaceAll('_', ' '), title, ...(also?.split(', ') ?? [])].map(wordsOf).filter((own) => own.length > 1 && isNamed(own, said)).map((own) => own.length))
    if (length > (found?.length ?? 1) && countsOthers(tables, unit, counted ?? null) === null) found = { title, line: line.slice(2), name, length }
  }
  return found && { title: found.title, line: found.line, name: found.name }
}

/** The table of the map that a question names: a small model said of "How many open claims do we have from customers in Germany?" that it is about nothing that stands in the sources. Null: it names none. */
export function askedAbout(tables: readonly TableNames[], question: string): string | null {
  const said = wordsOf(question)
  return tables.find(({ words }) => words.some((own) => { const all = wordsOf(own); return all.length > 0 && all.every((one) => said.some((word) => isSame(one, word))) }))?.name ?? null
}

/**
 * "Open opportunities of quiet customers" asked as customers without an order, where the map says that a quiet customer is one whom nobody has called. Only a name of several words: one alone, such as
 * "customer", stands in nearly every question. `numbers`: those of the company that the query uses. Null: no such word is in the question, or the query says it, or it is a table or a number of the map, whose name says what counts.
 */
export function explainedInMap({ notes, names, text }: { notes: { items: ReadonlyArray<Pick<KeptNote, 'term' | 'note' | 'entry' | 'stopped' | 'isDisputed'>> }; names: readonly TableNames[]; text: string }, question: string, query: string, numbers: readonly string[] = []): { term: string; note: string } | null {
  // a number of the company whose own line has the word counts what it means
  const lines = text.split('\n').filter((line) => numbers.some((number) => line.startsWith(`- ${number} `) || line.startsWith(`- ${number}:`)))
  const [said, written] = [wordsOf(question), wordsOf([query.replaceAll('_', ' '), ...lines].join(' '))]
  for (const { term, note, entry, stopped, isDisputed } of notes.items) {
    if (term === null || !entry?.startsWith('word/') || stopped !== undefined || isDisputed) continue
    const own = wordsOf(term)
    if (own.length < 2 || !isNamed(own, said) || isNamed(own, written)) continue
    if (names.some(({ words }) => words.some((word) => wordsOf(word).join(' ') === own.join(' '))) || namedInMap(text, term) !== null) continue
    return { term, note }
  }
  return null
}

/** "customers with an open claim", "Kunden, die …": whom the question chooses. */
const CHOSEN = /([\p{L}\p{N}]+),?\s+(?:with|without|who|that|which|whose|having|mit|ohne|die|deren|avec|sans|qui|dont|con|sin|senza|que|che)\s/giu
const TABLES = /\b(?:from|join)\s+"?([\p{L}\p{N}_]+)/giu

/**
 * "What did customers with an open claim buy?" asked as the orders with an open claim: the other orders of the same customers are missing, and the number looks right. Null: the query looks at whom the
 * question chooses, also by one of the tables that a thing brings together, or it has one table alone, and then a number of the company says who counts.
 */
export function notChosen(tables: readonly TableNames[], question: string, query: string): { name: string; words: string } | null {
  const used = new Set([...query.matchAll(TABLES)].map(([, name]) => name!.toLowerCase()))
  if (used.size < 2) return null
  const isUsed = ({ name }: Pick<TableNames, 'name'>): boolean => used.has(name.toLowerCase())
  const isLookedAt = (table: TableNames): boolean => isUsed(table) || table.parts.some((name) => isUsed({ name })) || tables.some((thing) => isUsed(thing) && thing.parts.includes(table.name))
  for (const [, word] of question.matchAll(CHOSEN)) {
    const said = wordsOf(word!)
    const meant = said.length !== 1 ? [] : tables.filter(({ words }) => words.some((own) => { const [only, ...others] = wordsOf(own); return only !== undefined && others.length === 0 && isSame(only, said[0]!) }))
    if (meant.length > 0 && !meant.some(isLookedAt)) return { name: meant[0]!.name, words: word! }
  }
  return null
}

/**
 * "How many customers ordered for the first time in 2026 and sent a claim in the same year?" counted without one look at the claims: half of the question is missing, and the number looks right.
 * `read`: the tables that the query and its numbers read. Null: the query has all that the question names, or says its word itself. What a table that is read leads to is not missing: each claim has its
 * customer, and whoever asks for which reasons customers complain wants the claims.
 */
export function notLookedAt(tables: readonly TableNames[], question: string, query: string, read: readonly string[]): { name: string; words: string } | null {
  const names = new Set(read)
  const isRead = ({ name, parts }: TableNames): boolean => names.has(name) || parts.some((part) => names.has(part)) || tables.some((thing) => names.has(thing.name) && thing.parts.includes(name))
  const led = new Set(tables.filter(isRead).flatMap(({ leadsTo }) => leadsTo ?? []))
  const written = wordsOf(query.replaceAll('_', ' '))
  for (const word of wordsOf(question)) {
    if (written.some((one) => isSame(one, word))) continue
    const meant = tables.filter(({ words }) => words.some((own) => { const [only, ...others] = wordsOf(own); return only !== undefined && others.length === 0 && isSame(only, word) }))
    if (meant.length > 0 && !meant.some((table) => isRead(table) || led.has(table.name))) return { name: meant[0]!.name, words: word }
  }
  return null
}

/**
 * "How many customers have an open claim?" answered with how many claims are open: the model says itself that its number is of customers, and the number of the company that it took counts claims. One
 * customer can have several. `said`: what the model wrote as the unit, `counted`: the unit that the map has for the number. Null: both are the same, or one of them is no table of the map.
 */
export function countsOthers(tables: readonly TableNames[], said: string | null, counted: string | null): { said: string; wanted: string; counted: string } | null {
  if (said === null || counted === null) return null
  const called = (unit: string): TableNames[] => { const own = wordsOf(unit); return own.length !== 1 ? [] : tables.filter(({ words }) => words.some((one) => { const all = wordsOf(one); return all.length === 1 && isSame(all[0]!, own[0]!) })) }
  const [wanted, got] = [called(said), called(counted)]
  // the thing and the tables that it brings together are one
  const isOne = (one: TableNames, other: TableNames): boolean => one.name === other.name || one.parts.includes(other.name) || other.parts.includes(one.name)
  if (wanted.length === 0 || got.length === 0 || wanted.some((one) => got.some((other) => isOne(one, other)))) return null
  return { said, wanted: (wanted.find(({ parts }) => parts.length > 0) ?? wanted[0]!).name, counted }
}

const LANGUAGES = new Intl.DisplayNames('en', { type: 'language' })
/** The words of a map can be German, and then an English question was asked back in German. The language of the person, in English. Null: both are the same, or one of them is too short to say. */
export function otherLanguage(said: string, question: string): string | null {
  const [own, theirs] = [languageOf(said), languageOf(question)]
  return own === null || theirs === null || own === theirs ? null : LANGUAGES.of(theirs)!
}
