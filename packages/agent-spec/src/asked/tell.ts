/**
 * What a model is told before it writes a query: the language, the names of all tables that it can ask, and the meanings of those that fit the words of the
 * question. A company has more columns than a model reads, so the others stand there by their names, and the model can look one of them up. Everything here
 * comes out of approved entries of the package: no value of a row, and nothing that whoever asks has written.
 */
import { rightsOf } from '../meanings/index.ts'
import type { ObjectField } from '../schema/objects.ts'
import { openColumns, type Askable, type AskableLink, type AskableNumber, type AskableTable } from './askable.ts'
import { PERIOD_HELP } from './periods.ts'

/** So many letters of meanings go to a model at once, about 5,000 tokens. What is more than that is chosen by the words of the question. */
export const MOST_TOLD = 20_000
/** Of a table with hundreds of columns, those that fit the question are told in full, and the names of the others. */
const MOST_OF_TABLE = 8_000
/** What fits so much less than the best one shares a common word with the question, and no more. */
const LEAST_FIT = 0.15
/** The most columns that stand there by their names alone. */
const MOST_NAMES = 200

export const QUERY_RULES = [
  'You ask with one SELECT over the names below. A program holds it against the map of the company, puts in the rows that the person may see, and writes the query of the database. Nothing else can be asked, and what you write never changes anything.',
  '- One SELECT with FROM, JOIN, WHERE, GROUP BY, HAVING, ORDER BY and LIMIT. No SELECT inside of another one, no WITH, no UNION, no window functions, and no *: name the columns.',
  '- A number of the company is written as if it were a column: SELECT region, turnover FROM order GROUP BY region. It has its formula and its conditions already, so never write them again. Take it whenever it fits the question, and work out a sum of your own only when no number does.',
  '- Over many rows: sum, avg, min, max, count(*), count(DISTINCT x), each with FILTER (WHERE …), and round and + - * / between them. A part of a whole: 100 * sum(x) FILTER (WHERE …) / sum(x).',
  "- For each row: + - * /, days_between(a, b), and CASE WHEN … THEN 'a text' … END for groups of your own. In conditions: = <> < > <= >=, AND, OR, NOT, IN (…), BETWEEN, IS NULL, LIKE, contains(x, 'text'), starts_with(x, 'text').",
  `- Days: during('last month') is a condition over the day of the number that you ask for, during(shipped_day, 'last month') over another one. The program knows which day it is, so write the words and never a day that you have worked out. The words are ${PERIOD_HELP}`,
  "- Groups by time: date_trunc('month', order_day), also with day, week, quarter and year. year(…), quarter(…), month(…) and weekday(…) bring the same month of several years together.",
  "- To compare two times, ask for both in one query, such as WHERE during('this year to date', 'last year to date') GROUP BY date_trunc('month', order_day). The answer then says the difference between them, so you never work it out yourself.",
  '- JOIN only along the links below. After "show" a column can stand in the answer, after "group" one line for each of its values, after "add up" its sum. Everything else is refused.',
  '- Rows that the person may not see are left out by the program. Never write a condition for that, and never say that you have left something out.',
  '- When a query is refused, you are told why. Put it right and ask again, twice at most.',
  '- When a word of the person can mean two of these numbers or columns, and nothing said so far tells which, do not ask the tables. Ask the person back and name the two or three meanings.',
  '- When nothing here holds what the person asks for, say so: "I cannot answer this from these tables", and what is missing. Never answer another question in its place.',
].join('\n')

/** What stands in the instructions. */
export interface TablesTold {
  text: string
  /** The tables that are told by their names alone. */
  onlyNamed: string[]
}

/** `words`: what the person has said, the newest first. */
export function tellTables(askable: Askable, words: readonly string[], most = MOST_TOLD): TablesTold {
  const question = new Question(words)
  const all = askable.tables.map((table) => ({ table, text: tellTable(askable, table, question) }))
  const isAll = all.reduce((sum, { text }) => sum + text.length, 0) <= most
  const told = isAll ? all : chosen(askable, all, question, most)
  const onlyNamed = askable.tables.filter(({ id }) => !told.some(({ table }) => table.id === id))
  const links = askable.links.filter(({ from, to }) => told.some(({ table }) => table.id === from.table || table.id === to.table))
  return {
    text: [
      ...told.map(({ text }) => text),
      ...(links.length > 0 ? [`Links, the only ways to JOIN:\n${links.map((link) => `- ${tellLink(askable, link)}`).join('\n')}`] : []),
      ...(onlyNamed.length > 0 ? [`More tables, by their names. Look one up before you ask it:\n${onlyNamed.map((table) => `- ${nameLine(askable, table)}`).join('\n')}`] : []),
      ...doubts(askable, question),
    ].join('\n\n'),
    onlyNamed: onlyNamed.map(({ name }) => name),
  }
}

