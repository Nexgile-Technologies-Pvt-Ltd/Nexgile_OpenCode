/**
 * What a model is told before it writes a query: the language, the names of all tables that it can ask, and the meanings of those that fit the words of the
 * question. A company has more columns than a model reads, so the others stand there by their names, and the model can look one of them up. Everything here
 * comes out of approved entries of the package: no value of a row, and nothing that whoever asks has written.
 */
import { startOf } from '../cut/index.ts'
import { factorOf, isMoneyField, keptOf, rightsOf, sayRate, splitsOf, type TaxSaid } from '../meanings/index.ts'
import type { ObjectField } from '../schema/objects.ts'
import { openColumns, type Askable, type AskableAcross, type AskableLink, type AskableNumber, type AskableTable } from './askable.ts'
import { treeOf } from './inside.ts'
import { sayHistory } from './histories.ts'
import { sayStanding } from './standings.ts'
import { columnsIn, type Meaning, type Meant } from './meant.ts'
import { namesElsewhere, sayNames } from './names.ts'
import { examplesText, fittingExamples, namedIn, type FittingExample } from './patterns.ts'
import { speaksOfWorkingDays, tellWorkingDays } from '../working-days/index.ts'
import { speaksOfYear, tellYear } from './business-year.ts'
import { PERIOD_HELP } from './periods.ts'
import { whomItCounts } from './whom.ts'
import { sayOfToday } from './on-another-day.ts'
import { placeOf } from './things.ts'
import { usualOf } from './usual.ts'
import { fold, Question, wordsOf, type Term } from './words.ts'

/** So many letters of meanings go to a model at once, about 5,000 tokens. What is more than that is chosen by the words of the question. */
export const MOST_TOLD = 20_000
/** Of a table with hundreds of columns, those that fit the question are told in full, and the names of the others. */
const MOST_OF_TABLE = 8_000
/** What fits so much less than the best one shares a common word with the question, and no more. */
const LEAST_FIT = 0.15
/** The most columns that stand there by their names alone. */
const MOST_NAMES = 200
/** So many numbers that belong to no table are told. */
const MOST_OF_NO_TABLE = 20

export const QUERY_RULES = [
  'You ask with one SELECT over the names below. A program holds it against the map of the company and writes the query of the database.',
  '- One SELECT with WHERE, GROUP BY, HAVING, QUALIFY, ORDER BY and LIMIT. No UNION, and no *: name the columns. Another SELECT stands only behind FROM, as below.',
  '- A number of the company is written as if it were a column: SELECT region, turnover FROM order GROUP BY region. It has its formula and conditions already, so never write them again. Take it whenever it fits, and a sum of your own only when none does.',
  '- Over many rows: sum, avg, median, min, max, count(*), count(DISTINCT x), each with FILTER (WHERE …), and round and + - * / between them. Nine of ten: percentile_cont(0.9) WITHIN GROUP (ORDER BY x). A part of a whole: 100 * sum(x) FILTER (WHERE …) / sum(x).',
  "- Of the lines: 100 * turnover / sum(turnover) OVER () is the share of each, sum(turnover) OVER (ORDER BY month) the sum so far. The best product of each region: GROUP BY region, product QUALIFY rank() OVER (PARTITION BY region ORDER BY turnover DESC) = 1. Also share > 5. One number of all lines: SELECT avg(turnover) FROM (SELECT date_trunc('month', order_day) AS month, turnover FROM order GROUP BY 1), also sum, min, max, median.",
  "- For each row: + - * /, days_between(a, b), working_days_between, and hours_between or minutes_between for columns with a time, and CASE WHEN … THEN 'a text' … END for own groups. In conditions: = <> < > <= >=, NOT, IN (…), BETWEEN, IS NULL, LIKE, contains(x, 'text'), starts_with(x, 'text').",
  `- Days: during('last month') is a condition over the day of the number that you ask for, during(shipped_day, 'last month') over another one. The program knows which day it is, so write the words and never a day that you have worked out. 'last year' is all of that year, and 'last year to date' only as much of it as this year has had: take that one to compare the two, and not when somebody asks for last year. A number counts only the days that you name. When its line speaks of days that end with the one on which we count, such as an order in 90 days, name all of them, the first and the last one too: during('2026-10-03 to 2026-12-31') for 31 December. The words are ${PERIOD_HELP}`,
  "- Groups by time: date_trunc('month', order_day), also day, week, quarter, year. weekday(order_day) puts all Mondays together, as 1; month(…) and quarter(…) those of all years.",
  "- To compare two times, ask for both at once: WHERE during('this year to date', 'last year to date') GROUP BY date_trunc('month', order_day). The answer then says the difference.",
  '- JOIN only along the links below. What each row leads to needs no JOIN: customer.region. After "show" a column can stand in the answer (a price also as avg(x)), after "group" one line for each of its values, after "add up" its sum. For "which customers bought the most", a number of the customer that may only be joined is no group: JOIN the customers and group by their name.',
  '- The program leaves out rows that the person may not see. Never write a condition for that. When a note says that they see only some rows of a table, say so beside the numbers.',
  '- A refused query says why. Put it right and ask again, twice at most.',
  '- When a word of the person can mean two of these numbers or columns, and nothing said so far tells which, do not ask the tables. Ask back and name the two or three meanings.',
  '- When nothing here holds what the person asks for, say so: "I cannot answer this from these tables", and what is missing. Never answer another question in its place.',
].join('\n')

