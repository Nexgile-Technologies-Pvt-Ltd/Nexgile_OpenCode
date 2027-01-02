/**
 * Formulas and conditions of the map as trees: made, joined, and written as text. A column is named by its table and its field, so that a formula over
 * two tables is noticed. `write` leaves the table out.
 */
import { isKeptWord, parseExact, parseExpression, type CompareOp, type Expr, type Share } from '@nexgile/agent-spec/expr'
import { Untold } from './why.ts'

const NOWHERE = { from: 0, to: 0 }

/**
 * A formula of the map has at most 2,000 characters. What grows far beyond that is no formula any more: a file of a few lines can make one that doubles
 * with each line, and the work on it would not end.
 */
const MOST_PARTS = 20_000
const DEEPEST = 1_000
const MOST_BESIDE = 500
const sizes = new WeakMap<Expr, { parts: number; depth: number }>()
const ONE = { parts: 1, depth: 1 }
const insideOf = (expr: Expr): readonly Expr[] => {
  switch (expr.kind) {
    case 'not':
    case 'minus': return [expr.of]
    case 'compare':
    case 'math':
    case 'logic': return [expr.left, expr.right]
    case 'call': return expr.args
    default: return []
  }
}
/** Every tree that is made goes through here, from the inside to the outside. */
function measured<Kind extends Expr>(expr: Kind): Kind {
  let [parts, depth] = [1, 1]
  for (const one of insideOf(expr)) { const size = sizes.get(one) ?? ONE; parts += size.parts; depth = Math.max(depth, size.depth + 1) }
  if (parts > MOST_PARTS || depth > DEEPEST) throw new Untold('too_large')
  if (parts > 1) sizes.set(expr, { parts, depth })
  return expr
}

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
export const call = (name: string, ...args: Expr[]): Expr => measured({ kind: 'call', name, args, ...NOWHERE })
/** The same function over another value and other conditions. */
export const withValue = (expr: Extract<Expr, { kind: 'call' }>, value: Expr, rest: readonly Expr[]): Expr => measured({ ...expr, args: [value, ...rest] })
/** The value below which this share of all lies, `0.5` for the one in the middle. It is written as `median` or `percentile`. */
export const placeAmong = (share: Share, value: Expr, when: Expr): Expr => measured({ kind: 'call', name: 'percentile', args: [value, ...(isYes(when, true) ? [] : [when])], share, ...NOWHERE })
/** What another language says of a share: `0.9`, and for the largest first what is left of it. Null: a formula has no such place. */
export function shareOf(text: string, isLargestFirst = false): Share | null {
  const value = number(text)
  const at = value?.kind === 'literal' && value.type === 'decimal' ? parseExact(value.value) : null
  if (at === null || at.digits > 6 || at.num <= 0n || at.num >= at.den) return null
  const own = isLargestFirst ? 1 - Number(text) : Number(text)
  return { at: own.toFixed(at.digits), isOne: false }
}
export const compare = (op: CompareOp, left: Expr, right: Expr): Expr => measured({ kind: 'compare', op, left, right, ...NOWHERE })
export const missing = (of: Expr): Expr => call('is_missing', of)

/** All rows of a table, or those that fit. The table stands beside it, because `count()` names no column, and the rows of two tables are two numbers. */
export type CountOfRows = Extract<Expr, { kind: 'call' }> & { over?: string }
export const count = (when: Expr, over: string): Expr => (isYes(when, false) ? ZERO : measured({ ...call('count', ...(isYes(when, true) ? [] : [when])), over } as CountOfRows))

export const isYes = (expr: Expr, value: boolean): boolean => expr.kind === 'literal' && expr.type === 'boolean' && expr.value === value
export const not = (of: Expr): Expr => (of.kind === 'not' ? of.of : isYes(of, true) ? yes(false) : isYes(of, false) ? yes(true) : of.kind === 'compare' && of.op === '==' ? measured({ ...of, op: '!=' }) : of.kind === 'compare' && of.op === '!=' ? measured({ ...of, op: '==' }) : measured({ kind: 'not', of, ...NOWHERE }))

