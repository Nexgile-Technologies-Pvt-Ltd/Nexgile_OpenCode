/**
 * An agent that agents of other packages ask (docs/agents/other-packages.md). It works in a run of its own, on the release of its own package,
 * so that its rights, its approvals, its content rules and its record are those of its package. A run needs a workflow, and this is it: one
 * step, the agent. It stands in no file. Whoever loads a release for the Runtime adds it, and the digest of the package stays what it was.
 */
import type { Agent, AgentPackage, Workflow } from '../schema/index.ts'

/** No id of a file has a ":", so no workflow of a package can have such a name. */
const PREFIX = 'ask:'
export const ASKED_STEP = 'answer'
/** It may wait for a person as long as an approval may: 366 days, and as long again for the stand-in. The agent's own time is its `timeout`. */
const LONGEST = '800d'

export const askedWorkflowId = (agent: string): string => `${PREFIX}${agent}`
/** The agent of such a workflow, or null for every other one. */
export const askedAgentOf = (workflow: string): string | null => (workflow.startsWith(PREFIX) ? workflow.slice(PREFIX.length) : null)

type AskedAgent = Agent & { open_to: string[]; input: NonNullable<Agent['input']> }
const isAsked = (agent: Agent): agent is AskedAgent => agent.open_to !== undefined && agent.input !== undefined

function workflowFor({ id, title, description, input, chat, open_to }: AskedAgent, timeZone: string): Workflow {
  return {
    id: askedWorkflowId(id),
    title,
    ...(description !== undefined && { description }),
    time_zone: chat?.time_zone ?? timeZone,
    // it is a run in the case of whoever asks
    case: { key: '${run.id}' },
    triggers: [],
    input,
    steps: [{ id: ASKED_STEP, title, kind: 'agent', agent: id, with: Object.fromEntries(Object.keys(input.properties).map((field) => [field, `\${input.${field}}`])) }],
    output: { [ASKED_STEP]: `\${steps.${ASKED_STEP}.output}` },
    deadline: LONGEST,
    open_to,
  }
}

/** The package with a workflow for each agent that others may ask. The same object when there is none. */
export function withAsked(pkg: AgentPackage): AgentPackage {
  // a release that stands in for another one in a test has flows of its own in this place
  const agents = Object.values(pkg.agents).filter(isAsked).filter(({ id }) => !Object.hasOwn(pkg.workflows, askedWorkflowId(id)))
  if (agents.length === 0) return pkg
  const timeZone = Object.values(pkg.workflows)[0]?.time_zone ?? 'UTC'
  return { ...pkg, workflows: { ...pkg.workflows, ...Object.fromEntries(agents.map((agent) => [askedWorkflowId(agent.id), workflowFor(agent, timeZone)])) } }
}
