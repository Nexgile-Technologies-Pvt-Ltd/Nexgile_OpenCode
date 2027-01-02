import type { PackageModel } from '../files/read.ts'
import { walkSteps } from '../schema/workflows.ts'
import { namedBy, type Named } from './uses.ts'

/** What calls a system, or leads to something that does. */
const LEADS_ON: ReadonlySet<string> = new Set(['workflows', 'agents', 'reads', 'actions'])

interface From {
  part: 'workflows' | 'agents'
  id: string
}

/** Everything to which a workflow or an agent comes, as `part/id`: see `connectionsReached`. */
function reachedFrom({ workflows, ...others }: PackageModel, from: From): Set<string> {
  // the ready connection of a start says only that something has happened. No run calls it there
  const model: PackageModel = { ...others, workflows: Object.fromEntries(Object.entries(workflows).map(([id, one]) => [id, { ...one, triggers: [] }])) }
  const way: Pick<Named, 'part' | 'id'>[] = [from]
  const seen = new Set([`${from.part}/${from.id}`])
  for (const one of way) {
    for (const { part, id } of namedBy(model, one)) {
      if (seen.has(`${part}/${id}`)) continue
      seen.add(`${part}/${id}`)
      if (LEADS_ON.has(part)) way.push({ part, id })
    }
  }
  return seen
}

/**
 * The connections to which a workflow or an agent comes: with its own steps and tools, with its agents and their helpers, with the workflows of
 * this package that it starts, and with the look at what became of an action. What happens in another package is not here.
 */
export function connectionsReached(pkg: PackageModel, from: From): Set<string> {
  return new Set([...reachedFrom(pkg, from)].flatMap((one) => (one.startsWith(CONNECTIONS) ? [one.slice(CONNECTIONS.length)] : [])))
}
const CONNECTIONS = 'connections/'

/**
 * Those of them through which it can change something: with an action, or with a step that is a program of the package, which does with its connection
 * what it likes. A connection that it only reads from is not here.
 */
export function connectionsChanged(pkg: PackageModel, from: From): Set<string> {
  const reached = reachedFrom(pkg, from)
  const changed = new Set(Object.values(pkg.actions).flatMap(({ id, connection }) => (reached.has(`actions/${id}`) ? [connection] : [])))
  for (const workflow of Object.values(pkg.workflows)) {
    if (reached.has(`workflows/${workflow.id}`)) walkSteps(workflow, (step) => { if (step.kind === 'code') changed.add(step.connection) })
  }
  return changed
}