function logic(op: 'and' | 'or', given: readonly Expr[]): Expr {
  const [ends, goes] = op === 'and' ? [false, true] : [true, false]
  const other = op === 'and' ? 'or' : 'and'
  const parts = given.flatMap((one) => partsOf(one, op))
  const beside = new Set(parts.map(bare))
  const kept = new Map<string, Expr>()
  for (const part of parts) {
    // "a or (b and not a)" is "a or b"
    const inside = part.kind === 'logic' ? partsOf(part, other) : []
    const shorter = inside.length > 1 ? inside.filter((one) => !beside.has(bare(not(one)))) : inside
    const said = shorter.length < inside.length ? logic(other, shorter) : part
    // "a or not a" holds for every row
    if (isYes(said, ends) || kept.has(bare(not(said)))) return yes(ends)
    if (!isYes(said, goes)) kept.set(bare(said), kept.get(bare(said)) ?? said)
    if (kept.size > MOST_BESIDE) throw new Untold('too_large')
  }
  const isShort = op === 'and' && kept.size > 1 && kept.values().reduce((sum, part) => sum + (sizes.get(part)?.parts ?? 1), 0) <= MOST_COMPARED
  const said = isShort ? shortened([...kept.values()]) : [...kept.values()]
  if (said === null) return yes(false)
  return said.length === 0 ? yes(goes) : said.reduce((left, right) => measured({ kind: 'logic', op, left, right, ...NOWHERE }))
}

/** The columns that have a value wherever this holds. */
function filledBy(expr: Expr): ColumnName[] {
  if (expr.kind === 'reference') return columnsOf(expr)
  if (expr.kind === 'compare') return expr.op === '!=' ? [] : columnsOf(expr)
  if (expr.kind === 'call') return /^(?:one_of|starts_with|contains)$/.test(expr.name) ? columnsOf(expr.args[0]!) : []
  return expr.kind === 'not' && expr.of.kind === 'call' && expr.of.name === 'is_missing' ? columnsOf(expr.of) : []
}
/** What is longer than this cannot become a formula anyway. */
const MOST_COMPARED = 300
/** Each part as short as the others allow: "a < 5 or a is missing" beside "a > 1" is "a < 5". Null: they never hold together. */
function shortened(parts: Expr[]): Expr[] | null {
  const isOne = (left: ColumnName, right: ColumnName) => left.table === right.table && left.field === right.field
  const tells = parts.map((part) => ({ filled: filledBy(part), fixed: part.kind === 'compare' && part.op === '==' && part.left.kind === 'reference' && part.right.kind === 'literal' ? { name: columnName(part.left)!, value: part.right } : null }))
  const kept: (Expr | null)[] = [...parts]
  for (const [at, part] of parts.entries()) {
    const others = tells.filter((_, other) => other !== at && kept[other] !== null)
    const filled = others.flatMap((one) => one.filled)
    if (filled.length === 0) continue
    const said = changed(part, (inside) => {
      if (inside.kind === 'call' && inside.name === 'is_missing') { const names = columnsOf(inside); return names.length > 0 && names.every((name) => filled.some((one) => isOne(one, name))) ? yes(false) : inside }
      const own = inside.kind === 'compare' && (inside.op === '==' || inside.op === '!=') && inside.right.kind === 'literal' ? columnName(inside.left) : null
      const value = own && others.find(({ fixed }) => fixed && isOne(fixed.name, own))?.fixed?.value
      return value && inside.kind === 'compare' && inside.right.kind === 'literal' && value.type === inside.right.type ? yes((value.value === inside.right.value) === (inside.op === '==')) : inside
    })
    if (isYes(said, false)) return null
    // what follows from the others is left out, and tells nothing about them any more
    kept[at] = isYes(said, true) ? null : said
  }
  const left = kept.filter((part) => part !== null).flatMap((part) => partsOf(part))
  return left.filter((part, at) => left.findIndex((other) => same(other, part)) === at)
}
export const all = (...parts: Expr[]): Expr => logic('and', parts)
export const any = (...parts: Expr[]): Expr => logic('or', parts)
/** `then` where the condition holds, and `otherwise` in all other rows. */
export const either = (on: Expr, then: Expr, otherwise: Expr): Expr =>
  isYes(on, true) || same(then, otherwise) ? then : isYes(on, false) ? otherwise
  : isYes(then, true) ? any(on, otherwise) : isYes(otherwise, true) ? any(not(on), then)
  : any(all(on, then), all(not(on), otherwise))
