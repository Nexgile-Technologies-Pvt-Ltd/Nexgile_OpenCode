/** Steps that plan their own work (docs/agents/plans.md): what would make every run of them fail, or do something else than it says. */
import { type Agent, filePath, type PlanStep, type ProblemPath, toolOf, useOf } from '../schema/index.ts'
import { type Add, HERE, listed } from './finding.ts'
import type { Known } from './known.ts'

export function checkPlans(known: Known, add: Add): void {
  for (const workflow of Object.values(known.pkg.workflows)) {
    const file = filePath('workflows', workflow.id)
    for (const { step, path } of known.stepsOf(workflow)) {
      const agent = step.kind === 'plan' ? known.agent(step.agent) : undefined
      if (step.kind === 'plan' && agent) checkPlan(known, step, agent, file, path, add)
    }
  }
}

function checkPlan(known: Known, step: PlanStep, agent: Agent, file: string, path: ProblemPath, add: Add): void {
  const ofAgent = filePath('agents', agent.id)
  if (agent.team) {
    add({
      code: 'PLANS_WITH_HELPERS', file, path: [...path, 'agent'],
      message: `The step "${step.id}" lets the agent "${agent.id}" plan its own work, and it has helpers in "team". A plan gives the work to copies of this agent, and nobody would ask the helpers.`,
      fix: `Take "team" out of ${ofAgent}. Or let the agent work in a step of the kind "agent" ${HERE}: then it asks its helpers.`,
    })
  }
  step.tools?.forEach((tool, index) => {
    if (agent.tools.includes(tool)) return
    add({
      code: 'PLAN_TOOL_UNKNOWN', file, path: [...path, 'tools', index],
      message: `The workers of the step "${step.id}" would use "${tool}", which the agent "${agent.id}" may not use. A worker never does more than its agent.`,
      fix: agent.tools.length === 0 ? `Write "${tool}" into "tools" of ${ofAgent}, or take it out ${HERE}.` : `Name some of these ${HERE}: ${listed(agent.tools, 8)}. Or write "${tool}" into "tools" of ${ofAgent}.`,
    })
  })
  const index = (step.tools ?? agent.tools).findIndex((tool) => toolOf(tool).kind === 'read' && decides(known, toolOf(tool).id))
  if (index < 0) return
  const tool = (step.tools ?? agent.tools)[index]!
  add({
    code: 'PLAN_DECIDES_BY_DOCUMENTS', file, path: step.tools ? [...path, 'tools', index] : [...path, 'agent'],
    message: `The workers of the step "${step.id}" would search with "${tool}", which reads documents for a decision ("use: decide"). Only the answer of one agent is held to such documents, and here each worker hands on what it has understood.`,
    fix: `Let a step of the kind "agent" after this one decide with "${tool}", and ${step.tools ? `take it out ${HERE}` : `name in "tools" ${HERE} what the workers use`}. Or let the read say "use: explain", when a person reads the result.`,
  })
}

function decides(known: Known, id: string): boolean {
  const read = known.read(id)
  return read !== undefined && useOf(read) === 'decide'
}
