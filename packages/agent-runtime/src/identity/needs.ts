/** Which connections the agents and workflows of a package use, so that an administrator sees who still has no access. */
import { type AgentPackage, connectionsOfRead, OWN_KINDS, promptReadsOf, toolOf, walkSteps } from '@nexgile/agent-spec/schema'
import type { IdentityKey, IdentityRow } from '../store/index.ts'

export interface AccessNeed extends IdentityKey {
  title: string
  /** By the names of the package. */
  connections: string[]
}

/** A read or an action that somebody uses, or null for a step with code, which goes through the connection by itself. */
export interface ToolUse {
  connection: string
  tool: { part: 'reads' | 'actions'; id: string } | null
}

/** Each agent, and each workflow with a step that calls a system itself, with everything that it calls. Who uses no system is not here. */
export function toolUsesOf(pkg: AgentPackage): Array<Omit<AccessNeed, 'connections'> & { uses: ToolUse[] }> {
  const name = pkg.manifest.name
  const useOf = (kind: string, id: string): ToolUse[] => {
    const part = kind === 'read' ? 'reads' : kind === 'action' ? 'actions' : null
    const tool = part && pkg[part][id]
    if (!tool) return []
    // whoever acts has to look at what became of it, with this access or with that of somebody else in the package. The documents and
    // tables of the package came with it, and nobody gives an access to them. A knowledge base says itself which packages search in it
    // one question over several sources needs an access to each of them
    return connectionsOfRead(tool).flatMap((connection): ToolUse[] => {
      const leadsTo = pkg.connections?.connections[connection]?.kind ?? ''
      return !OWN_KINDS.has(leadsTo) && leadsTo !== 'knowledge' ? [{ connection, tool: { part, id } }] : []
    })
  }
  // a helper needs the access of the agent that asks it beside its own
  const all = Object.values(pkg.agents).map(({ id, title, tools, team, prompts }) => ({
    kind: 'agent' as const, package: name, id, title, uses: [...tools, ...promptReadsOf({ prompts }), ...(team?.tools ?? [])].map(toolOf).flatMap((tool) => useOf(tool.kind, tool.id)),
  }))
  const workflows = Object.values(pkg.workflows).map((workflow) => {
    const uses: ToolUse[] = []
    walkSteps(workflow, (step) => {
      if (step.kind === 'read') uses.push(...useOf('read', step.read))
      if (step.kind === 'action') uses.push(...useOf('action', step.action))
      if (step.kind === 'code') uses.push({ connection: step.connection, tool: null })
    })
    return { kind: 'workflow' as const, package: name, id: workflow.id, title: workflow.title, uses }
  })
  return [...all, ...workflows].filter(({ uses }) => uses.length > 0)
}

export function needsOf(pkg: AgentPackage): AccessNeed[] {
  return toolUsesOf(pkg).map(({ uses, ...who }) => ({ ...who, connections: [...new Set(uses.map(({ connection }) => connection))].sort() }))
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
