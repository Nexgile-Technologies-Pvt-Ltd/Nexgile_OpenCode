/** The agents of the releases that runs use now, with what the package says about each. */
import { listReleasesInUse, type ReleaseInUse } from '@nexgile/agent-runtime/store'
import { type Agent, type AgentPackage, agentOfStep, agentsOfTeam, ownHelpersOf, walkSteps } from '@nexgile/agent-spec/schema'
import type { Runtime } from '../runtime.ts'

export interface Named {
  id: string
  title: string
}

export interface AgentInUse {
  agent: Agent
  pkg: AgentPackage
  /** The active release. Without one, the newest with a run that is still open. */
  release: ReleaseInUse
  /** The workflows in which it works, also those in which another agent asks it. */
  workflows: Named[]
  /** The agents that may ask it. */
  askedBy: Named[]
}

const named = ({ id, title }: Named): Named => ({ id, title })

/** For each agent, by its id: the workflows with a step for it. */
function workflowsOf(pkg: AgentPackage): Map<string, Named[]> {
  const found = new Map<string, Named[]>()
  for (const workflow of Object.values(pkg.workflows)) {
    const asked = new Set<string>()
    walkSteps(workflow, (step) => {
      const agent = agentOfStep(step)
      if (agent !== null) asked.add(agent)
    })
    for (const id of new Set([...asked].flatMap((one) => agentsOfTeam(pkg.agents, one)))) found.set(id, [...(found.get(id) ?? []), named(workflow)])
  }
  return found
}

function agentsOf(pkg: AgentPackage): Array<Omit<AgentInUse, 'release'>> {
  const workflows = workflowsOf(pkg)
  const agents = Object.values(pkg.agents)
  return agents.map((agent) => ({
    agent, pkg, workflows: workflows.get(agent.id) ?? [],
    askedBy: agents.filter((other) => ownHelpersOf(other).includes(agent.id)).map(named),
  }))
}

/** `package`: of another package; null: of its own. */
type TeamMember = Named & { package: string | null }
/** Whom an agent may ask, and who may ask it. */
export function teamOf({ agent, pkg, askedBy, release }: AgentInUse, all: readonly AgentInUse[]): Record<'helpers' | 'askedBy', TeamMember[]> {
  const helpers = (agent.team?.helpers ?? []).flatMap(({ agent: id, package: name }): TeamMember[] => {
    // one that is not here now is missing for the agent too, so people see its id
    if (name !== undefined) return [{ id, title: all.find((other) => other.release.package === name && other.agent.id === id)?.agent.title ?? id, package: name }]
    return pkg.agents[id] ? [{ id, title: pkg.agents[id].title, package: null }] : []
  })
  const others = all.filter((other) => other.release.package !== release.package && other.agent.team?.helpers.some((helper) => helper.package === release.package && helper.agent === agent.id))
  return { helpers, askedBy: [...askedBy.map((one) => ({ ...one, package: null })), ...others.map((other) => ({ ...named(other.agent), package: other.release.package }))] }
}

/** What is behind a digest never changes, and `StoredReleases` answers with the same package again. */
const known = new WeakMap<AgentPackage, ReturnType<typeof agentsOf>>()

/** All agents of one release. */
export function agentsWithin(pkg: AgentPackage): ReturnType<typeof agentsOf> {
  const before = known.get(pkg)
  if (before) return before
  const agents = agentsOf(pkg)
  known.set(pkg, agents)
  return agents
}

/** Each agent once, by package and title. One of an older release is here only when the active one does not have it any more. */
export async function agentsInUse({ store, releases }: Pick<Runtime, 'store' | 'releases'>, area: string): Promise<AgentInUse[]> {
  const inUse = await store.inArea(area, listReleasesInUse, 'agents.releases')
  const packages = await Promise.all(inUse.map(({ digest }) => releases.load(area, digest)))
  const found = new Map<string, AgentInUse>()
  for (const [index, release] of inUse.entries()) {
    const pkg = packages[index]
    // it cannot be read any more: `troubles` says so
    if (!pkg) continue
    for (const one of agentsWithin(pkg)) {
      const key = `${release.package}/${one.agent.id}`
      if (!found.has(key)) found.set(key, { ...one, release })
    }
  }
  return [...found.values()].sort((a, b) => a.release.package.localeCompare(b.release.package, 'en') || a.agent.title.localeCompare(b.agent.title, 'en') || (a.agent.id < b.agent.id ? -1 : 1))
}
