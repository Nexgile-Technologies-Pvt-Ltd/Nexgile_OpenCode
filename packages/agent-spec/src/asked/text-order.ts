/**
 * "Which is our largest invoice?", in a table that came out of a file, where each amount is a text (PRV-6, #2481). For a database "9994.41" stands behind "10721.52" then, so the largest invoice is a wrong
 * one, and nothing looks odd. A query cannot add such a column up, nor look for what is above 5,000 in it, because its type says that it is a text. Only its order could still be asked for.
 */
import { guessWriting, readCell, type Writing } from '../make-tests/past/read-cell.ts'
import type { Askable } from './askable.ts'
import { fieldOf, needsItsTable, ofItsTable, sideOf } from './asked-beside.ts'
import type { CheckedQuestion } from './check.ts'
import { valuesOf } from './looks-past.ts'
import { titleOf } from './unexplained.ts'

type Line = ReadonlyArray<string | null>

/** So many values are looked at when only the first lines of an order came. */
const MOST_LOOKED_AT = 200
/** So many of a hundred filled values have to be numbers: an import leaves "n/a" or a dash here and there. */
const NEARLY_ALL = 90

/** The column by which a question is sorted first, when it holds texts. `at`: where it stands in a line, or null when the question only sorts by it. */
function firstOrder({ order, keys, columns }: CheckedQuestion): { field: string; at: number | null } | null {
  const [first] = order
  const key = first && 'key' in first.by ? keys[first.by.key] : undefined
  if (key?.kind !== 'field') return null
  const at = columns.findIndex(({ from }) => 'key' in from && keys[from.key] === key)
  return at >= 0 && columns[at]!.kind !== 'text' ? null : { field: key.field, at: at < 0 ? null : at }
}

/** `EUR` and `€`, and no other letters: the bill `R9` is no nine rand. */
const hasOnlyMoney = (text: string): boolean => (text.match(/\p{L}+/gu) ?? []).every((word) => /^[A-Z]{3}$/.test(word))
/** What a text is worth as an amount, with the sign for its money or without: `1.234,56 €`. Null: it is none. */
function numberIn(text: string, writing: Writing): { value: number; digits: number } | null {
  if (!hasOnlyMoney(text)) return null
  const read = readCell(text, { type: 'string', format: 'decimal' }, writing)
  if (!('value' in read) || typeof read.value !== 'string') return null
  const whole = text.split(writing.decimal)[0]!
  return { value: Number(read.value), digits: whole.replace(/\D/g, '').length }
}

/**
 * Numbers that texts would put into another order than the one of the numbers. As long as all have as many digits before the point, such as the code of a place, a year or `000123`, the two orders are the
 * same. So this also holds for a database that looks past dots and commas when it sorts.
 */
function readAsNumbers(texts: readonly string[]): Map<string, number> | null {
  const filled = texts.filter((one) => one.trim() !== '')
  const writing = guessWriting(filled)
  const numbers = new Map(filled.flatMap((text) => { const number = numberIn(text, writing); return number === null ? [] : [[text, number] as const] }))
  if (numbers.size < 2 || filled.filter((text) => numbers.has(text)).length * 100 < filled.length * NEARLY_ALL) return null
  const all = [...numbers.values()]
  const isSame = new Set(all.map(({ digits }) => digits)).size === 1 && all.filter(({ value }) => value < 0).length < 2
  return isSame ? null : new Map([...numbers].map(([text, { value }]) => [text, value]))
}

/** All lines of an answer, in the order of the numbers that their texts are. What is none of them keeps its place. Without such a column, the lines come back as they are. */
export function inOrderOfNumbers<T extends Line>(question: CheckedQuestion, rows: readonly T[]): readonly T[] {
  const first = firstOrder(question)
  if (first?.at == null || rows.length < 2) return rows
  const at = first.at
  const numbers = readAsNumbers(rows.flatMap((row) => row[at] ?? []))
  if (numbers === null) return rows
  const way = question.order[0]!.isDescending ? -1 : 1
  const worth = (row: T): number | undefined => numbers.get(row[at] ?? '')
  const sorted = rows.filter((row) => worth(row) !== undefined).sort((one, other) => way * (worth(one)! - worth(other)!))
  return rows.map((row) => (worth(row) === undefined ? row : sorted.shift()!))
}

export interface TextOrder {
  /**
   * Values of the column, among the rows of the question. When no single source can be asked that, because another one says which rows count, `alone` asks the one table that has the column, which is one
   * of `tablesOfSums`. Null: there is no such question.
   */
  values: CheckedQuestion | null
  alone: CheckedQuestion | null
  /** Why nobody can say which are the first. Null: the order is right. */
  problem: (rows: readonly Line[]) => string | null
  /** What the answer says when nobody could look. */
  unseen: string
}
/** For a question of which only the first lines came: what else to look at before they are believed. Null: it is sorted by no text, or by words. */
export function firstByText(question: CheckedQuestion, rows: readonly Line[], askable: Askable): TextOrder | null {
  const first = firstOrder(question)
  if (first === null) return null
  const { field, at } = first
  const name = fieldOf(field)
  const table = askable.tables.find(({ id }) => id === question.tables.find((one) => one.as === sideOf(field))?.id)
  const of = table?.fields[name]
  if (!table || of?.type !== 'string' || of.format !== undefined) return null
  const shown = at === null ? [] : rows.flatMap((row) => row[at]?.trim() || [])
  // a list of names costs its source nothing more
  if (shown.length > 0 && !shown.some((text) => /\d/.test(text) && numberIn(text, guessWriting([text])) !== null)) return null
  const itself = ofItsTable(question, table, field, question.where)
  const column = `"${titleOf(name, of)}" of "${table.title}"`
  return {
    values: question.across ? null : { ...valuesOf(question, field, question.where), limit: MOST_LOOKED_AT },
    alone: question.across || needsItsTable(question, table) ? { ...valuesOf(itself.question, itself.path, itself.rows), limit: MOST_LOOKED_AT } : null,
    problem: (more) => (readAsNumbers([...new Set([...shown, ...more.flatMap(([value]) => value ?? [])])]) === null ? null
      : `${column} holds numbers, and the source keeps them as texts. Texts are sorted sign by sign, so "9" comes after "10", and nobody can say which lines are the first ones by it. Sort by a column that is a number or a day, when one says the same. When there is none, this cannot be answered: the source has to give it as a number first, for example in a view of the database. When the order does not matter, leave it out.`),
    unseen: `${column} is sorted as a text here, and nobody could look whether it holds numbers. As texts, "9" comes after "10", so other lines can be the first ones.`,
  }
}
