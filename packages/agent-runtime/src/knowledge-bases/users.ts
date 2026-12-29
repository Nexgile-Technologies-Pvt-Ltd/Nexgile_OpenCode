/** Who of a package searches in which knowledge base. Pure. */
import { type Agent, type AgentPackage, agentOfStep, agentsOfTeam, promptReadsOf, toolOf, walkSteps } from '@nexgile/agent-spec/schema'
import type { BaseRow } from '../store/index.ts'
import { whoOf } from '../people/who.ts'
import { rightsOf } from './rights.ts'

/** An agent or a workflow that searches in a base. Of a package that only names the base, the package itself. */
export interface BaseUser {
  package: string
  kind: 'agent' | 'workflow' | 'package'
  id: string
  title: string
}

/** The knowledge bases that a package names, by the names of their connections. */
export const basesIn = ({ connections }: Pick<AgentPackage, 'connections'>): Map<string, string> =>
  new Map(Object.entries(connections?.connections ?? {}).flatMap(([name, one]) => (one.kind === 'knowledge' ? [[name, one.base!] as const] : [])))

/** Everything through which an agent can come to a document. */
const toolsOf = (agent: Agent): string[] => [...agent.tools, ...(agent.knows ?? []), ...promptReadsOf(agent)]

export function usersIn(packages: readonly AgentPackage[]): Map<string, BaseUser[]> {
  const users = new Map<string, Map<string, BaseUser>>()
  for (const pkg of packages) {
    const { name, title } = pkg.manifest
    const bases = basesIn(pkg)
    if (bases.size === 0) continue
    const baseOf = (tool: string): string | undefined => {
      const { kind, id } = toolOf(tool)
      return kind === 'read' ? bases.get(pkg.reads[id]?.connection ?? '') : undefined
    }
    const add = (base: string | undefined, user: Omit<BaseUser, 'package'>) => {
      if (base === undefined) return
      const known = users.get(base) ?? new Map<string, BaseUser>()
      // of two releases of one package, the one that comes first says the title
      const key = `${name} ${user.kind} ${user.id}`
      if (!known.has(key)) known.set(key, { package: name, ...user })
      users.set(base, known)
    }
    for (const agent of Object.values(pkg.agents)) for (const tool of toolsOf(agent)) add(baseOf(tool), { kind: 'agent', id: agent.id, title: agent.title })
    for (const workflow of Object.values(pkg.workflows)) walkSteps(workflow, (step) => void (step.kind === 'read' && add(baseOf(`read:${step.read}`), { kind: 'workflow', id: workflow.id, title: workflow.title })))
    for (const base of bases.values()) if (![...(users.get(base)?.values() ?? [])].some((user) => user.package === name)) add(base, { kind: 'package', id: name, title })
  }
  return new Map([...users].map(([base, known]) => [base, [...known.values()]]))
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
export function askersIn(pkg: AgentPackage): Map<string, BaseAsker[]> {
  const found = new Map<string, BaseAsker[]>()
  const bases = basesIn(pkg)
  const baseOf = (read: string): string | undefined => {
    const name = pkg.reads[read]?.connection ?? ''
    return pkg.connections?.connections[name]?.access === 'person' ? bases.get(name) : undefined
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
export const cannotSearch = (askers: readonly BaseAsker[], base: Pick<BaseRow, 'owner' | 'editors' | 'searchers'> | null): string[] =>
  [...new Set(askers.flatMap(({ roles }) => roles))].filter((role) => base === null || !rightsOf(base, { kind: 'person', roles: new Set([role]) }).search).sort()