/** The same for tables that lie in several sources. */
const ACROSS_RULES = [
  '- The tables lie in several systems, and one query may bring them together along the links. A program asks each system for its part. Where a table says that it brings several systems together, take it and not the table of one of them.',
  "- When rows of another table only say which ones are meant, such as customers with an open complaint, write WHERE EXISTS (SELECT 1 FROM complaint t WHERE t.customer = c.number AND t.state = 'open'), with the link between the two and conditions about the tables inside. NOT EXISTS takes those that have none. A JOIN would make several lines of one customer. It stands alone or with AND.",
].join('\n')
/** Only where the company has numbers that are made of several sources, or numbers of several tables. */
const OVER_THINGS_RULES = [
  '- Numbers of the company may stand beside each other, also when they are of different tables or systems, or are made of several, as their lines say: SELECT region, claims_per_order, turnover FROM customer GROUP BY region. FROM and JOIN only name the tables by whose columns you split or choose: each number brings its own rows, and no row counts twice. EXISTS chooses which of these rows count, in WHERE and in FILTER: SELECT turnover FROM customer c WHERE EXISTS (SELECT 1 FROM complaint t WHERE t.customer = c.number AND t.state = \'open\'). Beside them there is no sum, count or average of your own.',
  "- Each of these numbers has a day of its own. So write date_trunc('month'), weekday() and during('last quarter') without a column. Two times beside each other: turnover FILTER (WHERE during('this year')) AS now, turnover FILTER (WHERE during('last year')) AS before, 100 * (now - before) / before AS growth. One without a day of its own counts all its rows, or those of a day that you name by its column, FILTER (WHERE during(that_column, 'last month')), with its table in FROM or JOIN. A time behind the FILTER of one number changes none of the others.",
  '- A line without a name holds what belongs to none of the others, such as the orders of a customer whom the other system does not know. Leave it in the answer, and say what it is.',
].join('\n')
export const rulesFor = ({ isAcross, overThings, numbers }: Pick<Askable, 'isAcross' | 'overThings' | 'numbers'>): string => (isAcross === true ? `${QUERY_RULES.replace('only behind FROM, as below', 'only behind FROM and behind EXISTS, as below')}\n${ACROSS_RULES}${overThings && (overThings.numbers.some(({ number }) => number !== null) || new Set(numbers.map(({ table }) => table)).size > 1) ? `\n${OVER_THINGS_RULES}` : ''}` : QUERY_RULES)

/** What stands in the instructions. */
export interface TablesTold {
  text: string
  /** So many letters at its beginning are the same whatever a person says: all tables in full, and their links. 0 where the words of the question choose them. */
  always: number
  /** The tables that are told in full. */
  inFull: string[]
  /** The tables that are told by their names alone. */
  onlyNamed: string[]
  /** The ids of the examples that are told. */
  examples: string[]
}

