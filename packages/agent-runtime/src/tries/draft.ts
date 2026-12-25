/** The files of a draft as a run of a try sees them. */
import type { AgentPackage, ObjectData, Workflow } from '@nexgile/agent-spec/schema'
import { sha256 } from '../store/index.ts'

/**
 * What the runs of a draft name as their release. It is another digest than that of a release with the same files, so nothing that asks for
 * a release by its digest ever finds a draft.
 */
export const draftDigest = (packageDigest: string): string => sha256(`draft ${packageDigest}`)

const NOTHING: ObjectData = { type: 'object', properties: {} }

/** The workflow that has one step, this agent: a try of an agent alone. No id of a package has a colon. */
export const aloneId = (agentId: string): string => `agent:${agentId}`
/** Its step. */
export const ALONE_STEP = 'agent'

/**
 * Somebody tries a draft before its owners approve what is in it, so what nobody has approved yet counts as approved. What is outdated, and
 * what does not hold today, stays so. And each agent can be started alone.
 */
export function asTried(pkg: AgentPackage): AgentPackage {
  const approved = <T extends { state: string }>(entries: Record<string, T>): Record<string, T> =>
    Object.fromEntries(Object.entries(entries).map(([id, entry]) => [id, entry.state === 'draft' || entry.state === 'tested' ? { ...entry, state: 'approved' } : entry]))
  const alone = Object.keys(pkg.agents).map((id): [string, Workflow] => {
    const { title, input = NOTHING } = pkg.agents[id]!
    const workflow = aloneId(id)
    const step = { id: ALONE_STEP, title, kind: 'agent' as const, agent: id, with: Object.fromEntries(Object.keys(input.properties).map((field) => [field, `\${input.${field}}`])) }
    return [workflow, { id: workflow, title, time_zone: 'UTC', case: { key: '${run.id}' }, triggers: [], input, steps: [step], output: { answer: `\${steps.${ALONE_STEP}.output}` }, deadline: '7d' }]
  })
  return {
    ...pkg,
    objects: approved(pkg.objects), links: approved(pkg.links), reads: approved(pkg.reads), rules: approved(pkg.rules), actions: approved(pkg.actions),
    workflows: { ...pkg.workflows, ...Object.fromEntries(alone) },
  }
}
