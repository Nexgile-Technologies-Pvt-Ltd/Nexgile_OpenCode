/** Which connections the agents and workflows of a package use, so that an administrator sees who still has no access. */
import { type AgentPackage, promptReadsOf, toolOf, walkSteps } from '@nexgile/agent-spec/schema'
import type { IdentityKey, IdentityRow } from '../store/index.ts'

export interface AccessNeed extends IdentityKey {
  title: string
  /** By the names of the package. */
  connections: string[]
}

/** Each agent, and each workflow with a step that calls a system itself. Who uses no system is not here. */
export function needsOf(pkg: AgentPackage): AccessNeed[] {
  const name = pkg.manifest.name
  const connectionOf = (kind: string, id: string): string[] => {
    const tool = kind === 'read' ? pkg.reads[id] : kind === 'action' ? pkg.actions[id] : undefined
    // whoever acts has to look at what became of it, with this access or with that of somebody else in the package. The documents of the
    // package came with it, and nobody gives an access to them
    return tool && pkg.connections?.connections[tool.connection]?.kind !== 'documents' ? [tool.connection] : []
  }
  // a helper needs the access of the agent that asks it beside its own
  const needs = Object.values(pkg.agents).map(({ id, title, tools, team, prompts }): AccessNeed => ({ kind: 'agent', package: name, id, title, connections: [...tools, ...promptReadsOf({ prompts }), ...(team?.tools ?? [])].map(toolOf).flatMap((ref) => connectionOf(ref.kind, ref.id)) }))
  for (const workflow of Object.values(pkg.workflows)) {
    const connections: string[] = []
    walkSteps(workflow, (step) => {
      if (step.kind === 'read') connections.push(...connectionOf('read', step.read))
      if (step.kind === 'action') connections.push(...connectionOf('action', step.action))
      if (step.kind === 'code') connections.push(step.connection)
    })
    needs.push({ kind: 'workflow', package: name, id: workflow.id, title: workflow.title, connections })
  }
  return needs.map((need) => ({ ...need, connections: [...new Set(need.connections)].sort() })).filter(({ connections }) => connections.length > 0)
}

/**
 * What is left of the needs of these packages: those that have no identity, or one without a connection that they use. `open`: the
 * connections of an area for tests, which whoever has no identity may use there.
 */
export function missingFor(packages: readonly AgentPackage[], identities: ReadonlyArray<IdentityKey & Pick<IdentityRow, 'connections'>>, open: readonly string[] = []): AccessNeed[] {
  const has = new Map(identities.map(({ kind, package: pkg, id, connections }) => [JSON.stringify([kind, pkg, id]), connections]))
  return packages.flatMap(needsOf).flatMap((need) => {
    const own = has.get(JSON.stringify([need.kind, need.package, need.id]))
    const connections = need.connections.filter((name) => (own ? !Object.hasOwn(own, name) : !open.includes(name)))
    return connections.length === 0 ? [] : [{ ...need, connections }]
  })
}
