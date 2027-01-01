/**
 * Formulas and conditions of the map as trees: made, joined, and written as text. A column is named by its table and its field, so that a formula over
 * two tables is noticed. `write` leaves the table out.
 */
import { isKeptWord, type CompareOp, type Expr } from '@nexgile/agent-spec/expr'

const NOWHERE = { from: 0, to: 0 }

export const column = (table: string, field: string): Expr => ({ kind: 'reference', reference: { root: 'row', path: [table, field] }, ...NOWHERE })
/** A number as it is written, such as `-0.5`. Null when the language has no such number: 1e9 is written out, `.5` gets its zero. */
export function number(text: string): Expr | null {
  const parts = /^([+-]?)(\d*)(?:\.(\d*))?(?:e([+-]?\d{1,3}))?$/i.exec(text.trim())
  if (!parts || (parts[2] === '' && !parts[3])) return null
  const [, sign, before = '', after = '', power] = parts
  const shift = Number(power ?? 0)
  if (Math.abs(shift) > 20) return null
  const digits = before + after
  const point = before.length + shift
  const whole = (point <= 0 ? '0' : digits.slice(0, point).padEnd(point, '0')).replace(/^0+(?=\d)/, '')
  const rest = (point < 0 ? '0'.repeat(-point) + digits : digits.slice(point)).replace(/0+$/, '')
  const value = `${sign === '-' && /[1-9]/.test(digits) ? '-' : ''}${whole || '0'}${rest ? `.${rest}` : ''}`
  return { kind: 'literal', type: rest ? 'decimal' : 'whole', value, ...NOWHERE }
}
export const ZERO = number('0')!
export const text = (value: string): Expr => ({ kind: 'literal', type: 'text', value, ...NOWHERE })
export const day = (value: string): Expr => ({ kind: 'literal', type: 'date', value, ...NOWHERE })
export const yes = (value: boolean): Expr => ({ kind: 'literal', type: 'boolean', value, ...NOWHERE })
export const call = (name: string, ...args: Expr[]): Expr => ({ kind: 'call', name, args, ...NOWHERE })
export const compare = (op: CompareOp, left: Expr, right: Expr): Expr => ({ kind: 'compare', op, left, right, ...NOWHERE })
export const missing = (of: Expr): Expr => call('is_missing', of)

/** All rows of a table, or those that fit. The table stands beside it, because `count()` names no column, and the rows of two tables are two numbers. */
export type CountOfRows = Extract<Expr, { kind: 'call' }> & { over?: string }
export const count = (when: Expr, over: string): Expr => (isYes(when, false) ? ZERO : ({ ...call('count', ...(isYes(when, true) ? [] : [when])), over } as CountOfRows))

export const isYes = (expr: Expr, value: boolean): boolean => expr.kind === 'literal' && expr.type === 'boolean' && expr.value === value
export const not = (of: Expr): Expr => (of.kind === 'not' ? of.of : isYes(of, true) ? yes(false) : isYes(of, false) ? yes(true) : of.kind === 'compare' && of.op === '==' ? { ...of, op: '!=' } : of.kind === 'compare' && of.op === '!=' ? { ...of, op: '==' } : { kind: 'not', of, ...NOWHERE })

function logic(op: 'and' | 'or', given: readonly Expr[]): Expr {
  const [ends, goes] = op === 'and' ? [false, true] : [true, false]
  const other = op === 'and' ? 'or' : 'and'
  const parts = given.flatMap((one) => partsOf(one, op))
  const kept: Expr[] = []
  for (const part of parts) {
    // "a or (b and not a)" is "a or b"
    const inside = part.kind === 'logic' ? partsOf(part, other) : []
    const shorter = inside.length > 1 ? inside.filter((one) => !parts.some((beside) => beside !== part && same(beside, not(one)))) : inside
    const said = shorter.length < inside.length ? logic(other, shorter) : part
    // "a or not a" holds for every row
    if (isYes(said, ends) || kept.some((before) => same(before, not(said)))) return yes(ends)
    if (!isYes(said, goes) && !kept.some((before) => same(before, said))) kept.push(said)
  }
  return kept.length === 0 ? yes(goes) : kept.reduce((left, right) => ({ kind: 'logic', op, left, right, ...NOWHERE }))
}
export const all = (...parts: Expr[]): Expr => logic('and', parts)
export const any = (...parts: Expr[]): Expr => logic('or', parts)
/** `then` where the condition holds, and `otherwise` in all other rows. */
export const either = (on: Expr, then: Expr, otherwise: Expr): Expr =>
  isYes(on, true) || same(then, otherwise) ? then : isYes(on, false) ? otherwise
  : isYes(then, true) ? any(on, otherwise) : isYes(otherwise, true) ? any(not(on), then)
  : any(all(on, then), all(not(on), otherwise))
/** What is joined by "and" on the outside, or by "or". */
export const partsOf = (expr: Expr, op: 'and' | 'or' = 'and'): Expr[] => (expr.kind === 'logic' && expr.op === op ? [...partsOf(expr.left, op), ...partsOf(expr.right, op)] : [expr])

