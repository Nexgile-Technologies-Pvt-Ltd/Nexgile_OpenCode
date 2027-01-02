/**
 * What most numbers of a table say of the rows that count: that an order was not cancelled, and that its customer is no test. It stands in the numbers alone, and whoever counts there without one
 * forgets it. So it is said of the table before a question is written (tell.ts), and of an answer that leaves it out (check.ts).
 */
import { openColumns, type Askable, type AskableTable } from './askable.ts'
import type { CheckedChoice } from './check.ts'
import { inOwnWords } from './in-titles.ts'
import { NAME, NO_COLUMN, WORD } from './names-in-text.ts'
import { placeOf } from './things.ts'

/** So many numbers of a table say the same of its rows, at least: then it holds for the table. */
const FEWEST_ALIKE = 2
/** And so many of other tables that look at its rows on the way, as the numbers of orders look at their customer. They speak of it beside their own rows, so it takes one more. */
const FEWEST_BESIDE = 3

/** What a number says of the rows that it counts, with the table in front of each column. */
interface Said {
  /** The table to which it belongs. */
  table: string | null
  /** The table of which its formula names every column: `count_different(job.job_no)` belongs to the customer and counts jobs. */
  counts: string | null
  conditions: string[]
  /** How it wrote each of them. */
  written: ReadonlyMap<string, string>
}
const saidBy = new WeakMap<Askable, Said[]>()
function saidIn(askable: Askable): Said[] {
  const known = saidBy.get(askable)
  if (known) return known
  const names = new Map(askable.tables.map(({ id, name }) => [id, name]))
  const all = [...askable.numbers, ...(askable.overThings?.numbers ?? [])].map(({ table, written }): Said => {
    const own = table === null ? undefined : names.get(table)
    const works = columnsOf(withTable(written.formula, own))
    const counted = new Set(works.map((one) => one.slice(0, one.lastIndexOf('.'))))
    const needs = new Set([...works, ...(written.day === undefined ? [] : columnsOf(withTable(written.day, own)))])
    const as = new Map(conditionsOf(written.where ?? '').map((one) => [withTable(one, own), one] as const).filter(([one]) => !isForItself(one, needs)))
    return { table, counts: counted.size === 1 ? [...counted][0]! : null, conditions: [...as.keys()], written: as }
  })
  saidBy.set(askable, all)
  return all
}

/**
 * "Contracts ending" takes only contracts with an end, and "Contract duration" too: they work with that day. It says nothing of which contracts count, and whoever asks for the active ones
 * with it finds none, because they have no end.
 */
const isForItself = (condition: string, needs: ReadonlySet<string>): boolean => {
  const column = /^(?:not\s+is_missing\(\s*([^()\s]+)\s*\)|not\s+\(\s*is_missing\(\s*([^()\s]+)\s*\)\s*\))$/.exec(condition)?.slice(1).find((one) => one !== undefined)
  return column !== undefined && needs.has(column)
}

/** The conditions that most of them have, each as a question writes it. */
export function usualOf(askable: Askable, table: string): string[] {
  const own = askable.tables.find(({ id }) => id === table)
  const all = own ? inNamesOf(own, askable) : saidIn(askable)
  const numbers = all.filter((one) => one.table === table || (own !== undefined && one.counts === own.name))
  // `count_different(customer.no)` of the orders that are not cancelled counts customers. That an order is not cancelled says nothing of a customer, who can have none or many
  const reach = own === undefined ? null : ledFrom(askable, table)
  const of = countsOf(numbers.map((one) => (one.table === table || reach === null ? one : { ...one, conditions: one.conditions.filter((condition) => [...tablesIn(condition)].every((name) => reach.has(name))) })))
  const usual = [...of].filter(([one, many]) => many * 2 >= numbers.length && (many >= FEWEST_ALIKE || isOfCompany(one, own?.name, all))).map(([one]) => one)
  // what its own numbers say is said as they write it. What others say of it has to be something that a question can write
  const asWritten = (one: string): string | undefined => numbers.find((number) => number.table === table && number.written.has(one))?.written.get(one)
  return [...new Set([...usual, ...besideOf(all, table, own)])].flatMap((one) => asWritten(one) ?? (isOpen(one, askable) ? [own ? withoutTable(one, own.name) : one] : [])).map(inAQuestion)
}
/** The names of a table, and of those of which each of its rows has one: a line has an order, and the order has a customer. A row of the CRM's list of customers is one customer of the company too. */
function ledFrom(askable: Askable, table: string): Set<string> {
  const found = ledTo(askable, [table])
  return new Set(askable.tables.flatMap(({ id, name }) => (found.has(id) ? [name] : [])))
}
/** The ids of these tables, and of those of which each of their rows has one. */
export function ledTo({ tables, links }: Askable, ids: Iterable<string>): Set<string> {
  const found = new Set(ids)
  // a set goes on with what is added to it meanwhile
  for (const id of found) {
    for (const { from, to, many } of links) {
      if (from.table === id && (many === 'from' || many === 'none')) found.add(to.table)
      if (to.table === id && (many === 'to' || many === 'none')) found.add(from.table)
    }
    for (const { id: whole, thing } of tables) if (thing?.parts.some((part) => part.table.id === id)) found.add(whole)
  }
  return found
}
/**
 * A contract stands in the map twice: as the table of the CRM, and as the thing of the company that this table leads. Its rows are the same, so what the numbers of the one say holds for the other, and
 * here they say it with the names of this one.
 */
