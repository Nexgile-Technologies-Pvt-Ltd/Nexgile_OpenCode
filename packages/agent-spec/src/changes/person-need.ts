import type { PackageModel } from '../files/read.ts'
import { limitsOf } from '../schema/actions.ts'
import { namedBy, type Named } from './uses.ts'

/** Why the runs of a workflow have to work for somebody. */
export interface PersonNeed {
  /** The connections with `access: person` to which the workflow comes, in the order of the package. */
  connections: { id: string; title: string }[]
  /** The actions on the way that have a limit for each person. */
  limits: { id: string; title: string }[]
}

/** What calls a system, or leads to something that does. An object or a rule calls nothing. */
const LEADS_ON: ReadonlySet<string> = new Set(['workflows', 'agents', 'reads', 'actions'])

/**
 * What the runs of this workflow cannot do without a person for whom they work: whatever its steps, its agents with their helpers and the
 * workflows that it starts call with the access of a person, how they look what became of an action, and how somebody takes it back. Null:
 * they need nobody, and work as the agents themselves.
 */
export function personNeedOf(model: PackageModel, workflow: string): PersonNeed | null {
  const way: Pick<Named, 'part' | 'id'>[] = [{ part: 'workflows', id: workflow }]
  const seen = new Set([`workflows/${workflow}`])
  for (const one of way) {
    for (const { part, id } of namedBy(model, one)) {
      if (seen.has(`${part}/${id}`)) continue
      seen.add(`${part}/${id}`)
      if (LEADS_ON.has(part)) way.push({ part, id })
    }
  }
  const connections = Object.entries(model.connections?.connections ?? {}).filter(([id, { access }]) => access === 'person' && seen.has(`connections/${id}`))
  const limits = Object.values(model.actions).filter((action) => seen.has(`actions/${action.id}`) && limitsOf(action).some((limit) => limit.for === 'person'))
  if (connections.length + limits.length === 0) return null
  return { connections: connections.map(([id, { title = id }]) => ({ id, title })), limits: limits.map(({ id, title }) => ({ id, title })) }
}
