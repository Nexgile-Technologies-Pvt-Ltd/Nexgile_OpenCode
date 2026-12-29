/** The fields of a list that an expression names as a text: `weight` in `pick(${steps.why.output.reasons}, "weight")`. */
import { parseExpression, writeReference, type Expr } from '../expr/index.ts'

/** What gives the items of a list again, and not what stands in them. */
const SAME_ITEMS: ReadonlySet<string> = new Set(['where', 'sort', 'first', 'unique', 'merge'])
/** Which arguments of a function name fields. */
const NAMES: Readonly<Record<string, readonly number[]>> = { where: [1], sort: [1], unique: [1], pick: [1], sum: [1], flatten: [1], group: [1], group_sum: [1, 2], merge: [2] }

interface NamedField {
  /** Where the name stands in the text. */
  from: number
  to: number
  name: string
}

function partsOf(expr: Expr): readonly Expr[] {
  switch (expr.kind) {
    case 'literal':
    case 'reference': return []
    case 'not':
    case 'minus': return [expr.of]
    case 'call': return expr.args
    default: return [expr.left, expr.right]
  }
}

/** `list`: the reference as it is written, `${output.reasons}`. */
const holdsItems = (expr: Expr | undefined, list: string): boolean =>
  expr?.kind === 'reference' ? writeReference(expr.reference) === list : expr?.kind === 'call' && SAME_ITEMS.has(expr.name) && holdsItems(expr.args[0], list)

/** Whether the items of this expression are items of the list: `where(${output.reasons}, "weight")`. */
export function givesItemsOf(text: string, list: string): boolean {
  if (!text.includes('${')) return false
  const read = parseExpression(text)
  return read.ok && holdsItems(read.expr, list)
}

function namedIn(text: string, list: string): NamedField[] {
  if (!text.includes('${') || !text.includes('(')) return []
  const read = parseExpression(text)
  if (!read.ok) return []
  const found: NamedField[] = []
  const look = (expr: Expr): void => {
    if (expr.kind === 'call' && holdsItems(expr.args[0], list)) {
      const { name, args } = expr
      // `where(list, "==", value)` and `sort(list, "down")` name no field, and nothing else stands in the way: no field has such a name
      for (const at of NAMES[name] ?? []) {
        const arg = args[at]
        if (arg?.kind !== 'literal' || arg.type !== 'text') continue
        // several of them stand in one text: "field, field"
        for (const one of text.slice(arg.from, arg.to).matchAll(/[^\s,"']+/g)) found.push({ from: arg.from + one.index, to: arg.from + one.index + one[0].length, name: one[0] })
      }
    }
    for (const part of partsOf(expr)) look(part)
  }
  look(read.expr)
  return found.sort((a, b) => a.from - b.from)
}

export const fieldsNamed = (text: string, list: string): string[] => namedIn(text, list).map(({ name }) => name)

export function withNamedFields(text: string, list: string, names: ReadonlyMap<string, string>): string {
  if (names.size === 0) return text
  return namedIn(text, list).reduceRight((now, { from, to, name }) => (names.has(name) ? now.slice(0, from) + names.get(name)! + now.slice(to) : now), text)
}
