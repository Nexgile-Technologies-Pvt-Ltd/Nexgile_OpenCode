/**
 * "n/a" for a phone number, 9999-12-31 for a contract without an end, 1900-01-01 for a birthday that nobody knew, and 0 stars from whoever gave none (PRV-6, #2481). Somebody had to fill the field in. A
 * query takes each of them for what it looks like: 47 customers have a phone number, and the average customer is four years older than they are. Only the source says whether such values stand there, so it
 * is asked beside the question, and for these values alone: no other one comes back.
 */
import { typeOfData } from '../expr/index.ts'
import type { Expr, LiteralType } from '../expr/tree.ts'
import { columnsIn, partsOf } from '../meanings/index.ts'
import type { ObjectField } from '../schema/objects.ts'
import type { Askable } from './askable.ts'
import type { CheckedColumn, CheckedQuestion } from './check.ts'
import { codesOf, conditionsIn } from './forgotten-codes.ts'
import { clip, valuesOf } from './looks-past.ts'
import { MOST_COLUMNS, titleOf, word } from './unexplained.ts'

/** What a query makes of such a value: it says that something is there, that nothing is missing, that it is one more of different ones, or what it is worth. */
export const TAKEN_FOR = {
  there: 'these rows count here as filled in',
  missing: 'these rows do not count here as empty',
  different: 'each of them counts here as a value of its own',
  value: 'they count here like any other value',
} as const
type TakenFor = keyof typeof TAKEN_FOR
/** In the note of an answer that has such values. */
export const FILL_EMPTY = 'has values that often only fill an empty field'

type Rows = ReadonlyArray<ReadonlyArray<string | null>>
export interface StandsForNothing {
  /** Of texts one line for each, with how many rows have it. Of days and numbers one line with the number of rows for each of them. */
  asks: CheckedQuestion
  /** Only the rows with one of these texts are asked for, in the way in which a source is asked for many keys. */
  among: { column: string; texts: readonly string[] } | null
  /** The sentence for whoever reads the answer, out of these lines. Null: there is none of these values. */
  note: (rows: Rows) => string | null
}

/** As people and programs write them. Each is compared as it stands, so a source with many rows has only a list of texts to look for. "X" is none of them: in many systems it says yes. */
const TEXTS = [
  ...['n/a', 'unknown', 'none', 'null', 'tbd', 'xxx', 'missing', 'unbekannt', 'keine', 'inconnu', 'desconocido', 'sconosciuto', 'desconhecido'].flatMap((one) => [one, `${one[0]!.toUpperCase()}${one.slice(1)}`, one.toUpperCase()]),
  'n.a.', 'N.A.', 'k.A.', 'k. A.', 'keine Angabe', 'not available', 'Not available', '-', '--', '---', '.', '?', '??', '0', '000', '0000', '00000', '000000', '0000000000', '不明', '未知', '無', '无', '없음', '미상',
].filter((one, at, all) => all.indexOf(one) === at)
/** Before the first rows of any company, the day on which computers begin to count, and after the last one. */
const EARLY = ['0001-01-01', '1753-01-01', '1800-01-01', '1899-12-30', '1899-12-31', '1900-01-01', '1901-01-01', '1970-01-01']
const LATE = ['2099-12-31', '2199-12-31', '2999-12-31', '3000-01-01', '9999-01-01', '9999-12-31']
const NUMBERS = ['0', '-1', '-9', '-99', '-999', '-9999', '999', '9999', '99999', '999999', '9999999', '99999999', '999999999']
/** 99999 beside prices up to 400 is none, and 999 beside one of 800 is a price. */
const FAR = 5
/** So many stars, points or grades a scale has at most. One that goes to ten often begins with 0. */
const SCALE = 7
const MOST_SAID = 3

const at = { from: 0, to: 0 }
const column = (path: string): Expr => ({ kind: 'reference', reference: { root: 'row', path: [path] }, ...at })
const literal = (type: Exclude<LiteralType, 'boolean'>, value: string): Expr => ({ kind: 'literal', type, value, ...at })
const call = (name: string, args: Expr[]): Expr => ({ kind: 'call', name, args, ...at })
const both = (all: ReadonlyArray<Expr | null | undefined>): Expr | null => all.reduce<Expr | null>((left, right) => (left && right ? { kind: 'logic', op: 'and', left, right, ...at } : (left ?? right ?? null)), null)
const pathOf = (expr: Expr | undefined): string | null => (expr?.kind === 'reference' && expr.reference.root === 'row' ? expr.reference.path.join('.') : null)

