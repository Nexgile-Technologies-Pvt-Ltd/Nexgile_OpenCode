/** Which fields of the input the policies look at. Only these are given to Cedar: a value that nobody decides about cannot be in the way. */
import { contextPath, walkConditions, type CedarPolicy } from '@nexgile/agent-spec/policy'

/** Null: a policy takes the input or the context as a whole, so every field counts. */
export function fieldsSeen(policies: readonly Pick<CedarPolicy, 'conditions'>[]): ReadonlySet<string> | null {
  const fields = new Set<string>()
  let isWhole = false
  for (const policy of policies)
    walkConditions(policy, (node) => {
      const path = contextPath(node)
      if (path === null) return false
      if (path[1] !== undefined && path[0] === 'input') fields.add(path[1])
      else if (path.length === 0 || path[0] === 'input') isWhole = true
      return true
    })
  return isWhole ? null : fields
}
