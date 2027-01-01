import type { PackageModel } from '../files/read.ts'
import { type Action, limitsOf } from '../schema/actions.ts'
import { personFieldsOf, personIn, personNeededBy } from '../schema/person-fields.ts'
import { namedBy, type Named } from './uses.ts'

/** Why the runs of a workflow have to work for somebody. */
export interface PersonNeed {
  /** The connections with `access: person` to which the workflow comes, in the order of the package. */
  connections: { id: string; title: string }[]
  /** The actions on the way that have a limit for each person. */
  limits: { id: string; title: string }[]
  /** The reads on the way that answer a question with the rows that a person may see. Absent: there are none. */
  questions?: { id: string; title: string }[]
  /** The reads and actions on the way that tell their system who the person is. Absent: there are none. */
  named?: { id: string; title: string }[]
}

/**
 * Whether one read or action cannot be called without a person for whom it is done: it goes to a system with the access of a person, the
 * look at what became of it does, it has a limit for each person, it answers a question with the rows that a person may see, or it tells its
 * system who the person is. The gateway refuses such a call when nobody is named. How somebody takes the action back does not count here:
 * whoever does that is a person.
 */
export function toolNeedsPerson(model: Pick<PackageModel, 'reads' | 'actions' | 'connections'>, { kind, id }: { kind: 'read' | 'action'; id: string }): boolean {
  const readOf = (name: string) => (Object.hasOwn(model.reads, name) ? [model.reads[name]!] : [])
  const action = kind === 'action' && Object.hasOwn(model.actions, id) ? model.actions[id]! : null
  const connections = model.connections?.connections ?? {}
  const isOfPerson = ({ connection }: { connection: string }) => Object.hasOwn(connections, connection) && connections[connection]!.access === 'person'
  if (kind === 'read' && readOf(id).some(isQuestion)) return true
  if (action ? namesPerson(action) || readOf(action.check.read).some(readNamesPerson) : kind === 'read' && readOf(id).some(readNamesPerson)) return true
  return (action ? [action, ...readOf(action.check.read)] : kind === 'read' ? readOf(id) : []).some(isOfPerson) || (action !== null && limitsOf(action).some((limit) => limit.for === 'person'))
}

/** A search for the documents about one record of a source is one too: nobody hears without a person that the record is there. */
const isQuestion = ({ call }: { call: object }): boolean => 'question' in call || ('search' in call && 'about' in call && call.about !== undefined)
const namesPerson = (action: Action): boolean => personNeededBy(action).length > 0
const readNamesPerson = ({ call }: { call: object }): boolean => personIn(call).length > 0

/** What calls a system, or leads to something that does. An object or a rule calls nothing. */
const LEADS_ON: ReadonlySet<string> = new Set(['workflows', 'agents', 'reads', 'actions'])

/**
 * What the runs of this workflow cannot do without a person for whom they work: whatever its steps, its agents with their helpers and the
 * workflows that it starts call with the access of a person, how they look what became of an action, and how somebody takes it back. Null:
 * they need nobody, and work as the agents themselves.
 */
export function personNeedOf({ workflows, ...others }: PackageModel, workflow: string): PersonNeed | null {
  // the ready connection of a start says only that something has happened. No run calls it there
  const model: PackageModel = { ...others, workflows: Object.fromEntries(Object.entries(workflows).map(([id, one]) => [id, { ...one, triggers: [] }])) }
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
  const questions = Object.values(model.reads).filter((read) => seen.has(`reads/${read.id}`) && isQuestion(read))
  const named = [
    ...Object.values(model.reads).filter((read) => seen.has(`reads/${read.id}`) && readNamesPerson(read)),
    ...Object.values(model.actions).filter((action) => seen.has(`actions/${action.id}`) && namesPerson(action)),
  ]
  if (connections.length + limits.length + questions.length + named.length === 0) return null
  return { connections: connections.map(([id, { title = id }]) => ({ id, title })), limits: limits.map(({ id, title }) => ({ id, title })), ...(questions.length > 0 && { questions: questions.map(({ id, title }) => ({ id, title })) }), ...(named.length > 0 && { named: named.map(({ id, title }) => ({ id, title })) }) }
}

/**
 * Whether it matters what the person is called who talks with this agent: it hears it, or something that the agent or a helper of it reads, does or
 * decides says who they are.
 */
export function talkNamesPerson(model: PackageModel, agent: string): boolean {
  if (!Object.hasOwn(model.agents, agent)) return false
  if ((model.agents[agent]!.chat?.knows ?? []).length > 0) return true
  const way: Pick<Named, 'part' | 'id'>[] = [{ part: 'agents', id: agent }]
  const seen = new Set([`agents/${agent}`])
  for (const one of way) {
    for (const { part, id } of namedBy(model, one)) {
      if (seen.has(`${part}/${id}`)) continue
      seen.add(`${part}/${id}`)
      if (part === 'reads' || part === 'actions' || part === 'rules') {
        const entry = model[part][id]!
        if (personIn(entry).length > 0 || personFieldsOf(entry.input).length > 0) return true
      }
      if (LEADS_ON.has(part)) way.push({ part, id })
    }
  }
  return false
}
