/** Which fields of the input the policies look at. Only these are given to Cedar: a value that nobody decides about cannot be in the way. */
import type { PolicyJson } from '@cedar-policy/cedar-wasm/nodejs'

type Node = Readonly<Record<string, unknown>>
const isNode = (value: unknown): value is Node => typeof value === 'object' && value !== null

/** `context.input.amount` as `['input', 'amount']`, also behind `has`. Null for anything that does not begin with `context`. */
function pathOf(node: Node): string[] | null {
  if (node.Var === 'context') return []
  const access = node['.'] ?? node.has
  if (!isNode(access) || !isNode(access.left)) return null
  const before = pathOf(access.left)
  return before && [...before, ...[access.attr].flat().map(String)]
}

/** Null: a policy takes the input or the context as a whole, so every field counts. */
export function fieldsSeen(policies: readonly PolicyJson[]): ReadonlySet<string> | null {
  const fields = new Set<string>()
  let isWhole = false
  const visit = (node: unknown): void => {
    if (!isNode(node)) return
    const path = pathOf(node)
    if (path === null) return Object.values(node).forEach(visit)
    if (path[1] !== undefined && path[0] === 'input') fields.add(path[1])
    else if (path.length === 0 || path[0] === 'input') isWhole = true
  }
  for (const { conditions } of policies) for (const { body } of conditions) visit(body)
  return isWhole ? null : fields
}
