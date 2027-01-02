/** Goes through everything that stands in an expression of a query, also in what stands in front of OVER and behind it. */
import { FUNCTIONS } from './functions.ts'
import type { AskedExpr } from './parse.ts'

/** An expression with all that stands in it, from the inside to the outside. */
export const mapped = (expr: AskedExpr, by: (expr: AskedExpr) => AskedExpr): AskedExpr => by(withInside(expr, (one) => mapped(one, by)))
/** What stands right inside of it, and not what stands in there again. */
export const childrenOf = (expr: AskedExpr): AskedExpr[] => { const all: AskedExpr[] = []; withInside(expr, (one) => { all.push(one); return one }); return all }
function withInside(expr: AskedExpr, inside: (expr: AskedExpr) => AskedExpr): AskedExpr {
  switch (expr.kind) {
    case 'compare':
    case 'math':
    case 'logic': return { ...expr, left: inside(expr.left), right: inside(expr.right) }
    case 'not':
    case 'minus':
    case 'missing':
    case 'like': return { ...expr, of: inside(expr.of) }
    case 'between': return { ...expr, of: inside(expr.of), low: inside(expr.low), high: inside(expr.high) }
    case 'in': return { ...expr, of: inside(expr.of), values: expr.values.map(inside) }
    case 'call': return { ...expr, args: expr.args.map(inside), only: expr.only && inside(expr.only) }
    case 'case': return { ...expr, cases: expr.cases.map(({ when, then }) => ({ when: inside(when), then: inside(then) })), otherwise: expr.otherwise && inside(expr.otherwise) }
    case 'over': return { ...expr, of: expr.of && inside(expr.of), by: expr.by.map(inside), upTo: expr.upTo && { ...expr.upTo, expr: inside(expr.upTo.expr) } }
    case 'place': return { ...expr, by: expr.by.map(inside), order: expr.order.map((one) => ({ ...one, expr: inside(one.expr) })) }
    default: return expr
  }
}
/** An expression and all that stands in it. */
export const within = (expr: AskedExpr): AskedExpr[] => { const all: AskedExpr[] = []; mapped(expr, (one) => { all.push(one); return one }); return all }
/** Whether one value comes out of many lines there: `sum(x)`, and not `sum(x) OVER ()`, which stands beside each line. */
export const isMadeOfAll = (expr: AskedExpr): boolean => (
  within(mapped(expr, (one) => (one.kind === 'over' || one.kind === 'place' ? { kind: 'number', value: '0', from: one.from, to: one.to } : one))).some((one) => one.kind === 'call' && (one.name === 'median' || Object.hasOwn(FUNCTIONS, one.name)))
)
