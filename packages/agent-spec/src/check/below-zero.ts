/**
 * An approval that goes by how large an amount is, for an amount that can also be below zero (docs/agents/checks.md): "ask above 500 euros". A system that keeps a credit
 * note as -4000.00 has an amount that is not above 500, so nobody is asked, although it is as much money as 4000.00.
 */
import { type Expr, parseExpression } from '../expr/index.ts'
import { type Action, addedUpIn, type DataSchema, filePath, limitsOf } from '../schema/index.ts'
import { type Add, HERE } from './finding.ts'
import type { Known } from './known.ts'

export function checkBelowZero({ pkg }: Known, add: Add): void {
  for (const action of Object.values(pkg.actions)) {
    const { when } = action.approval
    const read = when === 'always' || when === 'never' ? undefined : parseExpression(when)
    if (!read?.ok) continue
    const bounds = boundsIn(read.expr, true)
    const asksBelow = new Set(bounds.filter(({ side }) => side === 'below').map(({ of }) => of.text))
    const open = bounds.find(({ side, of, than }) => side === 'above' && Number(than) >= 0 && !asksBelow.has(of.text) && canBeBelowZero(schemaOf(action, of.path)) && !isCounted(action, of))
    if (!open) continue
    const { of: { text, path }, than } = open
    const name = path.at(-1)!
    const isWhole = schemaOf(action, path)?.type === 'integer'
    add({
      code: 'APPROVAL_NOT_BELOW_ZERO', file: filePath('actions', action.id), path: ['approval', 'when'],
      message: `A person is asked about "${action.id}" when "${name}" is above ${than}, and "${name}" can also be below zero: ${isWhole ? `for -${larger(than)}` : `many systems keep a credit note as -${larger(than)}.00, and for that`} nobody is asked.`,
      fix: `Should it never be below zero, say so at "${name}" in "input": ${isWhole ? 'minimum: 0' : 'minimum: "0"'}. Otherwise ask for both ${HERE}: ${text} > ${than} or ${text} < -${than}.`,
    })
  }
}

interface Measured {
  /** As it is written in the expression, such as `decimal(${input.amount})`. */
  text: string
  /** Where its schema stands in the input. */
  path: readonly string[]
}
interface Bound {
  of: Measured
  side: 'above' | 'below'
  than: string
}

const TURNED: Readonly<Record<string, string>> = { '>': '<', '>=': '<=', '<': '>', '<=': '>=' }
const OPPOSITE: Readonly<Record<string, string>> = { '>': '<=', '>=': '<', '<': '>=', '<=': '>' }

/** From which number on, in which direction, a person is asked. `asks`: where the expression is true, somebody is. */
function boundsIn(expr: Expr, asks: boolean): Bound[] {
  if (expr.kind === 'not') return boundsIn(expr.of, !asks)
  if (expr.kind === 'logic') return [...boundsIn(expr.left, asks), ...boundsIn(expr.right, asks)]
  if (expr.kind !== 'compare' || !(expr.op in TURNED)) return []
  const isNumberLeft = numberIn(expr.left) !== null
  const [measured, than] = isNumberLeft ? [measuredIn(expr.right), numberIn(expr.left)] : [measuredIn(expr.left), numberIn(expr.right)]
  if (!measured || than === null) return []
  const op = isNumberLeft ? TURNED[expr.op]! : expr.op
  return [{ of: measured, side: (asks ? op : OPPOSITE[op]!).startsWith('>') ? 'above' : 'below', than }]
}

function numberIn(expr: Expr): string | null {
  if (expr.kind === 'literal') return expr.type === 'whole' || expr.type === 'decimal' ? String(expr.value) : null
  // decimal("500.00")
  return expr.kind === 'call' && expr.name === 'decimal' && expr.args[0]?.kind === 'literal' && /^-?\d+(?:\.\d+)?$/.test(String(expr.args[0].value)) ? String(expr.args[0].value) : null
}

/** A field of the input, as it is or as a number, and the sum of a field of each item. Whatever is worked out of it can be anything. */
function measuredIn(expr: Expr): Measured | null {
  if (expr.kind === 'reference') return expr.reference.root === 'input' ? { text: `\${input.${expr.reference.path.join('.')}}`, path: expr.reference.path } : null
  if (expr.kind !== 'call') return null
  const [first, second] = expr.args
  const inner = first && measuredIn(first)
  if (!inner) return null
  if (expr.name === 'round' && second?.kind === 'literal') return { ...inner, text: `round(${inner.text}, ${second.value})` }
  if (expr.args.length === 1 && ['decimal', 'number', 'round', 'sum'].includes(expr.name)) return { ...inner, text: `${expr.name}(${inner.text})` }
  const field = second?.kind === 'literal' && second.type === 'text' ? String(second.value) : undefined
  return expr.name === 'sum' && field !== undefined ? { text: `sum(${inner.text}, "${field}")`, path: [...inner.path, field] } : null
}

function schemaOf({ input }: Action, path: readonly string[]): DataSchema | undefined {
  let at: DataSchema | undefined = input
  for (const name of path) {
    const fields: DataSchema | undefined = at?.type === 'array' ? at.items : at
    at = fields?.type === 'object' && Object.hasOwn(fields.properties, name) ? fields.properties[name] : undefined
  }
  return at?.type === 'array' ? at.items : at
}

function canBeBelowZero(schema: DataSchema | undefined): boolean {
  if (schema?.type === 'integer') return schema.enum === undefined ? !(Number(schema.minimum) >= 0) : schema.enum.some((one) => one < 0)
  return schema?.type === 'string' && schema.format === 'decimal' && !(Number(schema.minimum) >= 0)
}

/** A limit counts amounts of zero and more, and refuses each other one (docs/agents/gateway.md). Where small ones are added up, a person is asked about each that is below zero. */
const isCounted = (action: Action, { path }: Measured): boolean =>
  [...limitsOf(action), addedUpIn(action.approval)].some((one) => one !== null && 'sum_of' in one && one.sum_of.replace(/\s/g, '') === `\${input.${path.join('.')}}`)

/** An example that is well beyond it. */
const larger = (than: string): string => (Number(than) < 1 ? '4000' : String(BigInt(than.split('.')[0]!) * 8n))