/** What is joined by "and" on the outside, or by "or". */
export function partsOf(expr: Expr, op: 'and' | 'or' = 'and'): Expr[] {
  const parts: Expr[] = []
  const waiting = [expr]
  while (waiting.length > 0) {
    const one = waiting.pop()!
    if (one.kind === 'logic' && one.op === op) waiting.push(one.right, one.left)
    else parts.push(one)
  }
  return parts
}

export const isNumber = (expr: Expr, value?: string): boolean => expr.kind === 'literal' && (expr.type === 'whole' || expr.type === 'decimal') && (value === undefined || expr.value === value)
export function math(op: '+' | '-' | '*' | '/', left: Expr, right: Expr): Expr {
  if (op === '*' && isNumber(left, '1')) return right
  if ((op === '*' || op === '/') && isNumber(right, '1')) return left
  if ((op === '+' || op === '-') && isNumber(right, '0')) return left
  if (op === '+' && isNumber(left, '0')) return right
  if (op === '-' && isNumber(left, '0')) return minus(right)
  if (op === '+' && right.kind === 'minus') return math('-', left, right.of)
  return measured({ kind: 'math', op, left, right, ...NOWHERE })
}
export const minus = (of: Expr): Expr => (of.kind === 'minus' ? of.of : isNumber(of) ? number(`-${String((of as { value: string }).value)}`.replace('--', ''))! : measured({ kind: 'minus', of, ...NOWHERE }))

export function* everyPart(expr: Expr): Generator<Expr> {
  const waiting = [expr]
  while (waiting.length > 0) {
    const one = waiting.pop()!
    yield one
    waiting.push(...insideOf(one).toReversed())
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
    case 'compare': return change(measured({ ...expr, left: changed(expr.left, change), right: changed(expr.right, change) }))
    case 'math': return change(math(expr.op, changed(expr.left, change), changed(expr.right, change)))
    case 'logic': return change(logic(expr.op, [changed(expr.left, change), changed(expr.right, change)]))
    case 'call': return change(measured({ ...expr, args: expr.args.map((arg) => changed(arg, change)) }))
    default: return change(expr)
  }
}

/** Two trees that say the same with the same words. */
export const same = (left: Expr, right: Expr): boolean => left === right || bare(left) === bare(right)
const bares = new WeakMap<Expr, string>()
/** The words of a tree, without the place where it stood. Two trees are the same when these are. */
export function bare(expr: Expr): string {
  const known = bares.get(expr)
  if (known !== undefined) return known
  const own = expr.kind === 'literal' ? [expr.type, expr.value] : expr.kind === 'reference' ? [expr.reference] : expr.kind === 'call' ? [expr.name, ('over' in expr && expr.over) || null, ...(expr.share ? [Number(expr.share.at)] : [])] : 'op' in expr ? [expr.op] : []
  const said = `${expr.kind}${JSON.stringify(own)}(${insideOf(expr).map(bare).join(',')})`
  bares.set(expr, said)
  return said
}

/** Whether two formulas over the rows of one table say the same, however they are written. */
export function sameFormula(one: string | undefined, other: string | undefined): boolean {
  if (one === other) return true
  const [left, right] = [one, other].map((text) => (text === undefined ? null : parseExpression(text, { inRows: true })))
  return Boolean(left?.ok && right?.ok && same(left.expr, right.expr))
}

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
      case 'call': {
        const [value, ...others] = part.args.map((arg) => inside(arg, 0))
        const said = part.share === undefined ? [part.name] : Number(part.share.at) === 0.5 ? ['median'] : ['percentile', part.share.at]
        return [`${said[0]}(${[...(value === undefined ? [] : [value]), ...said.slice(1), ...others].join(', ')})`, TIGHT.one]
      }
    }
  }
  return inside(expr, 0)
}
