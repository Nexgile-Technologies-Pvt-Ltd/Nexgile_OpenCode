/**
 * In what a quantity is counted. 200 boxes and 65 kilograms are no 265 of anything, and a sum over the lines of an order adds them up without a word. So a number says its unit, or which
 * column says it in each row, and two units are never added up or compared. Nothing is converted: whoever knows how many kilograms a box has multiplies by it, and then it is another number.
 */
import type { Expr, MathOp } from '../expr/tree.ts'
import type { ObjectField } from '../schema/objects.ts'
import { fixedIn } from './rows.ts'

export interface UnitOf {
  /** Null: each row names its own, or nobody has said it. */
  unit: string | null
  /** The column with the unit of each row. Null: all rows have the same one, or nobody has said it. */
  holder: string | null
  /** What people call it, for a sentence. */
  called: string
  /** It was multiplied or divided by something, such as grams by 1000, and nobody knows in what the result is counted. */
  isMade?: true
}
/** One of the two beside a sign: what it is counted in, how it is written, and whether it is money. */
export interface UnitSide { unit: UnitOf | null; expr: Expr; isMoney: boolean }
export interface UnitMixed {
  unit: UnitOf | null
  /** A sentence when the two never belong together. */
  wrong?: string
  /** Of one of the two it is known, and of the other one nobody has said it. */
  unsaid?: { known: UnitOf; other: UnitOf }
}

/** Of a field. Null: it is no number, or it is an amount of money, and then there is nothing to say. `holder`: where the column with the unit is found here. */
export function unitOfField(field: ObjectField, called: string, holder = (name: string): string => name): UnitOf | null {
  if (field.type !== 'integer' && !(field.type === 'string' && field.format === 'decimal' && field.currency === undefined && field.currency_field === undefined)) return null
  return { unit: field.unit ?? null, holder: field.unit_field === undefined ? null : holder(field.unit_field), called }
}
export const isMoneyField = (field: ObjectField): boolean => field.type === 'string' && (field.currency !== undefined || field.currency_field !== undefined)

/** Each row names its own unit, and no condition says which one is meant. */
export const isOpenUnit = (unit: UnitOf | null): unit is UnitOf & { holder: string } => unit !== null && unit.holder !== null
/** With the conditions that hold in every row: `uom == "kg"` says in what all of them are counted. */
export function unitWith(unit: UnitOf | null, fixed: ReadonlyMap<string, string>): UnitOf | null {
  const said = unit === null || unit.holder === null ? undefined : fixed.get(unit.holder)
  return said === undefined ? unit : { ...unit!, unit: unit!.isMade ? null : said, holder: null }
}

/** How systems write the units that everybody knows: the codes of UN/ECE for orders and invoices, those of large systems, and what people write. Nothing else is taken for the same. */
const WRITTEN: Readonly<Record<string, readonly string[]>> = {
  kg: ['kgm', 'kgs', 'kilo', 'kilos', 'kilogram', 'kilograms', 'kilogramm'], g: ['grm', 'gr', 'gram', 'grams', 'gramm'], t: ['tne', 'tonne', 'tonnes'], mg: ['mgm'],
  l: ['ltr', 'liter', 'litre', 'liters', 'litres'], ml: ['mlt', 'milliliter', 'millilitre'], m: ['mtr', 'meter', 'metre', 'meters', 'metres'], cm: ['cmt'], mm: ['mmt'], km: ['kmt'],
  m2: ['mtk', 'm²', 'qm', 'sqm'], m3: ['mtq', 'm³', 'cbm'], kwh: [], h: ['hur', 'hr', 'hrs', 'hour', 'hours', 'std', 'stunde', 'stunden'],
  min: ['minute', 'minutes', 'minuten'], s: ['sec', 'second', 'seconds', 'sekunde', 'sekunden'], d: ['day', 'days', 'tag', 'tage', 'jour', 'jours'],
  piece: ['pieces', 'pc', 'pcs', 'pce', 'st', 'stk', 'stck', 'stück', 'stueck', 'ea', 'each', 'c62', 'h87'],
}
const SAME = new Map(Object.entries(WRITTEN).flatMap(([unit, others]) => [unit, ...others].map((one) => [one, unit] as const)))
/** A thousandth and a million times it differ by one letter alone: mW and MW. Where everything is in capital letters, that letter says nothing. */
const SMALL_OR_LARGE = /^([mM])(Wh?|g|Hz|V|J|Pa)$/
/** Two systems write one unit in two ways: "KG", "kg" and "KGM". */
export function isSameUnit(one: string, other: string): boolean {
  const plain = (unit: string): string => unit.trim().replace(/\.$/, '').toLowerCase()
  const [a, b] = [one.trim(), other.trim()]
  const [small, large] = [SMALL_OR_LARGE.exec(a)?.[1], SMALL_OR_LARGE.exec(b)?.[1]]
  if (small !== undefined && large !== undefined && small !== large) return false
  const [x, y] = [plain(a), plain(b)]
  return (SAME.get(x) ?? x) === (SAME.get(y) ?? y)
}

