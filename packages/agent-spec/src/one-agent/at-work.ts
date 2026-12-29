/** Who works on a case of a workflow. */
import { type Agent, agentOfStep, type AgentPackage, listsInside, type Step, walkSteps, type Workflow, workflowsOf, agentsOfTeam } from '../schema/index.ts'

type Parts = Pick<AgentPackage, 'agents' | 'workflows'>

/** The agents that the steps of these workflows name, without their helpers. */
export function agentsOfSteps(pkg: Parts, workflows: Iterable<Workflow>): Agent[] {
  const found = new Set<Agent>()
  for (const workflow of workflows) {
    walkSteps(workflow, (step) => {
      const agent = agentOfStep(step)
      if (agent !== null && Object.hasOwn(pkg.agents, agent)) found.add(pkg.agents[agent]!)
    })
  }
  return [...found]
}

/** The helpers of an agent, and theirs. */
export const helpersOf = (pkg: Pick<AgentPackage, 'agents'>, { id }: Pick<Agent, 'id'>): Agent[] => agentsOfTeam(pkg.agents, id).slice(1).map((one) => pkg.agents[one]!)

/** The ids of all agents that can work on one case of this workflow, helpers too. */
export const agentsAtWork = (pkg: Parts, workflow: string): string[] => [...new Set(agentsOfSteps(pkg, workflowsOf(pkg.workflows, workflow).values()).flatMap((agent) => [agent, ...helpersOf(pkg, agent)]).map(({ id }) => id))]

/** Whether a step `each` gives its items to agents, which then work side by side. */
const hasAgentForEach = (steps: readonly Step[], inside = false): boolean =>
  steps.some((step) => (inside && agentOfStep(step) !== null) || listsInside(step).some((list) => hasAgentForEach(list.steps, inside || step.kind === 'each')))

/** The workflows in which more than one agent works on a case: different ones, or the same one for many items. */
export const teamsOf = (pkg: Parts): string[] => Object.keys(pkg.workflows).filter((id) => agentsAtWork(pkg, id).length > 1 || [...workflowsOf(pkg.workflows, id).values()].some(({ steps }) => hasAgentForEach(steps)))
