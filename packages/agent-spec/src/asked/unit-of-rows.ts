/**
 * "2,486,077 orders" for the turnover of these orders. A model that finds no currency writes as the unit what the rows are. That is right beside a count, and beside an amount that was added up it makes
 * a number of something else out of it.
 */
import type { Expr } from '../expr/index.ts'
import { partsOf } from '../meanings/index.ts'
import { nameWords } from '../names/index.ts'
import { isFormOf, wordsOf } from './words.ts'

const OVER_COLUMN: ReadonlySet<string> = new Set(['sum', 'average', 'min', 'max', 'percentile'])
/** Whether it adds up what stands in a column and counts nothing beside it. "Orders for each customer" and "orders this day, on average" count. */
export function isOfColumn(formula: Expr): boolean {
  const calls = [...partsOf(formula)].flatMap((part) => (part.kind === 'call' ? [part] : []))
  return calls.every(({ name }) => name !== 'count' && name !== 'count_different') && calls.some(({ name, args }) => OVER_COLUMN.has(name) && args[0] !== undefined && [...partsOf(args[0])].some(({ kind }) => kind === 'reference'))
}
/** Whether both are the same word in any form: "orders" and "Order". */
export function isSameName(one: string, other: string): boolean {
  const [these, those] = [wordsOf(one), wordsOf(other)]
  return these.length > 0 && these.length === those.length && these.every((word, at) => word === those[at] || isFormOf(word, those[at]!))
}
/** "Delivered quantity: 64,560 quantity": the word says nothing of what was counted. Neither does "stock quantity". */
export function isNoUnit(unit: string): boolean {
  const words = nameWords(unit.normalize('NFC'))
  return words.some((word) => HOW_MUCH.has(word)) || (words.length > 0 && words.every((word) => IN_ALL.has(word))) || /(?:数量|數量|수량|件数|金额|金額|금액|合计|合計|합계)$/u.test(unit.trim())
}
const HOW_MUCH = new Set('quantity quantities qty amount amounts value values number numbers menge mengen wert werte betrag betrage anzahl quantite quantites montant valeur nombre cantidad importe valor numero quantita importo valore quantidade montante'.split(' '))
const IN_ALL = new Set('count total sum summe gesamt zahl somme suma somma soma average durchschnitt'.split(' '))
/** `rows`: what the rows are called over which the formula goes. */
export const namesRows = (unit: string, formula: Expr, rows: readonly string[]): boolean => isOfColumn(formula) && rows.some((name) => isSameName(unit, name))
