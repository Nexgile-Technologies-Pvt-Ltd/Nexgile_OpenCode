/** Who of a package searches in which knowledge base, and who brings documents there. Pure. */
import { type Agent, type AgentPackage, agentOfStep, agentsOfTeam, type BasesAsOne, basesAsOne, changesBase, promptReadsOf, toolOf, walkSteps } from '@nexgile/agent-spec/schema'
import type { BaseRow } from '../store/index.ts'
import { whoOf } from '../people/who.ts'
import { isOpenTo, rightsOf } from './rights.ts'

/** An agent or a workflow that searches in a base, or a workflow that brings documents there. Of a package that only names the base, the package itself. */
export interface BaseUser {
  package: string
  kind: 'agent' | 'workflow' | 'package'
  id: string
  title: string
  /** A step of this workflow puts documents into the base or takes them out. A workflow that does both and searches stands here twice. */
  brings?: true
  /** The package does not name the base: it searches all bases with this label. */
  label?: string
}

type Connected = Pick<AgentPackage, 'connections'>
/** The knowledge bases that a package names one by one, by the names of their connections. */
export const basesIn = ({ connections }: Connected): Map<string, string> =>
  new Map(Object.entries(connections?.connections ?? {}).flatMap(([name, one]) => (one.kind === 'knowledge' && one.base !== undefined ? [[name, one.base] as const] : [])))
/** Those that it searches as one, by the names of their connections (KNW-8). */
export const groupsIn = ({ connections }: Connected): Map<string, BasesAsOne> =>
  new Map(Object.entries(connections?.connections ?? {}).flatMap(([name, one]) => {
    const group = one.kind === 'knowledge' ? basesAsOne(one) : null
    return group ? [[name, group] as const] : []
  }))

/** The bases with this label in which a package may search. */
export type WithLabel = (label: string, packageName: string) => readonly string[]
export const withLabelOf = (labels: ReadonlyMap<string, ReadonlyArray<Pick<BaseRow, 'id' | 'agents'>>>): WithLabel => (label, name) => (labels.get(label) ?? []).flatMap((base) => (isOpenTo(base, name) ? [base.id] : []))
const NO_LABELS: WithLabel = () => []
interface Place {
  bases: readonly string[]
  /** Null: the package names them. */
  label: string | null
}
const NOWHERE: Place = { bases: [], label: null }
/** Every base that a connection of the package leads to, by the name of the connection. */
const placesIn = (pkg: AgentPackage, withLabel: WithLabel): Map<string, Place> =>
  new Map([
    ...[...basesIn(pkg)].map(([name, base]) => [name, { bases: [base], label: null }] as const),
    ...[...groupsIn(pkg)].map(([name, group]) => [name, 'label' in group ? { bases: withLabel(group.label, pkg.manifest.name), label: group.label } : { bases: group.bases, label: null }] as const),
  ])

/** Everything through which an agent can come to a document. */
const toolsOf = (agent: Agent): string[] => [...agent.tools, ...(agent.knows ?? []), ...promptReadsOf(agent)]

/** `withLabel`: left out, a connection with a label leads nowhere. */
export function usersIn(packages: readonly AgentPackage[], withLabel: WithLabel = NO_LABELS): Map<string, BaseUser[]> {
  const users = new Map<string, Map<string, BaseUser>>()
  for (const pkg of packages) {
    const { name, title } = pkg.manifest
    const places = placesIn(pkg, withLabel)
    if (places.size === 0) continue
    const placeOf = (tool: string): Place => {
      const { kind, id } = toolOf(tool)
      return (kind === 'read' ? places.get(pkg.reads[id]?.connection ?? '') : undefined) ?? NOWHERE
    }
    const add = ({ bases, label }: Place, user: Omit<BaseUser, 'package'>) => {
      for (const base of bases) {
        const known = users.get(base) ?? new Map<string, BaseUser>()
        // of two releases of one package, the one that comes first says the title
        const key = `${name} ${user.kind} ${user.id} ${user.brings ?? ''}`
        // and whoever names the base and finds it by a label, too, names it
        if (!known.has(key) || (label === null && known.get(key)!.label !== undefined)) known.set(key, { package: name, ...user, ...(label !== null && { label }) })
        users.set(base, known)
      }
    }
    for (const agent of Object.values(pkg.agents)) for (const tool of toolsOf(agent)) add(placeOf(tool), { kind: 'agent', id: agent.id, title: agent.title })
    const [brings, looks]: Array<Array<[string, Omit<BaseUser, 'package'>]>> = [[], []]
    for (const workflow of Object.values(pkg.workflows)) {
      const { id, title: called } = workflow
      walkSteps(workflow, (step) => {
        if (step.kind === 'read') add(placeOf(`read:${step.read}`), { kind: 'workflow', id, title: called })
        if (step.kind === 'keep-in-knowledge') for (const base of places.get(step.connection)?.bases ?? []) (changesBase(step) ? brings : looks).push([base, { kind: 'workflow', id, title: called }])
      })
    }
    for (const [base, user] of brings) add({ bases: [base], label: null }, { ...user, brings: true })
    // whoever may bring documents may look whether one is there: only without that right a look is a search
    for (const [base, user] of looks) if (!brings.some(([other]) => other === base)) add({ bases: [base], label: null }, user)
    for (const { bases, label } of places.values()) {
      for (const base of bases) {
        const isKnown = [...(users.get(base)?.values() ?? [])].some((user) => user.package === name && user.kind !== 'package' && (label !== null || user.label === undefined))
        if (!isKnown) add({ bases: [base], label }, { kind: 'package', id: name, title })
      }
    }
  }
  return new Map([...users].map(([base, known]) => [base, [...known.values()]]))
}

