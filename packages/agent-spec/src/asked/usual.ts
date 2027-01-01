/**
 * What most numbers of a table say of the rows that count: that an order was not cancelled, and that its customer is no test. It stands in the numbers alone, and whoever counts there without one
 * forgets it. So it is said of the table before a question is written (tell.ts), and of an answer that leaves it out (check.ts).
 */
import type { Askable, AskableAcross, AskableNumber } from './askable.ts'

/** So many numbers of a table say the same of its rows, at least: then it holds for the table. */
const FEWEST_ALIKE = 2

/** The numbers of a table, and those of a thing that are made of several sources. */
export const numbersOf = ({ numbers, overThings }: Askable, table: string | null): Array<AskableNumber | AskableAcross> =>
  [...numbers.filter((one) => one.table === table), ...(overThings?.numbers ?? []).filter((one) => one.table === table)]

/** The conditions that most of them have, each as a question writes it. */
export function usualOf(askable: Askable, table: string): string[] {
  const numbers = numbersOf(askable, table)
  const of = new Map<string, number>()
  for (const { written } of numbers) for (const one of new Set(conditionsOf(written.where ?? ''))) of.set(one, (of.get(one) ?? 0) + 1)
  return [...of].filter(([, many]) => many >= FEWEST_ALIKE && many * 2 >= numbers.length).map(([one]) => one.replace(/"((?:[^"\\]|\\.)*)"/g, (_, text: string) => `'${text.replaceAll("'", "''")}'`).replaceAll(' == ', ' = '))
}
/** The conditions that all have to hold, each as it is written. None when it is a choice between several. */
function conditionsOf(where: string): string[] {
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

const NAME = /'(?:[^']|'')*'|[\p{L}_][\p{L}\p{N}_.]*/gu
const NO_COLUMN = new Set(['not', 'and', 'or', 'in', 'is', 'null', 'true', 'false', 'is_missing', 'between', 'like'])
/** The columns that a text names, without the table in front of them. A text in quotes names none. */
export const columnsNamed = (text: string): Set<string> =>
  new Set([...text.matchAll(NAME)].flatMap(([word]) => { const name = word.startsWith("'") ? '' : word.slice(word.lastIndexOf('.') + 1).toLowerCase(); return name === '' || NO_COLUMN.has(name) ? [] : [name] }))

/** With this begins the note of an answer that was counted over more rows than most numbers of the company take. */
export const COUNTED_MORE = 'Counted without a number of the company'
/** And the note of one that is a number of the company, where such rows are only looked for: "customers with an order", and the cancelled ones are among them. */
export const LOOKED_IN_MORE = 'Looked for among all rows'
/** Null: the question says something about each of these columns, whatever it is. */
export function sayUnusual(askable: Askable, table: { id: string; name: string }, question: string, begin: typeof COUNTED_MORE | typeof LOOKED_IN_MORE = COUNTED_MORE): string | null {
  const said = columnsNamed(question.replaceAll('"', ' '))
  const open = usualOf(askable, table.id).filter((one) => ![...columnsNamed(one)].some((name) => said.has(name)))
  if (open.length === 0) return null
  return begin === COUNTED_MORE ? `${begin}: most of them take only the rows of ${table.name} with ${open.join(' and ')}, and this question says nothing about that.`
    : `${begin} of ${table.name}: most numbers of the company take only those with ${open.join(' and ')}, and this question says nothing about that.`
}
