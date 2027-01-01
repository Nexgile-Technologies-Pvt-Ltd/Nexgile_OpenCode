/**
 * Whether two numbers are one (DRF-2, docs/cloud/company-map-drafts.md): the same formula over the same rows of the same tables, however somebody wrote them and whatever they are called. It is
 * what keeps a number from being proposed twice, also in the next run and under another name.
 */
import type { Expr } from '@nexgile/agent-spec/expr'
import { checkAcross, type AcrossNumber, type MapForNumbers, type NumberPart, type Reach } from '@nexgile/agent-spec/meanings'
import type { PackageNumber } from '@nexgile/agent-spec/schema'
import type { SaidNumber } from '../../from-queries/index.ts'

/** How a number is counted, as its columns in the tables say it. */
export interface Measure {
  /** Everything but the rows and the day. */
  formula: string
  /** Which rows count. */
  rows: string
  /** The column whose day counts. Null: nobody has said one. */
  day: string | null
}

const TURNED = { '<': '>', '<=': '>=', '>': '<', '>=': '<=', '==': '==', '!=': '!=' } as const
const PROBE = 'number-to-compare'

/** `one_of(state, "X")` is `state == "X"`: a program writes the first and a person the second. */
const isOneOfOne = (expr: Expr): expr is Extract<Expr, { kind: 'call' }> => expr.kind === 'call' && expr.name === 'one_of' && expr.args.length === 2
/** One text for everything that says the same: `a and b` is `b and a`, and `not (a == b)` is `a != b`. */
function plain(expr: Expr): string {
  switch (expr.kind) {
    case 'logic': {
      const all = [...new Set(partsOf(expr, expr.op).map(plain))]
      // a query has to say that an empty state is none of the others, and a person does not say it
      const said = expr.op === 'and' ? all.filter((one) => { const [, of] = /^not\(is_missing\((.*)\)\)$/.exec(one) ?? []; return of === undefined || !all.some((other) => other !== one && other.startsWith('(') && other.includes(of)) }) : all
      return said.length === 1 ? said[0]! : `${expr.op}(${said.sort().join(',')})`
    }
    case 'not': {
      const { of } = expr
      if (of.kind === 'not') return plain(of.of)
      if (isOneOfOne(of)) return plain({ kind: 'not', of: { kind: 'compare', op: '==', left: of.args[0]!, right: of.args[1]! } } as Expr)
      return of.kind === 'compare' && (of.op === '==' || of.op === '!=') ? plain({ ...of, op: of.op === '==' ? '!=' : '==' }) : `not(${plain(of)})`
    }
    case 'compare': {
      const [left, right] = [plain(expr.left), plain(expr.right)]
      for (const [one, other] of [[left, expr.right], [right, expr.left]] as const) if (other.kind === 'literal' && other.type === 'boolean') return (other.value === true) === (expr.op === '==') ? one : `not(${one})`
      return left <= right ? `(${left}${expr.op}${right})` : `(${right}${TURNED[expr.op]}${left})`
    }
    case 'math': return expr.op === '*' || expr.op === '+' ? `${expr.op}(${partsOf(expr, expr.op).map(plain).sort().join(',')})` : `(${plain(expr.left)}${expr.op}${plain(expr.right)})`
    case 'minus': return `-(${plain(expr.of)})`
    case 'call': if (isOneOfOne(expr)) return plain({ kind: 'compare', op: '==', left: expr.args[0]!, right: expr.args[1]! } as Expr); return `${expr.name}(${expr.args.map(plain).join(',')})`
    case 'literal': return expr.type === 'whole' || expr.type === 'decimal' ? String(expr.value).replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '') : JSON.stringify(expr.value)
    case 'reference': return JSON.stringify(expr.reference.root === 'row' ? expr.reference.path : expr.reference)
    default: return JSON.stringify(expr)
  }
}
const partsOf = (expr: Expr, op: string): Expr[] => ((expr.kind === 'logic' || expr.kind === 'math') && expr.op === op ? [...partsOf(expr.left, op), ...partsOf(expr.right, op)] : [expr])

