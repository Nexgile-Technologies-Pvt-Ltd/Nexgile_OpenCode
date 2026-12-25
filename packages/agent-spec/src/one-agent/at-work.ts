/** Who works on a case of a workflow. */
import { type Agent, type AgentPackage, listsInside, type Step, walkSteps, type Workflow } from '../schema/index.ts'

type Parts = Pick<AgentPackage, 'agents' | 'workflows'>

/** The workflow itself, and those that its steps start, each of them once. A workflow that the package does not have is left out. */
export function workflowsOf(pkg: Parts, id: string, found: Workflow[] = []): Workflow[] {
  const workflow = Object.hasOwn(pkg.workflows, id) ? pkg.workflows[id]! : undefined
  if (!workflow || found.includes(workflow)) return found
  found.push(workflow)
  walkSteps(workflow, (step) => {
    if (step.kind === 'workflow') workflowsOf(pkg, step.workflow, found)
  })
  return found
}

/** The agents that the steps of these workflows name, without their helpers. */
export function agentsOfSteps(pkg: Parts, workflows: readonly Workflow[]): Agent[] {
  const found = new Set<Agent>()
  for (const workflow of workflows) {
    walkSteps(workflow, (step) => {
      if (step.kind === 'agent' && Object.hasOwn(pkg.agents, step.agent)) found.add(pkg.agents[step.agent]!)
    })
  }
  return [...found]
}

export const helpersOf = (pkg: Pick<AgentPackage, 'agents'>, { team }: Agent): Agent[] => (team?.helpers ?? []).flatMap(({ agent }) => (Object.hasOwn(pkg.agents, agent) ? [pkg.agents[agent]!] : []))

/** The ids of all agents that can work on one case of this workflow, helpers too. */
export const agentsAtWork = (pkg: Parts, workflow: string): string[] => [...new Set(agentsOfSteps(pkg, workflowsOf(pkg, workflow)).flatMap((agent) => [agent, ...helpersOf(pkg, agent)]).map(({ id }) => id))]

/** Whether a step `each` gives its items to agents, which then work side by side. */
const hasAgentForEach = (steps: readonly Step[], inside = false): boolean =>
  steps.some((step) => (inside && step.kind === 'agent') || listsInside(step).some((list) => hasAgentForEach(list.steps, inside || step.kind === 'each')))

/** The workflows in which more than one agent works on a case: different ones, or the same one for many items. */
export const teamsOf = (pkg: Parts): string[] => Object.keys(pkg.workflows).filter((id) => agentsAtWork(pkg, id).length > 1 || workflowsOf(pkg, id).some(({ steps }) => hasAgentForEach(steps)))