/** Whether two fields are counted in different things: pieces in one system and boxes in the other. Where somebody has not said it, or each row names its own in both, nobody knows. */
export function differByUnit(one: ObjectField, other: ObjectField): boolean {
  const [a, b] = [one, other].map((field) => (field.type === 'string' || field.type === 'integer' ? { unit: field.unit, holder: field.unit_field } : {}))
  if (a!.unit !== undefined && b!.unit !== undefined) return !isSameUnit(a!.unit, b!.unit)
  return (a!.unit !== undefined && b!.holder !== undefined) || (b!.unit !== undefined && a!.holder !== undefined)
}

const nameOfHolder = (holder: string): string => holder.replace(/^t\d+\./, '')
const inWhat = ({ unit, holder }: UnitOf): string => (holder === null ? `in ${unit}` : `in the unit that "${nameOfHolder(holder)}" names in each row`)
const different = (a: UnitOf, b: UnitOf): string => `"${a.called}" is counted ${inWhat(a)}, and "${b.called}" ${inWhat(b)}. They are never added up, taken from each other or compared, because nothing is converted.`

/** `1000`, `-2`, `24 * 60`. Null: it is not the same number in each row. */
function plainNumber(expr: Expr): number | null {
  switch (expr.kind) {
    case 'literal': return expr.type === 'whole' || expr.type === 'decimal' ? Number(expr.value) : null
    case 'minus': { const of = plainNumber(expr.of); return of === null ? null : -of }
    case 'math': {
      const [a, b] = [plainNumber(expr.left), plainNumber(expr.right)]
      return a === null || b === null ? null : expr.op === '+' ? a + b : expr.op === '-' ? a - b : expr.op === '*' ? a * b : a / b
    }
    default: return null
  }
}
const isCount = (expr: Expr): boolean => expr.kind === 'call' && (expr.name === 'count' || expr.name === 'count_different')
const isSame = (a: UnitOf, b: UnitOf): boolean => (a.holder !== null || b.holder !== null ? a.holder === b.holder : a.unit !== null && b.unit !== null && isSameUnit(a.unit, b.unit))
/** The map says it. */
type Said = UnitOf & ({ unit: string } | { holder: string })
const isSaid = (unit: UnitOf | null): unit is Said => unit !== null && (unit.unit !== null || unit.holder !== null)