/** Without a value in one of these columns it gives none, and then no sum and no average has the row. Null: it can give one all the same. */
function needs(expr: Expr): string[] | null {
  if (expr.kind === 'reference') return [plain(expr)]
  if (expr.kind === 'literal') return []
  if (expr.kind === 'minus') return needs(expr.of)
  const parts = expr.kind === 'math' ? [expr.left, expr.right] : expr.kind === 'call' && (expr.name === 'days_between' || expr.name === 'minutes_between') ? expr.args : null
  const all = parts?.map(needs)
  return all?.every((one) => one !== null) ? all.flat() : null
}
const LEAVES_EMPTY: ReadonlySet<string> = new Set(['sum', 'average', 'min', 'max'])
/** Which rows count, without the words "where it is there" about a column that each of its sums needs anyway: "the days until it was paid, of what was paid". */
function rowsOf({ where, calls }: Pick<NumberPart, 'where' | 'calls'>): string | null {
  if (!where) return null
  const needed = calls.map((call) => (call.kind === 'call' && LEAVES_EMPTY.has(call.name) && call.args.length === 1 ? needs(call.args[0]!) ?? [] : []))
  const isNeeded = (one: Expr): boolean => {
    const of = one.kind === 'not' && one.of.kind === 'call' && one.of.name === 'is_missing' ? one.of.args[0] : undefined
    return of !== undefined && needed.every((columns) => columns.includes(plain(of)))
  }
  const says = partsOf(where, 'and').filter((one) => !isNeeded(one))
  return says.length === 0 ? null : plain(says.reduce((left, right) => ({ kind: 'logic', op: 'and', left, right }) as Expr))
}

/** `objects`: the map, for the keys. To count the different values of a key is to count the rows. */
export function measureOf({ parts, values }: AcrossNumber, objects: MapForNumbers['objects'] = {}): Measure {
  const call = (object: string, one: Expr): string => {
    const key = objects[object]?.key ?? []
    const isKey = one.kind === 'call' && one.name === 'count_different' && key.length === 1 && one.args[0] !== undefined && plain(one.args[0]) === JSON.stringify([object, key[0]])
    return isKey ? plain({ ...one, name: 'count', args: one.args.slice(1) } as Expr) : plain(one)
  }
  const inPart = ({ name, object, calls, with: rates }: NumberPart): unknown => [name, object, calls.map((one) => call(object, one)), rates?.object ?? null]
  const days = [...new Set(parts.map(({ day }) => day && `${day.object}.${day.field}`))]
  return { formula: JSON.stringify([parts.map(inPart), values.map(({ formula }) => plain(formula))]), rows: JSON.stringify(parts.map(rowsOf)), day: days.length === 1 ? days[0]! : days.join(' ') || null }
}
/** The same of a number that is not in the map. Null: it cannot be worked out with it. */
export function measureIn(said: SaidNumber, map: MapForNumbers, reach?: Reach): Measure | null {
  const { number } = checkAcross(PROBE, { ...map, numbers: { ...map.numbers, [PROBE]: { id: PROBE, title: 'A number', state: 'draft', ...said } as unknown as PackageNumber } }, reach)
  return number && measureOf(number, map.objects)
}
/** Both give the same value each time. A total over all days and the same by months are one number. */
export const isSame = (one: Measure, other: Measure): boolean => one.formula === other.formula && one.rows === other.rows && (one.day === other.day || one.day === null || other.day === null)
/** Of the measures of the map, by the id of each number. */
export function measuresOf(map: MapForNumbers, reach: Reach): Map<string, Measure> {
  return new Map(Object.keys(map.numbers).flatMap((id) => { const { number } = checkAcross(id, map, reach); return number ? [[id, measureOf(number, map.objects)] as const] : [] }))
}
/** The table or the thing whose rows are counted. */
export const homeOf = ({ object, thing }: Pick<SaidNumber, 'object' | 'thing'>): string => (thing !== undefined ? `thing/${thing}` : `object/${object ?? ''}`)
