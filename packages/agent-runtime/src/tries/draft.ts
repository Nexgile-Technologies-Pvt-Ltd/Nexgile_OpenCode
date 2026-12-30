/** The files of a draft as a run of a try sees them. */
import { type AgentPackage, type ObjectData, type Step, walkSteps, type Workflow } from '@nexgile/agent-spec/schema'
import { sha256 } from '../store/index.ts'

/**
 * What the runs of a draft name as their release. It is another digest than that of a release with the same files, so nothing that asks for
 * a release by its digest ever finds a draft.
 */
export const draftDigest = (packageDigest: string): string => sha256(`draft ${packageDigest}`)

const NOTHING: ObjectData = { type: 'object', properties: {} }
/** Each field of the input of the workflow, under its own name. The person of an action is written in by the Runtime, and nobody gives them. */
const given = (input: ObjectData): Record<string, string> =>
  Object.fromEntries(Object.entries(input.properties).flatMap(([field, one]) => ('from_person' in one ? [] : [[field, `\${input.${field}}`]])))

/** The workflow that has one step, this agent: a try of an agent alone. No id of a package has a colon. */
export const aloneId = (agentId: string): string => `agent:${agentId}`
/** Its step. */
export const ALONE_STEP = 'agent'
/** The workflow that has one step of another workflow: a try of a step with code. Its step has the name that it has there. */
export const aloneStepId = (workflow: string, step: string): string => `step:${workflow}:${step}`
/** The workflow that has one step, this read or this action. Its step has the word for which of both it is. */
export const aloneCallId = (kind: 'read' | 'action', id: string): string => `${kind}:${id}`
/**
 * An action that a person tries alone. They look at what came back, and nothing goes on with it, so the word of the system is enough. The check
 * that a package has for its action looks at its own business, and says nothing about a try with made-up values.
 */
export const isAloneAction = (workflow: string): boolean => workflow.startsWith('action:')

/**
 * Somebody tries a draft before its owners approve what is in it, so what nobody has approved yet counts as approved. What is outdated, and
 * what does not hold today, stays so. And each agent, each step with code, each read and each action can be started alone.
 */
export function asTried(pkg: AgentPackage): AgentPackage {
  const approved = <T extends { state: string }>(entries: Record<string, T>): Record<string, T> =>
    Object.fromEntries(Object.entries(entries).map(([id, entry]) => [id, entry.state === 'draft' || entry.state === 'tested' ? { ...entry, state: 'approved' } : entry]))
  const alone = (id: string, title: string, input: ObjectData, step: Step): [string, Workflow] =>
    [id, { id, title, time_zone: 'UTC', case: { key: '${run.id}' }, triggers: [], input, steps: [step], output: { answer: `\${steps.${step.id}.output}` }, deadline: '7d' }]
  const agents = Object.entries(pkg.agents).map(([id, { title, input = NOTHING }]) => alone(aloneId(id), title, input, { id: ALONE_STEP, title, kind: 'agent', agent: id, with: given(input) }))
  const scripts = Object.values(pkg.workflows).flatMap((workflow) => {
    const found: Array<[string, Workflow]> = []
    walkSteps(workflow, (step) => {
      if (step.kind !== 'script') return
      const { id, title, language, script, input = NOTHING, output, limits } = step
      // without what the workflow does after an error, and without another attempt: whoever tries it wants to see the error
      found.push(alone(aloneStepId(workflow.id, id), title, input, { id, title, kind: 'script', language, script, input, with: given(input), output, ...(limits && { limits }) }))
    })
    return found
  })
  const call = (kind: 'read' | 'action', { id, title, input }: { id: string; title: string; input: ObjectData }) => alone(aloneCallId(kind, id), title, input, { id: kind, title, ...(kind === 'read' ? { kind, read: id } : { kind, action: id }), with: given(input), on_failure: 'stop' } as Step)
  const calls = [...Object.values(pkg.reads).map((one) => call('read', one)), ...Object.values(pkg.actions).map((one) => call('action', one))]
  return {
    ...pkg,
    objects: approved(pkg.objects), links: approved(pkg.links), numbers: approved(pkg.numbers), reads: approved(pkg.reads), rules: approved(pkg.rules), actions: approved(pkg.actions),
    workflows: { ...pkg.workflows, ...Object.fromEntries([...agents, ...scripts, ...calls]) },
  }
}
