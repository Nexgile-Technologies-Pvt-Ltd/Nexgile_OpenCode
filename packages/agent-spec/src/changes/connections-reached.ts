import type { PackageModel } from '../files/read.ts'
import { namedBy, type Named } from './uses.ts'

/** What calls a system, or leads to something that does. */
const LEADS_ON: ReadonlySet<string> = new Set(['workflows', 'agents', 'reads', 'actions'])

/**
 * The connections to which a workflow or an agent comes: with its own steps and tools, with its agents and their helpers, with the workflows of
 * this package that it starts, and with the look at what became of an action. What happens in another package is not here.
 */
export function connectionsReached({ workflows, ...others }: PackageModel, from: { part: 'workflows' | 'agents'; id: string }): Set<string> {
  // the ready connection of a start says only that something has happened. No run calls it there
  const model: PackageModel = { ...others, workflows: Object.fromEntries(Object.entries(workflows).map(([id, one]) => [id, { ...one, triggers: [] }])) }
  const way: Pick<Named, 'part' | 'id'>[] = [from]
  const [seen, reached] = [new Set([`${from.part}/${from.id}`]), new Set<string>()]
  for (const one of way) {
    for (const { part, id } of namedBy(model, one)) {
      if (seen.has(`${part}/${id}`)) continue
      seen.add(`${part}/${id}`)
      if (part === 'connections') reached.add(id)
      if (LEADS_ON.has(part)) way.push({ part, id })
    }
  }
  return reached
}