/** One of them in full, for a model that looks it up. */
export function tellNamed(askable: Askable, names: readonly string[]): { text: string; unknown: string[] } {
  const found = names.map((name) => askable.tables.find((table) => [table.name, table.id].includes(name.trim())))
  const tables = [...new Set(found.filter((table) => table !== undefined))]
  const links = askable.links.filter(({ from, to }) => tables.some(({ id }) => id === from.table || id === to.table))
  const text = [...tables.map((table) => tellTable(askable, table, null)), ...(links.length > 0 ? [`Links:\n${links.map((link) => `- ${tellLink(askable, link)}`).join('\n')}`] : [])].join('\n\n')
  return { text, unknown: names.filter((_, index) => found[index] === undefined) }
}

function chosen<T extends { table: AskableTable; text: string }>(askable: Askable, all: readonly T[], question: Question, most: number): T[] {
  const terms = askable.tables.map((table) => termsOf(askable, table))
  const scores = new Map(all.map(({ table }, index) => [table.id, question.fits(terms[index]!, terms)]))
  const told: T[] = []
  let left = most
  const take = (one: T): void => {
    if (told.includes(one) || (one.text.length > left && told.length > 0)) return
    told.push(one)
    left -= one.text.length
  }
  const highest = Math.max(...scores.values())
  const best = all.filter(({ table }) => scores.get(table.id)! > highest * LEAST_FIT).sort((a, b) => scores.get(b.table.id)! - scores.get(a.table.id)!)
  for (const one of best) {
    // between two tables that fit lies often one that does not: order lines, between orders and products
    const between = told.length === 0 ? [] : all.filter(({ table }) => isBetween(askable, table.id, one.table.id, told.map((other) => other.table.id)))
    take(one)
    for (const other of between) take(other)
  }
  // in the order of the package, so that the same tables make the same text
  return all.filter((one) => told.includes(one))
}
const isBetween = ({ links }: Askable, table: string, one: string, others: readonly string[]): boolean => {
  const isLinked = (a: string, b: string): boolean => links.some(({ from, to }) => (from.table === a && to.table === b) || (from.table === b && to.table === a))
  return isLinked(table, one) && !others.some((other) => isLinked(one, other)) && others.some((other) => other !== table && isLinked(table, other))
}

// the texts

const also = (words: readonly string[]): string => (words.length === 0 ? '' : ` Also called ${words.join(', ')}.`)
const sentence = (text: string | null | undefined): string => (text ? ` ${/[.!?]$/.test(text.trim()) ? text.trim() : `${text.trim()}.`}` : '')
const quoted = (value: string): string => `'${value.replaceAll("'", "''")}'`

function tellTable(askable: Askable, table: AskableTable, question: Question | null): string {
  const names = openColumns(table)
  const lines = names.map((name) => columnLine(name, table.fields[name]!))
  const isLong = lines.reduce((sum, line) => sum + line.length, 0) > MOST_OF_TABLE
  // the key and what the numbers and links rest on is always there
  const needed = new Set([...table.key, ...askable.numbers.filter((one) => one.table === table.id).flatMap(({ day }) => day ?? []), ...askable.links.flatMap(({ from, to }) => [from, to].flatMap((side) => (side.table === table.id ? side.fields : [])))])
  const isTold = (name: string): boolean => !isLong || needed.has(name) || (question !== null && question.fitsColumn(name, table.fields[name]!))
  const [full, short] = [names.filter(isTold), names.filter((name) => !isTold(name))]
  const numbers = askable.numbers.filter((one) => one.table === table.id)
  return [
    `## ${table.name}: ${table.title}`,
    `${sentence(table.description).trim()}${also(table.also)}${table.key.length > 0 ? ` One row for each ${table.key.join(', ')}.` : ' Its rows have no key.'}${hasTime(table) ? ` A day begins by the clock of ${table.zone ?? 'UTC'}.` : ''}`.trim(),
    ...lines.filter((_, index) => full.includes(names[index]!)),
    ...(short.length > 0 ? [`More columns: ${short.slice(0, MOST_NAMES).join(', ')}${short.length > MOST_NAMES ? `, and ${short.length - MOST_NAMES} others` : ''}.`] : []),
    ...(numbers.length > 0 ? ['Numbers of the company:', ...numbers.map(numberLine)] : []),
  ].join('\n')
}
const hasTime = ({ fields }: AskableTable): boolean => Object.values(fields).some((field) => field.type === 'string' && field.format === 'date-time')

