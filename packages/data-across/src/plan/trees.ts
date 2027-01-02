/** What the planner does with the trees of a question. */
import { type CheckedKey, type CheckedQuestion, ON_LAST_DAY, ON_LAST_PERIOD } from '@nexgile/agent-spec/asked'
import type { Expr } from '@nexgile/agent-spec/expr'
import { columnOf, columnsIn } from '@nexgile/agent-spec/meanings'

export const tableOf = (path: string): string => path.slice(0, path.indexOf('.'))
export const fieldOf = (path: string): string => path.slice(path.indexOf('.') + 1)
export const ref = (path: string): Expr => ({ kind: 'reference', reference: { root: 'row', path: [path] }, from: 0, to: 0 })
export const call = (name: string, args: Expr[]): Expr => ({ kind: 'call', name, args, from: 0, to: 0 })
export const math = (op: '+' | '-' | '*' | '/', left: Expr, right: Expr): Expr => ({ kind: 'math', op, left, right, from: 0, to: 0 })

/** The parts of a condition that all have to hold. */
export const everyOf = (expr: Expr | null): Expr[] => (expr === null ? [] : expr.kind === 'logic' && expr.op === 'and' ? [...everyOf(expr.left), ...everyOf(expr.right)] : [expr])
export const together = (parts: readonly Expr[]): Expr | null => (parts.length === 0 ? null : parts.reduce((left, right) => ({ kind: 'logic', op: 'and', left, right, from: 0, to: 0 })))

/** The functions that go over many rows, as the formulas of a question have them. */
export const OVER_ROWS: ReadonlySet<string> = new Set(['sum', 'average', 'min', 'max', 'count', 'count_different'])
export type OverRows = Extract<Expr, { kind: 'call' }>
/** Each of them in a formula or in a comparison of formulas becomes what `to` makes of it. */
export function withFunctions(expr: Expr, to: (one: OverRows) => Expr): Expr {
  switch (expr.kind) {
    case 'call': return OVER_ROWS.has(expr.name) ? to(expr) : expr
    case 'not':
    case 'minus': return { ...expr, of: withFunctions(expr.of, to) }
    case 'math':
    case 'logic':
    case 'compare': return { ...expr, left: withFunctions(expr.left, to), right: withFunctions(expr.right, to) }
    default: return expr
  }
}
/** What a function takes of each row, and which rows count for it. */
export const takes = ({ name, args }: OverRows): { value: Expr | null; when: Expr | null } => (name === 'count' ? { value: null, when: args[0] ?? null } : { value: args[0]!, when: args[1] ?? null })

/** All formulas of a question: its columns, its order, and the comparisons of HAVING. */
export const formulasOf = ({ columns, having, order }: Pick<CheckedQuestion, 'columns' | 'having' | 'order'>): Expr[] => [
  ...columns.flatMap(({ from }) => ('formula' in from ? [from.formula] : [])), ...order.flatMap(({ by }) => ('formula' in by ? [by.formula] : [])), ...(having === null ? [] : [having]),
]
export function functionsIn(expr: Expr): OverRows[] {
  const found: OverRows[] = []
  withFunctions(expr, (one) => { found.push(one); return one })
  return found
}

export function pathsOfKey(key: CheckedKey): string[] {
  switch (key.kind) {
    case 'choice': return [...new Set(key.cases.flatMap(({ when }) => columnsIn(when)))]
    case 'number': return columnsIn(key.expr)
    case 'level': return [...key.fields, ...key.keys]
    default: return [key.field]
  }
}

/** The same question with other names for its columns. `to` gives the new path of each one. */
export function renamedQuestion(question: CheckedQuestion, to: (path: string) => string): CheckedQuestion {
  const expr = (one: Expr): Expr => renamed(one, to)
  return {
    ...question,
    where: question.where && expr(question.where),
    ...(question.chosen && { chosen: question.chosen.map((one) => ({ ...one, where: one.where && expr(one.where) })) }),
    keys: question.keys.map((key): CheckedKey => (key.kind === 'choice' ? { ...key, cases: key.cases.map(({ when, then }) => ({ when: expr(when), then })) } : key.kind === 'number' ? { ...key, expr: expr(key.expr) } : key.kind === 'level' ? { ...key, fields: key.fields.map(to), keys: key.keys.map(to) } : { ...key, field: to(key.field) })),
    columns: question.columns.map((column) => ('formula' in column.from ? { ...column, from: { formula: expr(column.from.formula) } } : column)),
    having: question.having && expr(question.having),
    order: question.order.map((one) => ('formula' in one.by ? { ...one, by: { formula: expr(one.by.formula) } } : one)),
  }
}
/** `instead`: what stands in place of a function, or null where it stays. */
export function renamed(expr: Expr, to: (path: string) => string, instead: (call: Extract<Expr, { kind: 'call' }>) => Expr | null = () => null): Expr {
  switch (expr.kind) {
    case 'reference': { const path = columnOf(expr); return path === null ? expr : { ...expr, reference: { root: 'row', path: [to(path)] } } }
    case 'not':
    case 'minus': return { ...expr, of: renamed(expr.of, to, instead) }
    case 'compare':
    case 'math':
    case 'logic': return { ...expr, left: renamed(expr.left, to, instead), right: renamed(expr.right, to, instead) }
    case 'call': return instead(expr) ?? { ...expr, args: expr.args.map((arg) => renamed(arg, to, instead)) }
    default: return expr
  }
}

/** What is known of the columns when a table has no row in a line. */
export interface Gone {
  isGone(path: string): boolean
  /** A column of yes and no. */
  isFlag(path: string): boolean
}
/**
 * Whether a condition can be true for a line in which a table has no row, so that all of its columns are empty. What is empty fits no comparison, except for "!=" and "not"
 * (`packages/agent-ontology/src/questions/write.ts`). Where nobody can say it, it can.
 */
export function fitsWithout(expr: Expr, gone: Gone, wanted = true): boolean {
  const isEmpty = (one: Expr | undefined): boolean => one !== undefined && !isCondition(one) && columnsIn(one).some(gone.isGone)
  switch (expr.kind) {
    case 'not': return fitsWithout(expr.of, gone, !wanted)
    case 'logic': {
      const [left, right] = [fitsWithout(expr.left, gone, wanted), fitsWithout(expr.right, gone, wanted)]
      return (expr.op === 'and') === wanted ? left && right : left || right
    }
    case 'reference': return !isEmpty(expr) || !wanted
    case 'compare': {
      // between two times yes and no, "empty" and "no" are the same
      if ([expr.left, expr.right].some((side) => isCondition(side) || gone.isFlag(columnOf(side) ?? ''))) return true
      return !(isEmpty(expr.left) || isEmpty(expr.right)) || (expr.op === '!=') === wanted
    }
    case 'call': {
      if (!isCondition(expr)) return true
      if (expr.name === 'is_missing') return !isEmpty(expr.args[0]) || wanted
      // of a list, one that is empty says nothing about the others
      return !(expr.name === 'one_of' ? isEmpty(expr.args[0]) : expr.args.some(isEmpty)) || !wanted
    }
    default: return true
  }
}
const CONDITIONS: ReadonlySet<string> = new Set(['is_missing', 'one_of', 'starts_with', 'contains', 'same_word', 'begins_word', 'holds_word', ON_LAST_DAY, ON_LAST_PERIOD])
/** It is true or not, and never empty. */
const isCondition = (expr: Expr): boolean => expr.kind === 'not' || expr.kind === 'logic' || expr.kind === 'compare' || (expr.kind === 'call' && CONDITIONS.has(expr.name)) || (expr.kind === 'literal' && expr.type === 'boolean')
