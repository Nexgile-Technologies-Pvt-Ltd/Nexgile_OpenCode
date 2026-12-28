/** The agents of the releases that runs use now, with what the package says about each. */
import { listReleasesInUse, type ReleaseInUse } from '@nexgile/agent-runtime/store'
import { type Agent, type AgentPackage, agentOfStep, walkSteps } from '@nexgile/agent-spec/schema'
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
    // a helper has no helpers
    for (const id of [...asked]) for (const { agent } of pkg.agents[id]?.team?.helpers ?? []) asked.add(agent)
    for (const id of asked) found.set(id, [...(found.get(id) ?? []), named(workflow)])
  }
  return found
}

function agentsOf(pkg: AgentPackage): Array<Omit<AgentInUse, 'release'>> {
  const workflows = workflowsOf(pkg)
  const agents = Object.values(pkg.agents)
  return agents.map((agent) => ({
    agent, pkg, workflows: workflows.get(agent.id) ?? [],
    askedBy: agents.filter(({ team }) => team?.helpers.some((helper) => helper.agent === agent.id)).map(named),
  }))
}

/** What is behind a digest never changes, and `StoredReleases` answers with the same package again. */
const known = new WeakMap<AgentPackage, ReturnType<typeof agentsOf>>()

/** Each agent once, by package and title. One of an older release is here only when the active one does not have it any more. */
export async function agentsInUse({ store, releases }: Pick<Runtime, 'store' | 'releases'>, area: string): Promise<AgentInUse[]> {
  const inUse = await store.inArea(area, listReleasesInUse, 'agents.releases')
  const packages = await Promise.all(inUse.map(({ digest }) => releases.load(area, digest)))
  const found = new Map<string, AgentInUse>()
  for (const [index, release] of inUse.entries()) {
    const pkg = packages[index]
    // it cannot be read any more: `troubles` says so
    if (!pkg) continue
    let agents = known.get(pkg)
    if (!agents) known.set(pkg, (agents = agentsOf(pkg)))
    for (const one of agents) {
      const key = `${release.package}/${one.agent.id}`
      if (!found.has(key)) found.set(key, { ...one, release })
    }
  }
  return [...found.values()].sort((a, b) => a.release.package.localeCompare(b.release.package, 'en') || a.agent.title.localeCompare(b.agent.title, 'en') || (a.agent.id < b.agent.id ? -1 : 1))
}
