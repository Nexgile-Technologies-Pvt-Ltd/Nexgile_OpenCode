/**
 * What most numbers of a table say of the rows that count: that an order was not cancelled, and that its customer is no test. It stands in the numbers alone, and whoever counts there without one
 * forgets it. So it is said of the table before a question is written (tell.ts), and of an answer that leaves it out (check.ts).
 */
import { openColumns, type Askable, type AskableAcross, type AskableNumber } from './askable.ts'
import type { CheckedChoice } from './check.ts'

/** So many numbers of a table say the same of its rows, at least: then it holds for the table. */
const FEWEST_ALIKE = 2
/** And so many of other tables that look at its rows on the way, as the numbers of orders look at their customer. They speak of it beside their own rows, so it takes one more. */
const FEWEST_BESIDE = 3

/** The numbers of a table, and those of a thing that are made of several sources. */
export const numbersOf = ({ numbers, overThings }: Askable, table: string | null): Array<AskableNumber | AskableAcross> =>
  [...numbers.filter((one) => one.table === table), ...(overThings?.numbers ?? []).filter((one) => one.table === table)]

/** The conditions that most of them have, each as a question writes it. */
export function usualOf(askable: Askable, table: string): string[] {
  const numbers = numbersOf(askable, table)
  const of = new Map<string, number>()
  for (const { written } of numbers) for (const one of new Set(conditionsOf(written.where ?? ''))) of.set(one, (of.get(one) ?? 0) + 1)
  const own = [...of].filter(([, many]) => many >= FEWEST_ALIKE && many * 2 >= numbers.length).map(([one]) => one)
  return [...new Set([...own, ...besideOf(askable, table)])].map(inAQuestion)
}
/** A condition of the map as a question writes it. */
export const inAQuestion = (condition: string): string => condition.replace(/"((?:[^"\\]|\\.)*)"/g, (_, text: string) => `'${text.replaceAll("'", "''")}'`).replaceAll(' == ', ' = ')
/** What most numbers of other tables say of the rows of this one, when they say anything of them: `not customer.is_test` is `not is_test` of a customer. */
function besideOf(askable: Askable, table: string): string[] {
  const own = askable.tables.find(({ id }) => id === table)
  if (!own) return []
  const open = new Set(openColumns(own))
  const of = new Map<string, number>()
  let speak = 0
  for (const { table: its, written } of [...askable.numbers, ...(askable.overThings?.numbers ?? [])]) {
    if (its === table) continue
    const said = new Set(conditionsOf(written.where ?? '').flatMap((one) => ownConditions(one, own.name, open) ?? []))
    if (said.size > 0) speak++
    for (const one of said) of.set(one, (of.get(one) ?? 0) + 1)
  }
  return [...of].filter(([, many]) => many >= FEWEST_BESIDE && many * 2 >= speak).map(([one]) => one)
}
/** A condition of another table as this one says it itself. Null: it names a column of any other table, or one that no question may touch. */
function ownConditions(condition: string, table: string, open: ReadonlySet<string>): string | null {
  let isOwn = false
  const text = condition.replace(WORD, (word) => {
    if (/^["']/.test(word) || NO_COLUMN.has(word.toLowerCase())) return word
    const column = word.startsWith(`${table}.`) ? word.slice(table.length + 1) : ''
    if (!open.has(column)) return '\0'
    isOwn = true
    return column
  })
  return isOwn && !text.includes('\0') ? text : null
}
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

export const NAME = /'(?:[^']|'')*'|[\p{L}_][\p{L}\p{N}_.]*/gu
/** The same in a formula, where a text stands in double quotes. */
const WORD = /"(?:[^"\\]|\\.)*"|'(?:[^']|'')*'|[\p{L}_][\p{L}\p{N}_.]*/gu
export const NO_COLUMN = new Set(['not', 'and', 'or', 'in', 'is', 'null', 'true', 'false', 'is_missing', 'between', 'like'])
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
    return [begin === COUNTED_MORE ? `${begin}: most of them take only the rows of ${name} with ${open.join(' and ')}, and this question says nothing about that.`
      : `${begin} of ${name}: most numbers of the company take only those with ${open.join(' and ')}, and this question says nothing about that.`]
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