type Kind = 'text' | 'day' | 'number'
function kindOf(field: ObjectField): Kind | null {
  const { kind } = typeOfData(field)
  return kind === 'text' ? 'text' : kind === 'date' || kind === 'time' ? 'day' : kind === 'whole' || kind === 'decimal' || kind === 'money' ? 'number' : null
}
/** A column, what it is taken for, and the rows of which that is so. */
interface Use { path: string; for: TakenFor; rows: Expr | null; values?: readonly string[] }

/** What a list of conditions says of single columns. `beside`: what holds besides them. */
function usesIn(conditions: readonly Expr[], beside: Expr | null): Use[] {
  const rows = both([beside, ...conditions])
  const sides = new Map<string, { from: boolean; to: boolean }>()
  const uses: Use[] = []
  for (const [place, one] of conditions.entries()) {
    const [isNot, of] = one.kind === 'not' ? [true, one.of] : [false, one]
    if (of.kind === 'call' && of.name === 'is_missing') {
      const path = pathOf(of.args[0])
      if (path !== null) uses.push(isNot ? { path, for: 'there', rows } : { path, for: 'missing', rows: both([beside, ...conditions.filter((_, other) => other !== place)]) })
    }
    if (one.kind !== 'compare' || one.op === '!=') continue
    for (const [side, isLeft] of [[one.left, true], [one.right, false]] as const) {
      const path = pathOf(side)
      if (path === null) continue
      const said = sides.get(path) ?? { from: false, to: false }
      if (one.op === '==' || one.op.startsWith('>') === isLeft) said.from = true
      if (one.op === '==' || one.op.startsWith('<') === isLeft) said.to = true
      sides.set(path, said)
    }
  }
  // "born before 1960" takes 1900-01-01 with it. "Ends after today" means the one of 9999 too, so of days only the early ones are looked for
  for (const [path, { from, to }] of sides) if (from !== to) uses.push({ path, for: 'value', rows, values: to ? [...EARLY, ...NUMBERS] : NUMBERS })
  return uses
}
/** What is worked out of a column over many rows, and how many arguments say of what. One more is the condition of the rows that it takes. */
const WORKED: Readonly<Record<string, number>> = { average: 1, min: 1, max: 1, sum: 1, count_different: 1, count: 0 }
function usesOf({ where, columns, order, keys, isGrouped }: CheckedQuestion): Use[] {
  const calls = [...columns.flatMap(({ from }) => ('formula' in from ? [...partsOf(from.formula)] : [])), ...order.flatMap(({ by }) => ('formula' in by ? [...partsOf(by.formula)] : []))]
    .flatMap((part) => (part.kind === 'call' && Object.hasOwn(WORKED, part.name) ? [part] : []))
  const first = where === null ? [] : usesIn(conditionsIn(where), null)
  return [
    ...first,
    ...calls.flatMap(({ name, args }): Use[] => {
      const only = args[WORKED[name]!] ?? null
      const rows = both([where, only])
      const of = WORKED[name] === 0 ? undefined : args[0]
      const worked = of === undefined ? [] : name === 'count_different' ? [pathOf(of)].flatMap((path): Use[] => (path === null ? [] : [{ path, for: 'different', rows }])) : columnsIn(of).map((path): Use => ({ path, for: 'value', rows }))
      // one wrong number of many changes an average, and a sum is as wrong as its rows: nobody is asked for each turnover. How long something took is another matter
      const isSum = name === 'sum' && of !== undefined && pathOf(of) !== null
      return [...(isSum ? [] : worked), ...(only === null ? [] : usesIn(conditionsIn(only), where))]
    }),
    // "our oldest customers": a list that begins with them
    ...(isGrouped ? [] : order.slice(0, 1).flatMap(({ by, isDescending }): Use[] => {
      const key = 'key' in by ? keys[by.key] : undefined
      return key?.kind === 'field' || (key?.kind === 'part' && key.part === 'day') ? [{ path: key.field, for: 'value', rows: where, values: [...(isDescending ? LATE : EARLY), ...NUMBERS.filter((one) => one.startsWith('9') === isDescending)] }] : []
    })),
  ]
}