function kindOf(field: ObjectField): string {
  if (field.type === 'string') {
    if (field.format === 'date') return 'day'
    if (field.format === 'date-time') return 'time, counted by its day'
    if (field.format === 'decimal') return field.currency !== undefined ? `amount in ${field.currency}` : field.currency_field !== undefined ? `amount in the currency that ${field.currency_field} names` : 'number'
    return 'text'
  }
  return { integer: 'whole number', number: 'number', boolean: 'yes or no', object: 'several values', array: 'several values' }[field.type]
}
const RIGHTS: Readonly<Record<string, string>> = { show: 'show', group: 'group', add_up: 'add up', join: 'join' }

function columnLine(name: string, field: ObjectField): string {
  const rights = rightsOf(field).flatMap((right) => RIGHTS[right] ?? [])
  const values = field.type === 'string' ? (field.enum ? ` One of ${field.enum.map((one) => quoted(String(one))).join(', ')}.` : field.examples && field.examples.length > 0 ? ` Values such as ${field.examples.map((one) => quoted(String(one))).join(', ')}.` : '') : ''
  const words = (field.value_words ?? []).map(({ word, values: of }) => `${quoted(word)} stands for ${of.map((one) => quoted(String(one))).join(', ')}`)
  const title = field.title && fold(field.title) !== fold(name.replaceAll('_', ' ')) ? `${field.title}.` : ''
  return `- ${name} (${kindOf(field)}; ${rights.join(', ')}): ${title}${sentence(field.description)}${also(field.also ?? [])}${values}${words.length > 0 ? ` ${words.join('. ')}.` : ''}`.replace(/: +/, ': ').replace(/: $/, '')
}

const numberLine = ({ name, title, description, unit, day, also: words, written: { formula, where } }: AskableNumber): string =>
  `- ${name}${unit === null ? '' : ` (in ${unit})`}: ${title}.${sentence(description)}${also(words)} It is ${formula}${where === null ? '' : ` of the rows with ${where}`}${day === null ? ', and it has no day of its own.' : `, by ${day}.`}`

const MANY: Readonly<Record<AskableLink['many'], (from: string, to: string) => string>> = {
  from: (from, to) => `several rows of ${from} for one of ${to}`,
  to: (from, to) => `several rows of ${to} for one of ${from}`,
  both: () => 'several rows on both sides',
  none: () => 'one row for one row',
}
function tellLink({ tables }: Askable, { from, to, many, when }: AskableLink): string {
  const [a, b] = [from, to].map((side) => tables.find(({ id }) => id === side.table)!.name) as [string, string]
  return `${a} JOIN ${b} ON ${from.fields.map((field, index) => `${a}.${field} = ${b}.${to.fields[index]!}`).join(' AND ')}: ${MANY[many](a, b)}${when === null ? '' : `, where ${a}.${when.field} is ${typeof when.equals === 'string' ? quoted(when.equals) : String(when.equals)}`}`
}

/** What is known of a table that is not told in full. */
function nameLine(askable: Askable, { id, name, title, description, also: words }: AskableTable): string {
  const numbers = askable.numbers.filter((one) => one.table === id).map((one) => one.title)
  const short = description === null ? '' : ` ${description.length > 160 ? `${description.slice(0, 157)}...` : description}`
  return `${name}: ${title}.${short}${also(words)}${numbers.length > 0 ? ` Numbers: ${numbers.join(', ')}.` : ''}`
}

/** A word of the question that means two things here. Whoever answers it without asking gives one of them, and nobody sees that. */
function doubts(askable: Askable, question: Question): string[] {
  const meanings = new Map<string, { word: string; means: Set<string> }>()
  const add = (word: string, means: string): void => {
    const key = fold(word)
    const known = meanings.get(key) ?? { word, means: new Set<string>() }
    known.means.add(means)
    meanings.set(key, known)
  }
  for (const { name, title, also: words } of askable.numbers) for (const word of new Set([title, ...words].map(fold))) add(word, `the number ${name} (${title})`)
  for (const table of askable.tables) {
    for (const column of openColumns(table)) {
      const field = table.fields[column]!
      // two tables may each have a "state": the question is about one of them. A number and a column of one name are two answers
      for (const word of new Set([field.title ?? column.replaceAll('_', ' '), ...(field.also ?? [])].map(fold))) if (rightsOf(field).includes('add_up') || meanings.has(word)) add(word, `the column ${table.name}.${column} (${field.title ?? column})`)
    }
  }
  const found = [...meanings.values()].filter(({ word, means }) => means.size > 1 && question.has(word))
  return found.length === 0 ? [] : [`Words of the question that mean more than one thing here. Unless the person has said which, ask back:\n${found.map(({ word, means }) => `- "${word}": ${[...means].join(' or ')}`).join('\n')}`]
}