/** `words`: what the person has said, the newest first. `mostNamed`: so many of the other tables stand there by their names, those that fit best. A company can have thousands. `meant`: where somebody has looked already which words mean several things, and what they mean for this person (`meantBy`). */
export function tellTables(askable: Askable, words: readonly string[], most = MOST_TOLD, mostNamed = Infinity, meant?: Pick<Meant, 'several' | 'settled' | 'clear'>): TablesTold {
  const question = new Question(words)
  const examples = fittingExamples(askable, question)
  const named = new Set(examples.flatMap(({ query }) => [...namedIn(query)]))
  const all = askable.tables.map((table) => ({ table, text: tellTable(askable, table, question, named) }))
  const isAll = all.reduce((sum, { text }) => sum + text.length, 0) <= most
  const scores = isAll ? new Map<string, number>() : scoresOf(askable, question)
  const told = isAll ? all : chosen(askable, all, scores, most, examples)
  const isTold = new Set(told.map(({ table }) => table.id))
  const others = askable.tables.filter(({ id }) => !isTold.has(id))
  // where no word fits, those that have a number are the ones that people ask about
  const counted = new Set([...askable.numbers, ...(askable.overThings?.numbers ?? [])].map(({ table }) => table))
  const nearest = others.length <= mostNamed ? null : new Set(others.toSorted((a, b) => scores.get(b.id)! - scores.get(a.id)! || Number(counted.has(b.id)) - Number(counted.has(a.id))).slice(0, mostNamed))
  const isStrange = !isAll && [...scores.values()].every((score) => score === 0)
  const onlyNamed = nearest === null ? others : others.filter((table) => nearest.has(table))
  const links = askable.links.filter(({ from, to }) => told.some(({ table }) => table.id === from.table || table.id === to.table))
  const isAlways = isAll && all.every(({ table, text }) => text === tellTable(askable, table, null, new Set()))
  const first = [
    ...told.map(({ text }) => text),
    ...(links.length > 0 ? [`Links, the only ways to JOIN${links.some(({ keys }) => keys) ? '. The link makes its two sides alike, also where one is written with zeros or signs in front, so write them as they stand here' : ''}:\n${links.map((link) => `- ${tellLink(askable, link)}`).join('\n')}`] : []),
  ].join('\n\n')
  return {
    text: [
      first,
      ...(onlyNamed.length > 0 ? [`More tables, by their names. Look one up before you ask it:\n${onlyNamed.map((table) => `- ${nameLine(askable, table)}`).join('\n')}${nearest === null ? '' : `\n- and ${others.length - onlyNamed.length} others${isStrange ? '. No word of the question stands in any of them: it may be written in another language than the map. Search with words of the language that you see here, such as the thing that is counted.' : ' that fit less. Search with other words to see them.'}`}`] : []),
      ...ofNoTable(askable, question),
      ...codesIn(words, askable.tables),
      ...(askable.workingDays || words.some(speaksOfWorkingDays) ? [tellWorkingDays(askable.workingDays)] : []),
      ...(askable.businessYears || words.some(speaksOfYear) ? [tellYear(askable.businessYears, told.map(({ table }) => table))] : []),
      ...(examples.length > 0 ? [examplesText(examples)] : []),
      ...(meant ? [...settledInWords(meant.settled), ...clearInWords(meant.clear), ...askBack(meant.several.map(({ word, means }) => ({ word, means: means.map(meaningInWords) })))] : doubts(askable, question)),
    ].filter((part) => part !== '').join('\n\n'),
    always: isAlways ? first.length : 0,
    inFull: told.map(({ table }) => table.name),
    onlyNamed: onlyNamed.map(({ name }) => name),
    examples: examples.map(({ id }) => id),
  }
}