/** Two numbers with a sign between them, or beside each other in a comparison, and in what the result is counted. */
export function mixedUnit(op: MathOp | 'compare', left: UnitSide, right: UnitSide): UnitMixed {
  const [a, b] = [left.unit, right.unit]
  const [x, y] = [plainNumber(left.expr), plainNumber(right.expr)]
  /** Times 1000 it is counted in something else. Each row can still have another unit. */
  const by = (of: UnitOf | null, factor: number): UnitMixed => ({ unit: of === null || Math.abs(factor) === 1 || !(isSaid(of) || of.isMade) ? of : { ...of, unit: null, isMade: true } })
  const made = (): UnitMixed => { const of = isSaid(a) || a?.isMade ? a : isSaid(b) || b?.isMade ? b : null; return { unit: of && { unit: null, holder: null, called: of.called, isMade: true } } }
  if (op === '*') return x !== null ? by(b, x) : y !== null ? by(a, y) : left.isMoney || right.isMoney ? { unit: null } : made()
  if (op === '/') {
    if (y !== null) return by(a, y)
    // so much of it in each order
    if (isCount(right.expr)) return { unit: a }
    return left.isMoney || (a !== null && b !== null && isSaid(a) && isSame(a, b)) ? { unit: null } : made()
  }
  for (const [money, other] of [[left, b], [right, a]] as const) if (money.isMoney && isSaid(other)) return { unit: null, wrong: `"${other.called}" is counted ${inWhat(other)}, and what stands beside it is an amount of money.` }
  if (op === 'compare') {
    for (const [of, than] of [[a, y], [b, x]] as const) if (than !== null && than !== 0 && isOpenUnit(of)) return { unit: null, wrong: openUnit(of) }
  }
  const result = (unit: UnitOf | null, unsaid?: UnitMixed['unsaid']): UnitMixed => ({ unit: op === 'compare' ? null : unit, ...(unsaid && { unsaid }) })
  if (a === null || b === null) return result(a ?? b)
  if (isSaid(a) && isSaid(b)) return isSame(a, b) ? result(a.isMade ? a : b.isMade ? b : a) : { unit: null, wrong: different(a, b) }
  if (!isSaid(a) && !isSaid(b)) return result(a.isMade ? a : b)
  const [known, other] = isSaid(a) ? [a, b] : [b, a]
  // (where each row has a unit of its own, they still have to be told apart)
  const unit = isOpenUnit(known) ? known : { ...known, unit: null, ...(other.isMade && { isMade: true as const }) }
  return result(unit, other.isMade || known.isMade ? undefined : { known, other })
}

/** The sentence about quantities of which each row has its own unit. What to write against it depends on the language in which somebody asks. */
export const openUnit = (unit: UnitOf & { holder: string | null }): string => `"${unit.called}" is counted ${inWhat(unit)}, and nobody adds up or compares kilograms and pieces.`
/** The sentence about a number of which nobody has said it, where it is put together with one of which it is known. */
export const unsaidUnit = ({ known, other }: NonNullable<UnitMixed['unsaid']>): string => `"${known.called}" is counted ${inWhat(known)}, and nobody has said in what "${other.called}" is counted. So what is worked out of both can be wrong.`

export interface UnitProblem { message: string; from: number; to: number; isWarning?: true }
/** What a column or another number is, where it stands in a formula. */
export interface UnitLeaf { unit: UnitOf | null; isMoney: boolean }
const OVER_ROWS: ReadonlySet<string> = new Set(['sum', 'average', 'min', 'max', 'percentile'])

/**
 * In what a formula is counted, by its tree: `sum(quantity, uom == "kg")` in kg. `leaf`: what a column is inside of a function, and what another number is outside of them. `fixed`: what holds in
 * every row. `howTo`: what to write where each row has its own unit. Conditions are looked at too, because quantities are compared in them.
 */
