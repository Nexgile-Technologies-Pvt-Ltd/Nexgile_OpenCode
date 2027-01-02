/**
 * A list out of a spreadsheet or a warehouse has a line for North, one for South, and one more that says "Total" in the same column (PRV-6, #2481). A sum over it counts everything twice, an average is too
 * high, and the region with the largest turnover is called "Total". Only the source says whether such a line stands there. Each table that can have one is asked for these words alone, and where it has
 * some, the rows of the question are asked for how much of the sum these lines hold.
 */
import { typeOfData } from '../expr/index.ts'
import type { Expr } from '../expr/tree.ts'
import { columnsIn, partsOf } from '../meanings/index.ts'
import type { ObjectField } from '../schema/objects.ts'
import type { Askable, AskableTable } from './askable.ts'
import type { CheckedColumn, CheckedQuestion } from './check.ts'
import { clip, valuesOf } from './looks-past.ts'
import { tablesOfSums } from './things.ts'
import { titleOf } from './unexplained.ts'

/** In the note of an answer that counts such lines. */
export const HOLDS_TOTALS = 'has lines that hold a total of the others'

type Row = ReadonlyArray<string | null>
/** Of each of some words, how many rows have it in this column. */
interface WordsIn { values: CheckedQuestion; among: { column: string; texts: readonly string[] } }
/** One text of a table that can say "Total". */
export interface MayHoldTotals {
  /** Which text of which table it is: what makes it the same for the next question. */
  of: string
  /** What the whole table is asked for, and no row of the question is in it. */
  asks: WordsIn
  /** What the rows of the question are asked for then. Null: the table has none of these words. */
  further: (values: readonly Row[]) => FurtherAbout | null
}
interface FurtherAbout extends WordsIn {
  /** How many of them have one of these words, how many have none, and how much of the first sum each of both holds. */
  sums: CheckedQuestion
  /** The sentence for whoever reads the answer. Null: nothing is counted twice, as far as anybody can see. */
  note: (values: readonly Row[], line: Row | undefined) => string | null
}

const forms = (words: readonly string[]): string[] => [...new Set(words.flatMap((one) => [one, `${one[0]!.toUpperCase()}${one.slice(1)}`, one.toUpperCase()]))]
/** These say by themselves what they are. */
const SAY_SO = forms([
  'total', 'totals', 'grand total', 'subtotal', 'sub-total', 'sum', 'gesamt', 'gesamtsumme', 'summe', 'zwischensumme', 'insgesamt', 'total général', 'sous-total', 'somme', 'total general', 'suma', 'totale', 'somma', 'soma', 'totaal', 'razem', 'suma końcowa',
  '合計', '総計', '小計', '合计', '总计', '總計', '小计', '합계', '총계', '소계',
])
/** And these can be anything: a price for "all" customers is a price of its own. Only the sums tell. */
const CAN_BE = [...forms(['all', 'overall', 'alle', 'tous', 'toutes', 'todos', 'todas', 'tutti', 'tutte']), '*', '全体', '全部', 'すべて', '전체']
/** "All regions" in the column "Region". */
const ofAll = (title: string): string[] => [title, title.toLowerCase()].flatMap((one) => [`All ${one}s`, `All ${one}`, `all ${one}s`, `Alle ${one}en`, `Alle ${one}n`, `Alle ${one}`, `Total ${one}`])

/** A table has so many texts at most that are asked about, and a question so many of them in all. */
const MOST_TEXTS = 6
const MOST_ASKED = 9
/** So many of these words in one column are looked at, and as many are said. */
const MOST_WORDS = 8
const MOST_SAID = 3
/** A customer who is called "Total" has a part of the turnover, and a line for a total has what the others have together: the half where a second total stands beside it, and twice as much where each group has its own. */
const LEAST = 0.3
const SAME = [1 / 3, 1 / 2, 1, 2, 3]
const ABOUT = 0.005

const at = { from: 0, to: 0 }
const column = (path: string): Expr => ({ kind: 'reference', reference: { root: 'row', path: [path] }, ...at })
const call = (name: string, args: Expr[]): Expr => ({ kind: 'call', name, args, ...at })
const isOneOf = (path: string, texts: readonly string[]): Expr => call('one_of', [column(path), ...texts.map((value): Expr => ({ kind: 'literal', type: 'text', value, ...at }))])
const not = (of: Expr): Expr => ({ kind: 'not', of, ...at })
const both = (left: Expr | null | undefined, right: Expr): Expr => (left ? { kind: 'logic', op: 'and', left, right, ...at } : right)
const counted = (title: string, formula: Expr): CheckedColumn => ({ title, how: 'count', kind: 'whole', from: { formula }, isOwnTitle: true, unit: null, digits: null, isPersonal: false, number: null })
const summed = (title: string, formula: Expr): CheckedColumn => ({ ...counted(title, formula), how: 'sum', kind: 'number' })
/** One line over these rows, and nothing else of the question. */
const oneLine = ({ tables, chosen, where, today, used }: CheckedQuestion, columns: CheckedColumn[]): CheckedQuestion =>
  ({ tables, ...(chosen && { chosen }), where, keys: [], isGrouped: true, having: null, today, notes: [], limit: 1, used: { ...used, numbers: [], periods: [] }, order: [], columns })

