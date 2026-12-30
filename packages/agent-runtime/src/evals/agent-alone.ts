/**
 * A test of one part alone: an agent, a rule or an action gets a workflow with nothing else in it, and the Runtime runs it as any other. So
 * an action goes through the same gateway, with its approval, its limit and its key.
 */
import { chatWorkflowId } from '@nexgile/agent-spec/chats'
import { type AgentPackage, type ObjectData, type PackageTest, type Step, testedBy, withoutLimits, withoutPerson, type Workflow } from '@nexgile/agent-spec/schema'
import type { Json, JsonObject } from '../contracts/index.ts'
import { CannotTest } from './check.ts'

const NOTHING: ObjectData = { type: 'object', properties: {} }

/** What to run for a test: the package, the id of the workflow, and what of its output the test means. */
export function runnableOf(pkg: AgentPackage, test: PackageTest): { pkg: AgentPackage; workflow: string; outputOf(output: Json): Json } {
  const { kind, id: tested } = testedBy(test)
  const files = { workflow: pkg.workflows, agent: pkg.agents, rule: pkg.rules, action: pkg.actions }[kind]
  if (!Object.hasOwn(files, tested)) throw new CannotTest('bad_test', `The package has no ${kind} "${tested}".`)
  // people talk with it as they do in an area: the Runtime has the workflow of a conversation itself
  if (test.talk) return { pkg, workflow: chatWorkflowId(tested), outputOf: (output) => output }
  if (kind === 'workflow') return { pkg, workflow: tested, outputOf: (output) => output }

  const { title, input, hasOutput } = partOf(pkg, kind, tested)
  // the step has the name of its kind, so that a test can answer for it
  const base = { id: kind, title, with: Object.fromEntries(Object.keys(input.properties).map((field) => [field, `\${input.${field}}`])) }
  const step: Step = kind === 'agent' ? { ...base, kind, agent: tested } : kind === 'rule' ? { ...base, kind, rule: tested } : { ...base, kind, action: tested, on_failure: 'stop' }
  let id = `test-${tested}`.slice(0, LONGEST_ID)
  while (Object.hasOwn(pkg.workflows, id)) id = `${id.slice(0, LONGEST_ID - 6)}-alone`
  const workflow: Workflow = {
    id,
    title,
    time_zone: 'UTC',
    case: { key: '${run.id}' },
    triggers: [],
    input,
    steps: [step],
    ...(hasOutput && { output: { answer: `\${steps.${kind}.output}` } }),
    deadline: LONGEST_RUN,
  }
  // the policies of the package say which of its workflows may do the action, and none of them can know this one. What they forbid stays forbidden
  const policies = kind === 'action' ? { ...pkg.policies, [id]: `${pkg.policies[id] ?? ''}\npermit (principal == Workflow::"${id}", action == Action::"${tested}", resource);\n` } : pkg.policies
  return { pkg: { ...pkg, policies, workflows: { ...pkg.workflows, [id]: workflow } }, workflow: id, outputOf: (output) => (output as JsonObject | null)?.answer ?? null }
}

const LONGEST_ID = 64
/** An approval that nobody gives may take twice its deadline, and that is up to 366 days. The time of a test does not wait for it. */
const LONGEST_RUN = '800d'

function partOf(pkg: AgentPackage, kind: 'agent' | 'rule' | 'action', id: string): { title: string; input: ObjectData; hasOutput: boolean } {
  if (kind === 'agent') {
    const agent = pkg.agents[id]!
    return { title: agent.title, input: agent.input ?? NOTHING, hasOutput: true }
  }
  const entry = kind === 'rule' ? pkg.rules[id]! : pkg.actions[id]!
  // the step itself has to refuse a wrong input. For whom the test runs is written in by the Runtime, as for every action
  return { title: entry.title, input: withoutLimits(withoutPerson(entry.input)), hasOutput: entry.output !== undefined }
}
