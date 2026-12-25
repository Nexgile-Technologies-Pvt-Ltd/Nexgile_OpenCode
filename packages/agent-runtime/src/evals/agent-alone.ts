/** A test of one agent alone: the agent gets a workflow with nothing else in it, and the Runtime runs it as any other. */
import type { AgentPackage, PackageTest, Workflow } from '@nexgile/agent-spec/schema'
import type { Json, JsonObject } from '../contracts/index.ts'
import { CannotTest } from './check.ts'

const STEP = 'agent'

/** What to run for a test: the package, the id of the workflow, and what of its output the test means. */
export function runnableOf(pkg: AgentPackage, test: PackageTest): { pkg: AgentPackage; workflow: string; outputOf(output: Json): Json } {
  if (test.workflow !== undefined) {
    if (!Object.hasOwn(pkg.workflows, test.workflow)) throw new CannotTest('bad_test', `The package has no workflow "${test.workflow}".`)
    return { pkg, workflow: test.workflow, outputOf: (output) => output }
  }
  const agent = Object.hasOwn(pkg.agents, test.agent!) ? pkg.agents[test.agent!]! : null
  if (!agent) throw new CannotTest('bad_test', `The package has no agent "${test.agent}".`)
  let id = `test-${agent.id}`
  while (Object.hasOwn(pkg.workflows, id)) id = `${id}-alone`
  const workflow: Workflow = {
    id,
    title: agent.title,
    time_zone: 'UTC',
    case: { key: '${run.id}' },
    triggers: [],
    input: agent.input ?? { type: 'object', properties: {} },
    steps: [{ id: STEP, title: agent.title, kind: 'agent', agent: agent.id, with: Object.fromEntries(Object.keys(test.input).map((field) => [field, `\${input.${field}}`])) }],
    output: { answer: `\${steps.${STEP}.output}` },
    deadline: '1d',
  }
  return { pkg: { ...pkg, workflows: { ...pkg.workflows, [id]: workflow } }, workflow: id, outputOf: (output) => (output as JsonObject | null)?.answer ?? null }
}
