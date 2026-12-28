/**
 * What a page needs to draw a run on the picture of its workflow (#2048): the steps as the package has them, one inside the other, in the
 * words of its file. What the steps do, such as their prompts and expressions, is left out: whoever sees a run sees the names of its steps
 * already, and no more is needed for the picture.
 */
import type { AgentPackage, Step } from '@nexgile/agent-spec/schema'
import { z } from 'zod'

/** A step as its file has it, with `uses`: the id of the agent, the read, the rule, the action, the function or the workflow that it uses. */
export const PictureOfWorkflow = z.object({
  id: z.string(),
  title: z.string(),
  /** Steps in the form of the package format, with `id`, `title`, `kind`, `uses`, `after`, `when`, `branches`, `otherwise`, `steps` and `on_failure`. */
  steps: z.array(z.looseObject({ id: z.string(), title: z.string(), kind: z.string() })),
  on_failure: z.looseObject({ steps: z.array(z.looseObject({ id: z.string() })) }).optional(),
})
export type PictureOfWorkflow = z.infer<typeof PictureOfWorkflow>

const USED: Partial<Record<Step['kind'], string>> = { agent: 'agent', read: 'read', rule: 'rule', action: 'action', code: 'function', workflow: 'workflow' }

/** `seesRules`: whoever has only a role that a package names reads no condition of it. Null: the package has no such workflow any more. */
export function pictureOfWorkflow({ workflows }: Pick<AgentPackage, 'workflows'>, id: string, seesRules: boolean): PictureOfWorkflow | null {
  const found = Object.hasOwn(workflows, id) ? workflows[id]! : null
  const when = (condition: string | undefined) => (condition !== undefined && seesRules ? { when: condition } : {})
  const afterFailure = (then: unknown) => (typeof then === 'object' && then !== null && 'steps' in then ? { on_failure: { ...then, steps: (then.steps as Step[]).map(shown) } } : {})
  function shown(step: Step): { id: string; title: string; kind: string } {
    const used = USED[step.kind]
    return {
      id: step.id, title: step.title, kind: step.kind,
      ...(used && { uses: String(step[used as keyof Step]) }),
      ...(step.after && { after: step.after }),
      ...when(step.when),
      ...((step.kind === 'choose' || step.kind === 'parallel') && { branches: step.branches.map((branch) => ({ id: branch.id, title: branch.title, ...('when' in branch && when(branch.when)), steps: branch.steps.map(shown) })) }),
      ...(step.kind === 'choose' && step.otherwise && { otherwise: { ...(step.otherwise.title !== undefined && { title: step.otherwise.title }), steps: step.otherwise.steps.map(shown) } }),
      ...((step.kind === 'each' || step.kind === 'repeat') && { steps: step.steps.map(shown) }),
      ...('on_failure' in step && afterFailure(step.on_failure)),
    }
  }
  return found && { id: found.id, title: found.title, steps: found.steps.map(shown), ...(afterFailure(found.on_failure) as Pick<PictureOfWorkflow, 'on_failure'>) }
}