export function unitOfTree(expr: Expr, leaf: (path: readonly string[]) => UnitLeaf | null, fixed: ReadonlyMap<string, string>, howTo: (holder: string) => string): { unit: UnitOf | null; problems: UnitProblem[] } {
  const problems: UnitProblem[] = []
  const say = (message: string, { from, to }: Expr, isWarning = false): void => { problems.push({ message, from, to, ...(isWarning && { isWarning: true as const }) }) }
  const none: UnitLeaf = { unit: null, isMoney: false }
  const mixed = (op: MathOp | 'compare', left: Expr, right: Expr, at: Expr, known: ReadonlyMap<string, string>): UnitLeaf => {
    const sides = [left, right].map((side): UnitSide => ({ ...walk(side, known), expr: side })) as [UnitSide, UnitSide]
    const { unit, wrong, unsaid } = mixedUnit(op, ...sides)
    const open = sides.find((side) => isOpenUnit(side.unit))?.unit
    if (wrong !== undefined) say(open ? `${wrong} ${howTo(open.holder!)}` : wrong, at)
    else if (unsaid) say(unsaidUnit(unsaid), at, true)
    return { unit, isMoney: op === '/' ? sides[0].isMoney && !sides[1].isMoney : op !== 'compare' && sides.some(({ isMoney }) => isMoney) }
  }
  const walk = (one: Expr, known: ReadonlyMap<string, string>): UnitLeaf => {
    switch (one.kind) {
      case 'reference': { const at = one.reference.root === 'row' ? leaf(one.reference.path) : null; return at ? { ...at, unit: unitWith(at.unit, known) } : none }
      case 'minus': return walk(one.of, known)
      case 'not': walk(one.of, known); return none
      case 'math': return mixed(one.op, one.left, one.right, one, known)
      case 'compare': mixed('compare', one.left, one.right, one, known); return none
      case 'logic': {
        const inner = one.op === 'and' ? new Map([...known, ...fixedIn([one])]) : known
        walk(one.left, inner); walk(one.right, inner)
        return none
      }
      case 'call': {
        const [value, condition] = one.name === 'count' ? [undefined, one.args[0]] : one.args
        if (condition && (OVER_ROWS.has(one.name) || one.name === 'count' || one.name === 'count_different')) walk(condition, known)
        if (value === undefined) return none
        const of = walk(value, condition ? new Map([...known, ...fixedIn([condition])]) : known)
        if (!OVER_ROWS.has(one.name)) return none
        if (!isOpenUnit(of.unit)) return of
        say(`${openUnit(of.unit)} ${howTo(of.unit.holder)}`, one)
        return none
      }
      default: return none
    }
  }
  return { unit: walk(expr, fixed).unit, problems }
}

/** Whether what somebody calls it cannot be what comes out: "t" for kilograms. A word of their own, such as "sacks", is theirs. */
function isOther(said: string, made: string): boolean {
  const word = said.trim().replace(/\.$/, '').toLowerCase()
  return !isSameUnit(said, made) && (SAME.has(word) || said === '%' || /^[A-Z]{3}$/.test(said))
}
interface NumberInUnits { formula: Expr; where: Expr | null; fixed: ReadonlyMap<string, string>; /** As its file says it. */ unit: string | undefined; called: string }
/** In what a number of the company is counted, and what is wrong with it. `exampleOf`: a unit that this column holds, for a sentence. Null: it cannot be chosen here. */
export function unitOfNumber({ formula, where, fixed, unit: said, called }: NumberInUnits, leaf: (path: readonly string[]) => UnitLeaf | null, exampleOf: (holder: string) => string | null): { unit: UnitOf | null; problems: Array<UnitProblem & { path: string[] }> } {
  const howTo = (holder: string): string => {
    const example = exampleOf(holder)
    return example === null ? `"${holder}" stands in another table. Make a number over a thing of it, with "thing" in place of "object", and let only one unit count there.` : `Let only one count: ${holder} == "${example}" in "where".`
  }
  const ofFormula = unitOfTree(formula, leaf, fixed, howTo)
  const problems = [...ofFormula.problems.map((one) => ({ ...one, path: ['formula'] })), ...(where === null ? [] : unitOfTree(where, leaf, fixed, howTo).problems.map((one) => ({ ...one, path: ['where'] })))]
  const { unit: made } = ofFormula
  if (made?.unit != null) {
    if (said !== undefined && isOther(said, made.unit)) problems.push({ path: ['unit'], message: `This number is counted in ${made.unit}, and "unit" says "${said}". Nothing is converted. Write ${made.unit}, or change it in the formula, such as / 1000.`, from: 0, to: 0 })
    return { unit: { ...made, called }, problems }
  }
  // grams divided by 1000: whoever wrote the number says what they are now
  return { unit: made?.isMade && said !== undefined && said !== '%' && !/^[A-Z]{3}$/.test(said) ? { unit: said, holder: null, called } : made && { ...made, called }, problems }
}