/** The bases of this package where one of its steps changes something, and those that it names for nothing but such steps: nobody has to let it search there. */
export function broughtTo(pkg: AgentPackage): { brings: ReadonlySet<string>; only: ReadonlySet<string> } {
  const [brings, only] = [new Set<string>(), new Set<string>()]
  for (const [base, users] of usersIn([pkg])) {
    if (!users.some((user) => user.brings)) continue
    brings.add(base)
    if (users.every((user) => user.brings)) only.add(base)
  }
  return { brings, only }
}

/** An agent that people write to, or a workflow that they start, which searches in a base as the person for whom it works (`access: person`). */
export interface BaseAsker {
  kind: 'agent' | 'workflow'
  id: string
  title: string
  /** The roles of the people, as the area names them. */
  roles: string[]
}

/**
 * By base: for whom this package searches there with the rights of the person. Whoever has such a role and may not search in the base is answered from none of its
 * documents, although the agent works. An agent stands here with what its helpers search, because they work for the same person.
 */
export const askersIn = (pkg: AgentPackage): Map<string, BaseAsker[]> => askersOf(pkg, basesIn(pkg))
/**
 * The same for the bases that are searched as one, by the names of their connections. One of them that is closed to somebody is not asked for them, and nobody has to
 * do anything: only who may search in none of them is answered from nothing.
 */
export function groupAskersIn(pkg: AgentPackage): Array<{ connection: string; group: BasesAsOne; askers: BaseAsker[] }> {
  const groups = groupsIn(pkg)
  const askers = askersOf(pkg, new Map([...groups.keys()].map((name) => [name, name])))
  return [...groups].map(([connection, group]) => ({ connection, group, askers: askers.get(connection) ?? [] }))
}

/** `places`: what a connection leads to. */
function askersOf(pkg: AgentPackage, places: ReadonlyMap<string, string>): Map<string, BaseAsker[]> {
  const found = new Map<string, BaseAsker[]>()
  const baseOf = (read: string): string | undefined => {
    const name = pkg.reads[read]?.connection ?? ''
    return pkg.connections?.connections[name]?.access === 'person' ? places.get(name) : undefined
  }
  const ofAgent = (id: string): Array<string | undefined> => agentsOfTeam(pkg.agents, id).flatMap((one) => toolsOf(pkg.agents[one]!).map(toolOf).flatMap(({ kind, id: read }) => (kind === 'read' ? [baseOf(read)] : [])))
  const add = (searched: ReadonlyArray<string | undefined>, asker: Omit<BaseAsker, 'roles'>, openTo: readonly string[]): void => {
    for (const base of new Set(searched)) if (base !== undefined) found.set(base, [...(found.get(base) ?? []), { ...asker, roles: openTo.map(whoOf) }])
  }
  for (const agent of Object.values(pkg.agents)) if (agent.chat) add(ofAgent(agent.id), { kind: 'agent', id: agent.id, title: agent.title }, agent.chat.open_to)
  for (const workflow of Object.values(pkg.workflows)) {
    const openTo = [...new Set(workflow.triggers.flatMap((one) => (one.kind === 'manual' ? (one.open_to ?? []) : [])))]
    if (openTo.length === 0) continue
    const searched: Array<string | undefined> = []
    walkSteps(workflow, (step) => {
      const agent = agentOfStep(step)
      searched.push(...(step.kind === 'read' ? [baseOf(step.read)] : agent !== null ? ofAgent(agent) : []))
    })
    add(searched, { kind: 'workflow', id: workflow.id, title: workflow.title }, openTo)
  }
  return found
}

/** The roles of these askers whose people may not search in the base. Null as the base: there is none yet, so all of them. */
export const cannotSearch = (askers: readonly BaseAsker[], base: Pick<BaseRow, 'owner' | 'editors' | 'searchers'> | null): string[] => cannotSearchAny(askers, base ? [base] : [])
/** The roles whose people may search in none of them. */
export const cannotSearchAny = (askers: readonly BaseAsker[], bases: ReadonlyArray<Pick<BaseRow, 'owner' | 'editors' | 'searchers'>>): string[] =>
  [...new Set(askers.flatMap(({ roles }) => roles))].filter((role) => !bases.some((base) => rightsOf(base, { kind: 'person', roles: new Set([role]) }).search)).sort()