const ADDS: ReadonlySet<string> = new Set(['sum', 'average', 'count', 'count_different', 'min', 'max', 'percentile'])
/** The first sum of a question with the condition of its rows, or else its first average: what that is of can be added up just to see what the lines hold. */
function firstSum({ columns, order }: CheckedQuestion): { of: Expr; only: Expr | undefined; isSum: boolean } | null {
  const parts = [...columns.map(({ from }) => from), ...order.map(({ by }) => by)].flatMap((from) => ('formula' in from ? [...partsOf(from.formula)] : []))
  for (const name of ['sum', 'average']) for (const part of parts) if (part.kind === 'call' && part.name === name && part.args[0] && columnsIn(part.args[0]).length > 0) return { of: part.args[0], only: part.args[1], isSum: name === 'sum' }
  return null
}
const isMade = ({ columns }: CheckedQuestion): boolean => columns.some(({ from }) => 'formula' in from && [...partsOf(from.formula)].some((part) => part.kind === 'call' && ADDS.has(part.name)))

/** A text that can say anything. One with a list of its own says which words there are. */
function wordsFor(name: string, field: ObjectField): string[] {
  if (typeOfData(field).kind !== 'text') return []
  const words = [...SAY_SO, ...CAN_BE, ...ofAll(titleOf(name, field))].filter((one, place, all) => all.indexOf(one) === place)
  const { enum: fixed } = field as { enum?: readonly unknown[] }
  return fixed === undefined ? words : words.filter((one) => fixed.includes(one))
}
/**
 * Whether a table can hold a line for a total at all. An invoice has its number and its customer, and nobody writes a total between them: most tables are of this kind, they are the large ones, and they
 * are not asked. A list of numbers belongs to nothing, or is told apart by its region and its month, and then the table that says what its regions are called can have the line too.
 */
function canHold({ id, key, thing }: AskableTable, { links }: Pick<Askable, 'links'>, beside: readonly AskableTable[]): boolean {
  if (thing !== undefined) return false
  const isIn = ({ from, to }: (typeof links)[number], other: string): boolean => (from.table === id && to.table === other) || (to.table === id && from.table === other)
  return key.length !== 1 || !links.some(({ from, to }) => from.table === id || to.table === id) || beside.some((other) => other.id !== id && other.key.length !== 1 && links.some((link) => isIn(link, other.id)))
}

/** What is to be asked beside a question. `sums`: what it asks of each source when it is about numbers over several, as in `mayStandForNothing`. */
export function mayHoldTotals(question: CheckedQuestion, askable: Askable, sums: readonly CheckedQuestion[] = []): MayHoldTotals[] {
  const tables = question.across ? tablesOfSums(askable.tables) : askable.tables
  const seen = new Set<string>()
  return (question.across ? sums.filter(({ isFirstDay }) => !isFirstDay) : [question]).flatMap((one) => {
    // whoever reads every line sees the total for what it is
    if (!isMade(one) && one.order.length === 0) return []
    const sum = firstSum(one)
    return one.tables.flatMap(({ id, as, once }): MayHoldTotals[] => {
      const table = tables.find((each) => each.id === id)
      if (!table || once !== undefined || seen.has(id) || !canHold(table, askable, tables.filter((other) => one.tables.some((each) => each.id === other.id)))) return []
      seen.add(id)
      const { chosen: _, ...rest } = one
      const alone: CheckedQuestion = { ...rest, tables: [{ as: 't0', id, isOptional: false, on: null }] }
      return Object.entries(table.fields).flatMap(([name, field]) => { const words = wordsFor(name, field); return words.length === 0 ? [] : [{ name, field, words }] }).slice(0, MOST_TEXTS).map(({ name, field, words }) => ({
        of: `${id} ${name}`, asks: { values: valuesOf(alone, `t0.${name}`, null), among: { column: `t0.${name}`, texts: words } },
        further: (all) => {
          const texts = all.flatMap(([value]) => value ?? []).slice(0, MOST_WORDS)
          if (texts.length === 0) return null
          const path = `${as}.${name}`
          const isTotal = isOneOf(path, texts)
          const isOther = both(not(call('is_missing', [column(path)])), not(isTotal))
          const parts = sum === null ? [] : [summed('total', call('sum', [sum.of, both(sum.only, isTotal)])), summed('others', call('sum', [sum.of, both(sum.only, isOther)]))]
          return {
            values: valuesOf(one, path, one.where), among: { column: path, texts },
            sums: oneLine(one, [counted('n', call('count', [isTotal])), counted('rest', call('count', [isOther])), ...parts]),
            note: (values, line) => {
              const [many, without, total, others] = (line ?? []).map((value) => Number(value ?? 0))
              if (!many || !without || without < 2) return null
              const said = values.flatMap(([value, n]) => (value && n ? [{ value, n }] : []))
              const isPlain = said.some(({ value }) => SAY_SO.includes(value))
              const share = total === undefined || !others ? null : total / others
              // where nothing is added up, the word alone tells: a margin of all regions is no sum of theirs
              const isTold = isPlain && !sum?.isSum ? true : share !== null && (isPlain ? share >= LEAST : SAME.some((like) => Math.abs(share / like - 1) < ABOUT))
              if (said.length === 0 || !isTold) return null
              const list = said.slice(0, MOST_SAID).map(({ value, n }) => `"${clip(value)}" ${n}`)
              return `"${titleOf(name, field)}" of "${table.title}" ${HOLDS_TOTALS}, ${list.length < 2 ? list.join('') : `${list.slice(0, -1).join(', ')} and ${list.at(-1)!}`}, and they count here like any other line.`
            },
          }
        },
      }))
    })
  }).slice(0, MOST_ASKED)
}