// the words

const fold = (text: string): string => text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replaceAll('ß', 'ss').trim()
const wordsOf = (text: string): string[] => fold(text).match(/[\p{L}\p{N}]+/gu) ?? []
/** The same word in another form: "orders" and "order", "Umsätze" and "Umsatz", and "Quartalsumsatz" with "Umsatz" at its end. */
export function isWordFor(a: string, b: string): boolean {
  if (a === b) return true
  const [short, long] = a.length <= b.length ? [a, b] : [b, a]
  return isFormOf(a, b) || (short.length >= 5 && (long.startsWith(short) || (long.endsWith(short) && long.length - short.length > 2)))
}
/** With no more than another ending. */
function isFormOf(a: string, b: string): boolean {
  const [short, long] = a.length <= b.length ? [a, b] : [b, a]
  return a === b || (short.length >= 3 && long.length - short.length <= 2 && long.startsWith(short))
}

interface Term {
  words: string[]
  weight: number
}
/** What a table is found by: how it and its numbers are called weighs more than a column, and a description least. */
function termsOf(askable: Askable, table: AskableTable): Term[] {
  const terms: Term[] = []
  const add = (weight: number, ...texts: ReadonlyArray<string | null | undefined>): void => void terms.push(...texts.flatMap((text) => (text ? [{ words: wordsOf(text), weight }] : [])))
  add(6, table.name.replaceAll('_', ' '), table.title, ...table.also)
  add(1, table.description)
  for (const { title, also: words, description } of askable.numbers.filter((one) => one.table === table.id)) { add(6, title, ...words); add(1, description) }
  for (const name of openColumns(table)) {
    const field = table.fields[name]!
    add(3, name.replaceAll('_', ' '), field.title, ...(field.also ?? []), ...(field.value_words ?? []).map(({ word }) => word), ...(field.type === 'string' ? [...(field.enum ?? []), ...(field.examples ?? [])].map(String) : []))
    add(1, field.description)
  }
  return terms
}

class Question {
  private readonly words: ReadonlySet<string>
  private readonly text: string

  constructor(said: readonly string[]) {
    // "DE" is a value and "in" is none
    this.words = new Set(said.flatMap((text) => text.match(/[\p{L}\p{N}]+/gu) ?? []).filter((word) => word.length > 2 || /^[\p{Lu}\p{N}]{2}$/u.test(word)).map(fold))
    this.text = ` ${said.flatMap(wordsOf).join(' ')} `
  }

  /** The word itself, and not one that is only made with it. */
  has(word: string): boolean {
    const parts = wordsOf(word)
    return parts.length === 1 ? [...this.words].some((one) => isFormOf(one, parts[0]!)) : this.text.includes(` ${parts.join(' ')} `)
  }

  /** A word that every table has tells nothing about this one. */
  fits(terms: readonly Term[], all: ReadonlyArray<readonly Term[]>): number {
    let sum = 0
    for (const word of this.words) {
      const weight = weightOf(word, terms)
      if (weight === 0) continue
      const others = all.filter((one) => weightOf(word, one) > 0).length
      sum += weight * Math.log(1 + all.length / others) - weight * Math.log(2) * (others === all.length ? 1 : 0)
    }
    return sum
  }

  fitsColumn(name: string, field: ObjectField): boolean {
    const texts = [name.replaceAll('_', ' '), field.title ?? '', ...(field.also ?? []), ...(field.value_words ?? []).map(({ word }) => word), ...(field.type === 'string' ? [...(field.enum ?? []), ...(field.examples ?? [])].map(String) : [])]
    return texts.some((text) => wordsOf(text).some((own) => own.length > 1 && [...this.words].some((word) => isWordFor(word, own))))
  }
}
const weightOf = (word: string, terms: readonly Term[]): number =>
  Math.max(0, ...terms.map(({ words, weight }) => (words.some((own) => isWordFor(word, own)) ? weight / Math.sqrt(weight === 1 ? 1 : words.length) : 0)))
