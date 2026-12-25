/** Goes over the conditions of a policy, as Cedar has read them. */
import type { CedarPolicy } from './engine.ts'

export type CedarNode = Readonly<Record<string, unknown>>
const isNode = (value: unknown): value is CedarNode => typeof value === 'object' && value !== null

/** `context.input.amount` as `['input', 'amount']`, also behind `has`. Null for anything that does not begin with `context`. */
export function contextPath(node: unknown): string[] | null {
  if (!isNode(node)) return null
  if (node.Var === 'context') return []
  const access = node['.'] ?? node.has
  if (!isNode(access)) return null
  const before = contextPath(access.left)
  return before && [...before, ...[access.attr].flat().map(String)]
}

/** Every part of every condition, from the outside in. It goes no deeper where `visit` answers true. */
export function walkConditions({ conditions }: Pick<CedarPolicy, 'conditions'>, visit: (node: CedarNode) => boolean): void {
  const go = (node: unknown): void => {
    if (isNode(node) && !visit(node)) Object.values(node).forEach(go)
  }
  for (const { body } of conditions) go(body)
}