/** One of them in full, for a model that looks it up. */
export function tellNamed(askable: Askable, names: readonly string[]): { text: string; unknown: string[] } {
  const found = names.map((name) => askable.tables.find((table) => [table.name, table.id].includes(name.trim())))
  const tables = [...new Set(found.filter((table) => table !== undefined))]
  const links = askable.links.filter(({ from, to }) => tables.some(({ id }) => id === from.table || id === to.table))
  const text = [...tables.map((table) => tellTable(askable, table, null, new Set())), ...(links.length > 0 ? [`Links:\n${links.map((link) => `- ${tellLink(askable, link)}`).join('\n')}`] : [])].join('\n\n')
  return { text, unknown: names.filter((_, index) => found[index] === undefined) }
}

/** How well each table fits the question, by its id. */
function scoresOf(askable: Askable, question: Question): Map<string, number> {
  const fits = question.fits(askable.tables.map((table) => termsOf(askable, table)))
  return new Map(askable.tables.map(({ id }, index) => [id, fits[index]!]))
}

function chosen<T extends { table: AskableTable; text: string }>(askable: Askable, all: readonly T[], scores: ReadonlyMap<string, number>, most: number, examples: readonly FittingExample[]): T[] {
  const told: T[] = []
  let left = most
  const take = (one: T): void => {
    if (told.includes(one) || (one.text.length > left && told.length > 0)) return
    told.push(one)
    left -= one.text.length
  }
  // an example is of no use without the tables of its query
  for (const one of all) if (examples.some(({ tables }) => tables.includes(one.table.id))) take(one)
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

function tellTable(askable: Askable, table: AskableTable, question: Question | null, named: ReadonlySet<string>): string {
  const names = openColumns(table)
  const lines = names.map((name) => `${columnLine(name, table.fields[name]!, table.fields)}${whereNames(askable, table, name)}`)
  const isLong = lines.reduce((sum, line) => sum + line.length, 0) > MOST_OF_TABLE
  // the key and what the numbers and links rest on is always there
  const needed = new Set([...table.key, ...askable.numbers.filter((one) => one.table === table.id).flatMap(({ day }) => day ?? []), ...askable.links.flatMap(({ from, to }) => [from, to].flatMap((side) => (side.table === table.id ? side.fields : [])))])
  const isTold = (name: string): boolean => !isLong || needed.has(name) || named.has(name.toLowerCase()) || (question !== null && question.fitsColumn(name, table.fields[name]!))
  const [full, short] = [names.filter(isTold), names.filter((name) => !isTold(name))]
  const numbers = askable.numbers.filter((one) => one.table === table.id)
  const usual = usualOf(askable, table.id)
  return [
    `## ${table.name}: ${table.title}`,
    `${sentence(table.description).trim()}${also(table.also)}${table.key.length > 0 ? ` One row for each ${table.key.join(', ')}.` : ' Its rows have no key.'}${sayHistory(table)}${sayStanding(table)}${hasTime(table) ? ` A day begins by the clock of ${table.zone ?? 'UTC'}.` : ''}${table.thing && table.thing.parts.length > 1 ? ` It brings together what ${andOf(table.thing.parts.map(({ name }) => name))} say about it.` : ''}`.trim(),
    ...lines.filter((_, index) => full.includes(names[index]!)),
    ...(short.length > 0 ? [`More columns: ${short.slice(0, MOST_NAMES).join(', ')}${short.length > MOST_NAMES ? `, and ${short.length - MOST_NAMES} others` : ''}.`] : []),
    ...(numbers.length > 0 ? ['Numbers of the company:', ...numbers.map((one) => `${numberLine(one)}${sayOfToday(askable, one)}`)] : []),
    ...acrossLines(askable, acrossOf(askable, table.id)),
    ...(usual.length > 0 ? [`What counts here: most numbers of the company take only the rows with ${usual.join(' and ')}. When you count or add up these rows yourself, also inside of EXISTS, write the same conditions.${usual.some((one) => one.includes('today()')) ? ' What is held against today() there belongs only to a question about now. One about a year, a month or what somebody ever had leaves it out.' : ''}`] : []),
  ].join('\n')
}
const andOf = (names: readonly string[]): string => `${names.slice(0, -1).join(', ')} and ${names.at(-1)!}`
const hasTime = ({ fields }: AskableTable): boolean => Object.values(fields).some((field) => field.type === 'string' && field.format === 'date-time')

const TAX_IN = { included: ', with the tax in it', excluded: ', without the tax', alone: ', the tax alone' } as const
const taxIn = (tax: TaxSaid | null | undefined): string => (tax ? TAX_IN[tax] : '')

/** Its name says cents or thousands more often than not, and a model that reads it makes euros of it by itself. */
const inFull = (field: ObjectField): string => {
  const kept = keptOf(field)
  if (kept === null) return ''
  return `, in full: ${'moves' in kept && kept.moves > 0 ? `never multiply it by ${factorOf(kept.moves)}` : `never divide it by ${'moves' in kept ? factorOf(-kept.moves) : '100'}`}`
}
const unitIn = ({ unit, unit_field: holder }: { unit?: string | undefined; unit_field?: string | undefined }): string => (unit !== undefined ? ` in ${unit}` : holder !== undefined ? ` in the unit that ${holder} names` : '')

function kindOf(name: string, field: ObjectField, fields: AskableTable['fields']): string {
  const rate = sayRate(name, fields)
  if (rate !== null) return `exchange rate of its row: ${rate}`
  if (field.type === 'string') {
    if (field.format === 'date') return 'day'
    if (field.format === 'date-time') return 'time, counted by its day'
    if (field.format === 'decimal' && !isMoneyField(field)) return `${field.tax ? 'amount' : 'number'}${unitIn(field)}${taxIn(field.tax)}${inFull(field)}`
    if (field.format === 'decimal') return `${field.currency !== undefined ? `amount in ${field.currency}` : `amount in the currency that ${field.currency_field} names`}${taxIn(field.tax)}${inFull(field)}`
    return 'text'
  }
  if (field.type === 'integer') return `whole number${unitIn(field)}`
  return { number: 'number', boolean: 'TRUE or FALSE', object: 'several values', array: 'several values' }[field.type]
}
const RIGHTS: Readonly<Record<string, string>> = { show: 'show', group: 'group', add_up: 'add up', join: 'join' }

function columnLine(name: string, field: ObjectField, fields: AskableTable['fields']): string {
  const rights = rightsOf(field).flatMap((right) => RIGHTS[right] ?? [])
  const values = field.type === 'string' ? (field.enum ? ` One of ${field.enum.map((one) => quoted(String(one))).join(', ')}.` : field.examples && field.examples.length > 0 ? ` Values such as ${field.examples.map((one) => quoted(String(one))).join(', ')}.` : '') : ''
  const words = (field.value_words ?? []).map(({ word, values: of }) => `${quoted(word)} stands for ${of.map((one) => quoted(String(one))).join(', ')}`)
  const title = field.title && fold(field.title) !== fold(name.replaceAll('_', ' ')) ? `${field.title}.` : ''
  return `- ${name} (${kindOf(name, field, fields)}; ${rights.join(', ')}): ${title}${sentence(field.description)}${also(field.also ?? [])}${values}${words.length > 0 ? ` ${words.join('. ')}.` : ''}`.replace(/: +/, ': ').replace(/: $/, '')
}

/** Where the names of a code or a number stand, when they do not stand beside it. */
function whereNames(askable: Askable, table: AskableTable, name: string): string {
  const field = table.fields[name]!
  if ((field.value_words ?? []).length > 0) return ''
  // "North" is no code, and "N" is one
  if (field.type === 'string' && field.enum?.some((one) => String(one).length > 3)) return ''
  // the larger group in which one lies has its own line below, and nobody joins a table with itself for it
  if (treeOf(askable, table.id)?.from.fields.includes(name)) return ' The larger one in which it lies.'
  const names = namesElsewhere(askable, table, name)
  return names ? ` What people call each of them stands in ${names.table.name}: ${sayNames(names, table.name, name)}` : ''
}

const numberLine = ({ name, title, description, unit, tax, day, also: words, written: { formula, where } }: AskableNumber): string =>
  `- ${name}${unit === null ? '' : ` (in ${unit}${taxIn(tax)})`}: ${title}.${sentence(description)}${also(words)} It is ${formula}${where === null ? '' : ` of the rows with ${where}`}${day === null ? ', and it has no day of its own.' : `, by ${day}.`}`

/** The numbers of a thing that are made of several sources. */
const acrossOf = ({ overThings }: Askable, table: string | null): AskableAcross[] => (overThings?.numbers ?? []).filter((one) => one.table === table)
function acrossLines(askable: Askable, numbers: readonly AskableAcross[]): string[] {
  const open = numbers.filter(({ number }) => number !== null).map((one) => ({ one, splits: splitsLine(askable, one) }))
  const closed = numbers.filter(({ number }) => number === null)
  // most numbers of a thing can be split by the same, so that is said once
  const counts = Map.groupBy(open, ({ splits }) => splits)
  const usual = [...counts].filter(([, all]) => all.length > 1).sort(([, a], [, b]) => b.length - a.length)[0]?.[0]
  return [
    ...(open.length > 0 ? [`Numbers of the company that are made of several systems${usual === undefined ? ':' : `. ${usual}${open.some(({ splits }) => splits !== usual) ? ' Where a line says something else, that counts.' : ''}`}`, ...open.map(({ one, splits }) => `${acrossLine(askable, one)}${splits === usual ? '' : ` ${splits}`}`)] : []),
    ...(closed.length > 0 ? [`Numbers of which the person who asks may not see every part, so that there is none for them: ${closed.map(({ name, title }) => `${name} (${title})`).join(', ')}. Say so when they ask for one, and give no part of it.`] : []),
  ]
}
/** Those that belong to a thing that nobody can ask for here, or to none. */
function ofNoTable(askable: Askable, question: Question): string[] {
  const numbers = acrossOf(askable, null)
  const fits = question.fits(numbers.map(termsOfNumber))
  const lines = acrossLines(askable, numbers.length <= MOST_OF_NO_TABLE ? numbers : numbers.filter((_, at) => fits[at]! > 0).slice(0, MOST_OF_NO_TABLE))
  return lines.length === 0 ? [] : [lines.join('\n')]
}

/** Before the condition that takes only those whom such a number counts. */
export const WHOM = 'Whoever it counts, as a condition of a question:'
/** In the line of a number that looks back by itself. */
export const COUNTS_BACK = 'up to the day that you ask for, by itself.'
/** Whoever names its days by hand gets a number of other days, so its line says which day it wants. */
const backLine = (askable: Askable, one: AskableAcross): string => {
  const back = one.number?.parts.find((part) => part.number === one.id)?.looksBack
  const those = back === undefined ? null : whomItCounts(askable, one)
  return back === undefined ? '' : ` It counts over the ${back} ${COUNTS_BACK} So name that day alone, during('2026-12-31') for the end of 2026, and none when somebody asks how many there are now.${those === null ? '' : ` ${WHOM} ${those.condition}.`}`
}
/** The numbers whose line says whom they count, each in short, for whoever looks whether a question has left them out. */
export const linesOfWhom = (askable: Askable): string => (askable.overThings?.numbers ?? []).map((one) => `- ${one.name}: ${one.title}.${backLine(askable, one)}`).filter((line) => line.includes(WHOM)).join('\n')
function acrossLine(askable: Askable, one: AskableAcross): string {
  const { name, title, description, unit, also: words, written: { formula, where } } = one
  return `- ${name}${unit === null ? '' : ` (in ${unit}${taxIn(one.number?.tax)})`}: ${title}.${sentence(description)}${also(words)} It is ${formula}${where === null ? '' : ` of the rows with ${where}`}.${backLine(askable, one)}${sayOfToday(askable, one)}`
}

/** By what it can be split. A number can mostly take every column of a table, so the name of the table says it. What a thing brings together is told of the thing alone. */
function splitsLine({ tables, overThings }: Askable, { number }: AskableAcross): string {
  const { fields, days } = splitsOf(overThings!.map, number!, overThings!.reach)
  const possible = new Set(fields.map(({ object, field }) => `${object}.${field}`))
  const inThings = new Set(tables.flatMap(({ thing }) => thing?.parts.map(({ table }) => table.id) ?? []))
  const found = tables.filter(({ id }) => !inThings.has(id)).flatMap((table) => {
    const all = openColumns(table).filter((name) => rightsOf(table.fields[name]).includes('group'))
    const own = all.filter((name) => { const { object, field } = placeOf(table, name); return possible.has(`${object}.${field}`) })
    return own.length === 0 ? [] : own.length === all.length ? [table.name] : own.map((name) => `${table.name}.${name}`)
  })
  // what somebody has to write into the map is no matter of whoever asks
  const why = days.isPossible ? '' : days.why.slice(0, days.why.lastIndexOf(' Write ') >>> 0)
  return `${found.length === 0 ? 'Nothing splits it' : `Split by the columns of ${found.length === 1 ? found[0]! : andOf(found)}`}, ${days.isPossible ? 'and by months and days.' : `and not by months and days. ${why}`}`
}

const MANY: Readonly<Record<AskableLink['many'], (from: string, to: string) => string>> = {
  from: (from, to) => `several rows of ${from} for one of ${to}`,
  to: (from, to) => `several rows of ${to} for one of ${from}`,
  both: () => 'several rows on both sides',
  none: () => 'one row for one row',
}
function tellLink({ tables, links }: Askable, { from, to, many, when }: AskableLink): string {
  const [a, b] = [from, to].map((side) => tables.find(({ id }) => id === side.table)!.name) as [string, string]
  const tree = treeOf({ links }, from.table)
  if (tree !== null && tree.to.table === to.table) return tellTree(tables.find(({ id }) => id === from.table)!, tree)
  return `${a} JOIN ${b} ON ${from.fields.map((field, index) => `${a}.${field} = ${b}.${to.fields[index]!}`).join(' AND ')}: ${MANY[many](a, b)}${when === null ? '' : `, where ${a}.${when.field} is ${typeof when.equals === 'string' ? quoted(when.equals) : String(when.equals)}`}`
}

/** A group lies in a group, and that one in a larger one. Nobody joins them level by level: `inside` and `level` do it, and a condition on one group alone leaves out what lies below it. */
function tellTree({ name, fields, key }: AskableTable, { from }: AskableLink): string {
  const column = ['title', 'name', ...Object.keys(fields)].find((one) => Object.hasOwn(fields, one) && fields[one]!.type === 'string' && !('format' in fields[one]! && fields[one]!.format) && !key.includes(one) && !from.fields.includes(one)) ?? key[0]!
  return `Each ${name} can lie in a larger one (${from.fields.map((field) => `${name}.${field}`).join(', ')}), and that in another. inside(${name}.${column}, 'X') is a condition for X with everything below it: take it when the question names one, because ${name}.${column} = 'X' leaves out what lies below X. level(${name}.${column}, 1) is the largest one in which a row lies, level(${name}.${column}, 2) the one below that: write it in SELECT and GROUP BY for a line for each main one`
}

/** `M-20`, `4711B`: letters and digits in one word. */
const CODE = /(?<![\p{L}\p{N}])(?=[\p{L}\p{N}./-]*\d)(?=[\p{L}\p{N}./-]*\p{L})[\p{L}\p{N}]+(?:[./-][\p{L}\p{N}]+)*/gu
const MOST_CODES = 4
/**
 * "How many pieces of M-20 did we sell?", where the map says of the product number that 000020 is the machine M-20. In a long text this is overlooked, and the code is then looked for among the names, one
 * question after the other.
 */
function codesIn(said: readonly string[], tables: readonly AskableTable[]): string[] {
  const codes = [...new Set(said.flatMap((text) => (startOf(text, 2_000).match(CODE) ?? [])))].slice(0, MOST_CODES)
  const lines = codes.flatMap((code) => {
    const word = new RegExp(`(?<![\\p{L}\\p{N}-])${RegExp.escape(code)}(?![\\p{L}\\p{N}-])`, 'iu')
    return columnsIn(tables).filter(({ table, column }) => word.test(table.fields[column]!.description ?? ''))
      // what names the rows of its own table says more than what points to them
      .toSorted((a, b) => Number(b.table.key.includes(b.column)) - Number(a.table.key.includes(a.column))).slice(0, 2)
      .map(({ table, column }) => `- "${code}": ${table.name}.${column} (${table.fields[column]!.title ?? column}): ${startOf(table.fields[column]!.description!, 300)}`)
  })
  return lines.length === 0 ? [] : [`What the map says of a code in the question. Compare this column, in the way that it is written there, and do not look for the code among names:\n${lines.join('\n')}`]
}

/** What is known of a table that is not told in full. */
function nameLine(askable: Askable, { id, name, title, description, also: words }: AskableTable): string {
  const numbers = [...askable.numbers.filter((one) => one.table === id), ...acrossOf(askable, id)].map((one) => one.title)
  const short = description === null ? '' : ` ${description.length > 160 ? `${startOf(description, 157)}...` : description}`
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
  for (const { name, title, also: words } of [...askable.numbers, ...(askable.overThings?.numbers ?? [])]) for (const word of new Set([title, ...words].map(fold))) add(word, `the number ${name} (${title})`)
  for (const { table, column } of columnsIn(askable.tables)) {
    const field = table.fields[column]!
    // two tables may each have a "state": the question is about one of them. A number and a column of one name are two answers
    for (const word of new Set([field.title ?? column.replaceAll('_', ' '), ...(field.also ?? [])].map(fold))) if (rightsOf(field).includes('add_up') || meanings.has(word)) add(word, `the column ${table.name}.${column} (${field.title ?? column})`)
  }
  return askBack([...meanings.values()].filter(({ word, means }) => means.size > 1 && question.has(word)).map(({ word, means }) => ({ word, means: [...means] })))
}
const askBack = (found: ReadonlyArray<{ word: string; means: readonly string[] }>): string[] =>
  found.length === 0 ? [] : [`Words of the question that mean more than one thing here. Unless the person has said which, ask back:\n${found.map(({ word, means }) => `- "${word}": ${means.join(' or ')}`).join('\n')}`]
const settledInWords = (settled: Meant['settled']): string[] =>
  settled.length === 0 ? [] : [`This person has said before what they mean. Go by it, and do not ask them again:\n${settled.map(({ word, means }) => `- "${word}": ${meaningInWords(means)}`).join('\n')}`]
const clearInWords = (clear: Meant['clear']): string[] =>
  clear.length === 0 ? [] : [`Words that mean more than one thing here, and the question itself says which one. Go by it, and do not ask back:\n${clear.map(({ word, means }) => `- "${word}": ${meaningInWords(means)}`).join('\n')}`]
export const meaningInWords = ({ kind, field, name, title }: Pick<Meaning, 'kind' | 'field' | 'name' | 'title'>): string => `the ${field !== null ? 'column' : kind === 'number' ? 'number' : 'table'} ${name} (${title})`

const termsOfNumber = ({ title, also: words, description }: Pick<AskableNumber, 'title' | 'also' | 'description'>): Term[] => [
  ...[title, ...words].map((text) => ({ words: wordsOf(text), weight: 6 })), ...(description ? [{ words: wordsOf(description), weight: 1 }] : []),
]

/** What a table is found by: how it and its numbers are called weighs more than a column, and a description least. */
function termsOf(askable: Askable, table: AskableTable): Term[] {
  const terms: Term[] = []
  const add = (weight: number, ...texts: ReadonlyArray<string | null | undefined>): void => void terms.push(...texts.flatMap((text) => (text ? [{ words: wordsOf(text), weight }] : [])))
  add(6, table.name.replaceAll('_', ' '), table.title, ...table.also)
  add(1, table.description)
  for (const number of [...askable.numbers.filter((one) => one.table === table.id), ...acrossOf(askable, table.id)]) terms.push(...termsOfNumber(number))
  for (const name of openColumns(table)) {
    const field = table.fields[name]!
    add(3, name.replaceAll('_', ' '), field.title, ...(field.also ?? []), ...(field.value_words ?? []).map(({ word }) => word), ...(field.type === 'string' ? [...(field.enum ?? []), ...(field.examples ?? [])].map(String) : []))
    add(1, field.description)
  }
  return terms
}