/** What is to be asked beside a question. `text`: as it is written. What a number of the company goes by, somebody has approved. */
export function mayStandForNothing(text: string, question: CheckedQuestion, askable: Askable): StandsForNothing[] {
  if (question.across) return []
  const seen = new Set<string>()
  return usesOf(question).flatMap((use): StandsForNothing[] => {
    const [as, name] = [use.path.slice(0, use.path.lastIndexOf('.')), use.path.slice(use.path.lastIndexOf('.') + 1)]
    const table = askable.tables.find(({ id }) => id === question.tables.find((one) => one.as === as)?.id)
    const field = table?.fields[name]
    const kind = field && kindOf(field)
    if (!table || !field || !kind || seen.has(use.path) || !word(name).test(text)) return []
    const known = new Set(codesOf(field).map(({ value }) => value))
    const values = (kind === 'text' ? (use.for === 'value' ? [] : TEXTS) : kind === 'day' ? [...EARLY, ...LATE] : use.for === 'value' ? NUMBERS : []).filter((one) => !known.has(one) && (use.values === undefined || use.values.includes(one)))
    if (values.length === 0) return []
    seen.add(use.path)
    const of = `"${titleOf(name, field)}" of "${table.title}"`
    const note = (found: readonly Found[]): string | null => noteOf(of, use.for, found)
    if (kind === 'text') return [{ asks: valuesOf(question, use.path, use.rows), among: { column: use.path, texts: values }, note: (rows) => note(rows.flatMap(([value, many]) => (value ? [{ value, many: Number(many) }] : []))) }]
    return [{ asks: asksFor(question, use, kind, values), among: null, note: ([line]) => note(line ? foundIn(line, kind, values) : []) }]
  }).slice(0, MOST_COLUMNS)
}
/** How many rows have each of these days or numbers, and of numbers the smallest and the largest other one. */
function asksFor({ tables, chosen, today, used }: CheckedQuestion, { path, rows }: Use, kind: 'day' | 'number', values: readonly string[]): CheckedQuestion {
  const of = values.map((value) => literal(kind === 'day' ? 'date' : 'whole', value))
  const isOne = (one: Expr): Expr => ({ kind: 'compare', op: '==', left: column(path), right: one, ...at })
  const made = (title: string, how: CheckedColumn['how'], formula: Expr): CheckedColumn => ({ title, how, kind: how === 'count' ? 'whole' : 'number', from: { formula }, isOwnTitle: true, unit: null, digits: null, isPersonal: false, number: null })
  const others: Expr = { kind: 'not', of: call('one_of', [column(path), ...of]), ...at }
  return {
    tables, ...(chosen && { chosen }), where: kind === 'number' ? rows : both([rows, call('one_of', [column(path), ...of])]), keys: [], isGrouped: true, having: null, today, notes: [], limit: 1, used: { ...used, numbers: [], periods: [] }, order: [],
    columns: [
      ...of.map((one, place) => made(`n${place}`, 'count', call('count', [isOne(one)]))),
      ...(kind === 'number' ? [made('smallest', 'min', call('min', [column(path), others])), made('largest', 'max', call('max', [column(path), others]))] : []),
    ],
  }
}
interface Found { value: string; many: number }
function foundIn(line: ReadonlyArray<string | null>, kind: 'day' | 'number', values: readonly string[]): Found[] {
  const found = values.map((value, place) => ({ value, many: Number(line[place] ?? 0) })).filter(({ many }) => many > 0)
  const [smallest, largest] = [line[values.length], line[values.length + 1]]
  if (kind === 'day') return found
  // where nothing else stands, there is nothing to hold them against
  return smallest == null || largest == null ? [] : found.filter(({ value }) => isNone(Number(value), Number(smallest), Number(largest)))
}
function noteOf(of: string, as: TakenFor, found: readonly Found[]): string | null {
  const said = found.toSorted((one, other) => other.many - one.many).slice(0, MOST_SAID).map(({ value, many }) => `"${clip(value)}" ${many}`)
  return said.length === 0 ? null : `${of} ${FILL_EMPTY}, ${said.length < 2 ? said.join('') : `${said.slice(0, -1).join(', ')} and ${said.at(-1)!}`}, and ${TAKEN_FOR[as]}.`
}
/** Whether a number is none beside all the others: less than nothing where nothing else is, far above them, or 0 where a scale begins with 1. */
const isNone = (value: number, smallest: number, largest: number): boolean => (value < 0 ? smallest >= 0 : value === 0 ? smallest >= 1 && largest <= SCALE && largest > smallest : smallest >= 0 && value >= largest * FAR)
