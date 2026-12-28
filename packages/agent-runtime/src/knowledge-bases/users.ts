/** Who of a package searches in which knowledge base. Pure. */
import { type AgentPackage, promptReadsOf, toolOf, walkSteps } from '@nexgile/agent-spec/schema'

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
    for (const agent of Object.values(pkg.agents)) for (const tool of [...agent.tools, ...(agent.knows ?? []), ...promptReadsOf(agent)]) add(baseOf(tool), { kind: 'agent', id: agent.id, title: agent.title })
    for (const workflow of Object.values(pkg.workflows)) walkSteps(workflow, (step) => void (step.kind === 'read' && add(baseOf(`read:${step.read}`), { kind: 'workflow', id: workflow.id, title: workflow.title })))
    for (const base of bases.values()) if (![...(users.get(base)?.values() ?? [])].some((user) => user.package === name)) add(base, { kind: 'package', id: name, title })
  }
  return new Map([...users].map(([base, known]) => [base, [...known.values()]]))
}