export const isNumber = (expr: Expr, value?: string): boolean => expr.kind === 'literal' && (expr.type === 'whole' || expr.type === 'decimal') && (value === undefined || expr.value === value)
export function math(op: '+' | '-' | '*' | '/', left: Expr, right: Expr): Expr {
  if (op === '*' && isNumber(left, '1')) return right
  if ((op === '*' || op === '/') && isNumber(right, '1')) return left
  if ((op === '+' || op === '-') && isNumber(right, '0')) return left
  if (op === '+' && isNumber(left, '0')) return right
  if (op === '-' && isNumber(left, '0')) return minus(right)
  if (op === '+' && right.kind === 'minus') return math('-', left, right.of)
  return { kind: 'math', op, left, right, ...NOWHERE }
}
export const minus = (of: Expr): Expr => (of.kind === 'minus' ? of.of : isNumber(of) ? number(`-${String((of as { value: string }).value)}`.replace('--', ''))! : { kind: 'minus', of, ...NOWHERE })

export function* everyPart(expr: Expr): Generator<Expr> {
  yield expr
  switch (expr.kind) {
    case 'not':
    case 'minus': return yield* everyPart(expr.of)
    case 'compare':
    case 'math':
    case 'logic':
      yield* everyPart(expr.left)
      return yield* everyPart(expr.right)
    case 'call': for (const arg of expr.args) yield* everyPart(arg)
  }
}

export interface ColumnName {
  table: string
  field: string
}
export const columnName = (expr: Expr | undefined): ColumnName | null => (expr?.kind === 'reference' && expr.reference.root === 'row' ? { table: expr.reference.path[0]!, field: expr.reference.path[1]! } : null)
/** Each column once. */
export function columnsOf(...exprs: (Expr | null)[]): ColumnName[] {
  const found = new Map<string, ColumnName>()
  for (const expr of exprs) if (expr) for (const part of everyPart(expr)) { const name = columnName(part); if (name) found.set(JSON.stringify([name.table, name.field]), name) }
  return [...found.values()]
}

/** The tables of all columns, and of all rows that are counted. */
export function tablesOf(...exprs: (Expr | null)[]): string[] {
  const counted = exprs.flatMap((expr) => (expr ? [...everyPart(expr)].flatMap((part) => ('over' in part && typeof part.over === 'string' ? [part.over] : [])) : []))
  return [...new Set([...columnsOf(...exprs).map(({ table }) => table), ...counted])]
}

/** The same tree with something else in the place of some parts, from the inside to the outside. */
export function changed(expr: Expr, change: (part: Expr) => Expr): Expr {
  switch (expr.kind) {
    case 'not': return change(not(changed(expr.of, change)))
    case 'minus': return change(minus(changed(expr.of, change)))
    case 'compare': return change({ ...expr, left: changed(expr.left, change), right: changed(expr.right, change) })
    case 'math': return change(math(expr.op, changed(expr.left, change), changed(expr.right, change)))
    case 'logic': return change(logic(expr.op, [changed(expr.left, change), changed(expr.right, change)]))
    case 'call': return change({ ...expr, args: expr.args.map((arg) => changed(arg, change)) })
    default: return change(expr)
  }
}

/** Two trees that say the same with the same words. */
export const same = (left: Expr, right: Expr): boolean => bare(left) === bare(right)
const bare = (expr: Expr): string => JSON.stringify(expr, (key, value: unknown) => (key === 'from' || key === 'to' ? undefined : value))

const quoted = (value: string): string => `"${value.replace(/[\\"]/g, '\\$&').replaceAll('\n', '\\n').replaceAll('\t', '\\t').replaceAll('\r', '\\r')}"`

/** How tightly a part holds together. What holds less tightly than its place needs stands in brackets. */
const TIGHT = { or: 1, and: 2, not: 3, compare: 4, '+': 5, '-': 5, '*': 6, '/': 6, minus: 7, one: 8 } as const

/** The text of a tree, as a person would write it. `nameOf`: what the object calls a column. */
export function write(expr: Expr, nameOf: (name: ColumnName) => string = ({ field }) => field): string {
  const inside = (part: Expr, tight: number): string => {
    const [said, own] = written(part)
    return own < tight ? `(${said})` : said
  }
  const written = (part: Expr): [string, number] => {
    switch (part.kind) {
      case 'literal': return [part.type === 'text' ? quoted(part.value) : String(part.value), part.type !== 'text' && String(part.value).startsWith('-') ? TIGHT.minus : TIGHT.one]
      case 'reference': { const name = nameOf(columnName(part)!); return [isKeptWord(name) ? `\${row.${name}}` : name, TIGHT.one] }
      case 'not': return [`not ${inside(part.of, TIGHT.one)}`, TIGHT.not]
      case 'minus': return [`-${inside(part.of, TIGHT.one)}`, TIGHT.minus]
      case 'compare': return [`${inside(part.left, TIGHT['+'])} ${part.op} ${inside(part.right, TIGHT['+'])}`, TIGHT.compare]
      // "a or b and c" is right, and nobody reads it right
      case 'logic': return [`${inside(part.left, part.left.kind === 'logic' && part.left.op === part.op ? TIGHT[part.op] : TIGHT.not)} ${part.op} ${inside(part.right, TIGHT.not)}`, TIGHT[part.op]]
      case 'math': return [`${inside(part.left, TIGHT[part.op])} ${part.op} ${inside(part.right, TIGHT[part.op] + 1)}`, TIGHT[part.op]]
      case 'call': return [`${part.name}(${part.args.map((arg) => inside(arg, 0)).join(', ')})`, TIGHT.one]
    }
  }
  return inside(expr, 0)
}
