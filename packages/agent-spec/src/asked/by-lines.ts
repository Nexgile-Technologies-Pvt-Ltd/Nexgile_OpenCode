/**
 * A number of the company, written as a question over the lines of what it counts (#2481). "Turnover by class of machine" goes over the lines of the invoices, and a small model that has to find out by itself
 * "which rows Turnover leaves out" forgot one of three rules in every second try: the invoices of the company's own branches counted, 0.25 % too much, and nothing looked wrong.
 */
import type { Expr } from '../expr/tree.ts'
import { type AcrossNumber, differByTax, placeId, type Step } from '../meanings/index.ts'
import { namesMoney } from '../names/index.ts'
import type { ObjectField } from '../schema/objects.ts'
import type { AskableTable } from './askable.ts'
import { isKeptInCents } from './cents.ts'
import { placeOf } from './things.ts'

/** `sum`: the formula with the amount of a line in place of the one of the whole, and with a condition more for each of its sums. `where`, `day`: its rows, and the column of their days. `steps`: what its rules look at, each with the link that leads there. */
export interface ByLines { sum: (only: string | null) => string; where: string | null; day: string | null; steps: Step[] }

const SIGNS = { '==': '=', '!=': '<>', '<': '<', '<=': '<=', '>': '>', '>=': '>=' } as const
/** These have the same name in a question. */
const SAME: ReadonlySet<string> = new Set(['is_missing', 'today', 'days_between', 'minutes_between'])
class NotInQuery extends Error {}

/**
 * Null: somebody has to look at it. A number that is made of others, one that looks back, one that changes currencies and one that takes each thing once are more than a formula, and some
 * functions are written in another way in a question. `line`: with `amount`, its part of the whole, or `count`, by which the whole is known there.
 */
export function byLines(number: AcrossNumber, tables: readonly AskableTable[], { line, amount, count }: { line: AskableTable; amount: string | null; count: string | null }): ByLines | null {
  const [part] = number.parts
  if (part === undefined || number.values.length !== 1 || part.looksBack !== undefined || part.once !== undefined || part.with !== null) return null
  const steps: Step[] = []
  const tableOf = (id: string): AskableTable => { const table = tables.find((one) => one.id === id); if (table === undefined) throw new NotInQuery(); return table }
  const columnOf = (object: string, field: string): string => {
    // the customer of an invoice can be a thing, and the rule looks at one of its tables
    const way = (part.ways.get(object) ?? []).filter(({ link }) => link !== null)
    for (const step of way) if (!steps.some(({ to, link }) => to === step.to && link === step.link)) steps.push(step)
    const last = way.at(-1)
    const table = tableOf(last === undefined ? object : placeId(last.to))
    const name = Object.keys(table.fields).find((one) => { const at = placeOf(table, one); return at.object === object && at.field === field })
    if (name === undefined) throw new NotInQuery()
    return `${table.name}.${name}`
  }
  const isMoney = (name: string, field: ObjectField | undefined): field is ObjectField => field !== undefined && namesMoney(`${name} ${field.title ?? ''}`)
  /** The amount of the whole, when the one of a line is a part of it: both are money, in cents or not, and with the tax or without it. */
  const isAmount = (object: string, name: string): boolean => {
    const [whole, ofLine] = [object === part.object ? tableOf(object).fields[name] : undefined, line.fields[amount ?? '']]
    return isMoney(name, whole) && isMoney(amount!, ofLine) && isKeptInCents(name, whole) === isKeptInCents(amount!, ofLine) && !differByTax(whole, ofLine)
  }
  /** `amounts`: inside of a sum, where the amount of the whole becomes the one of its line. */
  const written = (expr: Expr, amounts: string[] | null, isInside = true, more: string | null = null): string => {
    const both = (left: Expr, op: string, right: Expr): string => {
      const text = [left, right].map((one) => written(one, amounts, expr.kind !== 'logic' || one.kind !== 'compare', more)).join(` ${op} `)
      return isInside ? `(${text})` : text
    }
    switch (expr.kind) {
      case 'literal': return expr.type === 'boolean' ? String(expr.value).toUpperCase() : expr.type === 'whole' || expr.type === 'decimal' ? expr.value : `'${expr.value.replaceAll("'", "''")}'`
      case 'not': return `NOT ${written(expr.of, amounts, true, more)}`
      case 'minus': return `-${written(expr.of, amounts, true, more)}`
      case 'compare': return both(expr.left, SIGNS[expr.op], expr.right)
      case 'math': return both(expr.left, expr.op, expr.right)
      case 'logic': return both(expr.left, expr.op.toUpperCase(), expr.right)
      case 'call': {
        const args = expr.args.map((one) => written(one, amounts, false, more))
        if (expr.name === 'one_of') return `${args[0]!} IN (${args.slice(1).join(', ')})`
        if (!SAME.has(expr.name)) throw new NotInQuery()
        return `${expr.name}(${args.join(', ')})`
      }
      case 'reference': {
        const [object, field] = expr.reference.root === 'row' ? expr.reference.path : []
        if (object === undefined || field === undefined) throw new NotInQuery()
        if (object === part.name) return sumOf(part.calls[Number(field)]!, more)
        if (amounts !== null && isAmount(object, field)) { amounts.push(field); return `${line.name}.${amount!}` }
        return columnOf(object, field)
      }
    }
  }
  const sumOf = ({ args: [added, only] }: Extract<Expr, { kind: 'call' }>, more: string | null): string => {
    // (whoever asks for it has looked that it is made of sums, or is how many there are)
    const rows = [...(only === undefined ? [] : [written(only, null, only.kind === 'logic' && only.op === 'or')]), ...(more === null ? [] : [more])].join(' AND ')
    const behind = rows === '' ? '' : ` FILTER (WHERE ${rows})`
    if (added === undefined) return `count(DISTINCT ${line.name}.${count!})${behind}`
    const amounts: string[] = []
    const text = written(added, amounts, false)
    // a line has one amount: in place of two of the whole it would count twice, and a sum without any is none of money
    if (amounts.length !== 1) throw new NotInQuery()
    return `sum(${text})${behind}`
  }
  // `a = 1 OR b = 2` beside another condition keeps its brackets
  const rulesOf = (expr: Expr): string => (expr.kind === 'logic' && expr.op === 'and' ? `${rulesOf(expr.left)} AND ${rulesOf(expr.right)}` : written(expr, null, expr.kind !== 'compare'))
  try {
    const sum = (only: string | null): string => written(number.values[0]!.formula, null, false, only)
    // what cannot be written is found here, and not when somebody asks for it
    sum(null)
    return { sum, where: part.where === null ? null : rulesOf(part.where), day: part.day === null ? null : columnOf(part.day.object, part.day.field), steps }
  } catch (error) {
    if (error instanceof NotInQuery) return null
    throw error
  }
}