function inNamesOf(own: AskableTable, askable: Askable): Said[] {
  const lead = own.thing?.parts[0]
  const same: ReadonlyArray<{ id: string; name: string; nameHere: (column: string) => string | undefined }> = lead
    ? [{ id: lead.table.id, name: lead.table.name, nameHere: (column) => Object.keys(own.thing!.from).find((name) => own.thing!.from[name]!.part === lead.name && own.thing!.from[name]!.field === column) }]
    : askable.tables.filter(({ thing }) => thing?.parts[0]!.table.id === own.id).map((thing) => ({ id: thing.id, name: thing.name, nameHere: (column) => { const { object, field } = placeOf(thing, column); return object === own.id ? field : undefined } }))
  if (same.length === 0) return saidIn(askable)
  const inNames = (condition: string): string => condition.replace(WORD, (word: string, at: number) => {
    const dot = word.lastIndexOf('.')
    const here = isColumn(word, at, condition) ? same.find(({ name }) => name === word.slice(0, dot))?.nameHere(word.slice(dot + 1)) : undefined
    return here === undefined ? word : `${own.name}.${here}`
  })
  return saidIn(askable).map((one): Said => {
    const isSame = same.some(({ id }) => id === one.table)
    return { table: isSame ? own.id : one.table, counts: same.some(({ name }) => name === one.counts) ? own.name : one.counts, conditions: one.conditions.map(inNames), written: isSame ? new Map() : one.written }
  })
}
/** How many of these numbers say each condition. */
function countsOf(numbers: readonly Said[]): Map<string, number> {
  const of = new Map<string, number>()
  for (const { conditions } of numbers) for (const one of conditions) of.set(one, (of.get(one) ?? 0) + 1)
  return of
}
/** A condition of the map as a question writes it. */
export const inAQuestion = (condition: string): string => condition.replace(/"((?:[^"\\]|\\.)*)"/g, (_, text: string) => `'${text.replaceAll("'", "''")}'`).replaceAll(' == ', ' = ')
/**
 * A table with one number of its own, whose condition is about another table, such as `not customer.is_test` of a contract: one number is no habit, and it is one of the company when most of its
 * numbers that say anything about the customer say this.
 */
function isOfCompany(condition: string, own: string | undefined, all: readonly Said[]): boolean {
  const tables = tablesIn(condition)
  if (tables.size !== 1 || own === undefined || tables.has(own)) return false
  const [table] = tables
  const speak = all.filter(({ conditions }) => conditions.some((one) => tablesIn(one).has(table!)))
  const many = speak.filter(({ conditions }) => conditions.includes(condition)).length
  return many >= FEWEST_BESIDE && many * 2 >= speak.length
}
/** What most numbers of other tables say of the rows of this one, when they say anything of them: `not customer.is_test` is `not is_test` of a customer. */
function besideOf(all: readonly Said[], table: string, own: AskableTable | undefined): string[] {
  if (!own) return []
  const speak = all.filter((one) => one.table !== table && one.counts !== own.name).map((one) => ({ ...one, conditions: one.conditions.filter((condition) => { const tables = tablesIn(condition); return tables.size === 1 && tables.has(own.name) }) })).filter(({ conditions }) => conditions.length > 0)
  return [...countsOf(speak)].filter(([, many]) => many >= FEWEST_BESIDE && many * 2 >= speak.length).map(([one]) => one)
}
/** Whether a question may touch every column in it. */
function isOpen(condition: string, { tables }: Askable): boolean {
  return columnsOf(condition).every((column) => {
    const at = column.lastIndexOf('.')
    const table = tables.find(({ name }) => name === column.slice(0, at))
    return table !== undefined && openColumns(table).includes(column.slice(at + 1))
  })
}
/** A name that is no text in quotes, no word of the language, and no function. */
const isColumn = (word: string, at: number, text: string): boolean => !/^["']/.test(word) && !NO_COLUMN.has(word.toLowerCase()) && !/^\s*\(/.test(text.slice(at + word.length))
const columnsOf = (text: string): string[] => [...text.matchAll(WORD)].flatMap(({ 0: word, index }) => (isColumn(word, index, text) ? [word] : []))
const tablesIn = (condition: string): Set<string> => new Set(columnsOf(condition).map((one) => one.slice(0, one.lastIndexOf('.'))))
const withTable = (text: string, table: string | undefined): string => text.replace(WORD, (word: string, at: number) => (isColumn(word, at, text) && !word.includes('.') ? `${table ?? ''}.${word}` : word))
const withoutTable = (text: string, table: string): string => text.replace(WORD, (word: string, at: number) => (isColumn(word, at, text) && word.slice(0, word.lastIndexOf('.')) === table ? word.slice(table.length + 1) : word))
/** The conditions that all have to hold, each as it is written. None when it is a choice between several. */
export function conditionsOf(where: string): string[] {
  const found: string[] = []
  let [depth, begin] = [0, 0]
  for (const { 0: part, index } of where.matchAll(/"(?:[^"\\]|\\.)*"|[()]|\s+(?:and|or)\s+/g)) {
    if (part === '(') depth++
    else if (part === ')') depth--
    else if (depth === 0 && part.trim() === 'or') return []
    else if (depth === 0 && part.trim() === 'and') { found.push(where.slice(begin, index).trim()); begin = index + part.length }
  }
  return [...found, where.slice(begin).trim()].filter((one) => one !== '')
}

/** The columns that a text names, without the table in front of them. A text in quotes names none. */
export const columnsNamed = (text: string): Set<string> =>
  new Set([...text.matchAll(NAME)].flatMap(([word]) => { const name = word.startsWith("'") ? '' : word.slice(word.lastIndexOf('.') + 1).toLowerCase(); return name === '' || NO_COLUMN.has(name) ? [] : [name] }))

/**
 * `state <> 'C'` where the numbers of the company take `state != 'X'`: the question leaves something out too, and not the same. Who takes only some of them (`state = 'A'`), or names X, has chosen.
 */
function leavesOutAnother(condition: string, question: string): boolean {
  const [, column, value] = /^(?:[\p{L}\p{N}_]+\.)?([\p{L}\p{N}_]+) != ('(?:[^']|'')*')$/u.exec(condition) ?? []
  if (column === undefined || question.includes(value!)) return false
  const uses = [...question.matchAll(new RegExp(`(?<![\\p{L}\\p{N}_])"?${RegExp.escape(column)}"?\\s*(<>|!=|not\\s+in\\b)?`, 'giu'))]
  return uses.length > 0 && uses.every(([, out]) => out !== undefined)
}

/** With this begins the note of an answer that was counted over more rows than most numbers of the company take. */
export const COUNTED_MORE = 'Counted without a number of the company'
/** And the note of one that is a number of the company, where such rows are only looked for: "customers with an order", and the cancelled ones are among them. */
export const LOOKED_IN_MORE = 'Looked for among all rows'
/** What the question says nothing about, of each of these tables. What was said of the first one is not said again of the next. */
export function sayUnusual(askable: Askable, tables: ReadonlyArray<{ id: string; name: string }>, question: string, begin: typeof COUNTED_MORE | typeof LOOKED_IN_MORE = COUNTED_MORE, /** Tables of the query around EXISTS. What is said of them belongs there, and not inside. */ around: readonly string[] = []): string[] {
  const said = columnsNamed(question.replaceAll('"', ' '))
  const told = new Set<string>()
  return tables.flatMap(({ id, name }) => {
    const whole = (condition: string): string => condition.replace(NAME, (word) => (word.startsWith("'") || word.includes('.') || NO_COLUMN.has(word.toLowerCase()) ? word : `${name}.${word}`))
    const open = usualOf(askable, id).filter((one) => !told.has(whole(one)) && (![...columnsNamed(one)].some((column) => said.has(column)) || leavesOutAnother(one, question)) && !around.some((outside) => [...one.matchAll(NAME)].some(([word]) => word.startsWith(`${outside}.`))))
    for (const one of open) told.add(whole(one))
    if (open.length === 0) return []
    const where = open.join(' and ')
    return [`${begin === COUNTED_MORE ? `${begin}: most of them take only the rows of ${name} with ${where}` : `${begin} of ${name}: most numbers of the company take only those with ${where}`}, and this question says nothing about that.${inOwnWords({ id, name }, where, askable)}`]
  })
}

/**
 * The tables in which rows are looked for. "Tickets that name no customer, or one that we do not have" looks for the one customer by the number of it, and a customer that left us is one that we have:
 * nothing is said of these.
 */
export function lookedIn(askable: Askable, chosen: readonly CheckedChoice[]): string[] {
  const isByKey = ({ isNot, tables: [own, ...more], where }: CheckedChoice): boolean => {
    const key = askable.tables.find(({ id }) => id === own!.id)?.key ?? []
    return isNot && where === null && more.length === 0 && own!.on?.only === null && key.length > 0 && key.every((field) => own!.on!.pairs.some(([mine]) => mine === `${own!.as}.${field}`))
  }
  return [...new Set(chosen.filter((one) => !isByKey(one)).flatMap(({ tables }) => tables.map(({ id }) => id)))]
}
