/**
 * What a run that ended in the middle has not done any more, of all that changes something outside: the actions of its workflow, and the agents and the workflows that may
 * act. It is read from the workflow as the release of the run has it, and from how far each step came.
 */
import { type AgentPackage, agentOfStep, listsInside, ownWorkflowOf, type Step, walkSteps, type Workflow, workflowsOf } from '@nexgile/agent-spec/schema'
import type { PlacesOfStep } from '@nexgile/agent-runtime/store'
import { z } from 'zod'

export const NotDone = z.object({
  step: z.string(),
  title: z.string(),
  kind: z.string(),
  /** The id of the action, the agent or the workflow that it uses. */
  uses: z.string(),
  /** `not_begun`. `partly`: it stands in a list, and was done for some of its items. `not_finished`: it had begun. `failed`: it was tried. */
  state: z.enum(['not_begun', 'partly', 'not_finished', 'failed']),
  /** It would not have come in every case: a condition decides it, and nobody knows what that would have said. */
  isPossible: z.boolean(),
  /** In a list whose length is known: how many items are left, and how many there are. */
  items: z.object({ left: z.int(), of: z.int() }).nullable(),
})
export type NotDone = z.infer<typeof NotDone>

/** One step that can change something, with the steps around it, the outermost first, and the branch of each `choose` in which it stands. */
interface Acting {
  step: Step
  uses: string
  around: Array<{ step: Step; branch: string | null }>
}

function usesOf(pack: AgentPackage, step: Step): string | null {
  const agent = agentOfStep(step)
  if (agent !== null) return pack.agents[agent]?.mode === 'act' ? agent : null
  if (step.kind === 'action') return step.action
  if (step.kind === 'workflow') return (step.package === undefined ? canAct(pack, step.workflow) : step.expects.changes === true) ? step.workflow : null
  return null
}

function canAct(pack: AgentPackage, id: string): boolean {
  let can = false
  // the workflows of this package that it starts are among these
  for (const workflow of workflowsOf(pack.workflows, id).values()) walkSteps(workflow, (step) => (can ||= ownWorkflowOf(step) === null && usesOf(pack, step) !== null))
  return can
}

/** What is done after a failure is no work that is missing: it is there for this end. */
function actingIn(pack: AgentPackage, { steps }: Pick<Workflow, 'steps'>): { acting: Acting[]; ends: string[] } {
  const acting: Acting[] = []
  const ends: string[] = []
  const walk = (list: readonly Step[], around: Acting['around'], afterFailure: boolean): void => {
    for (const step of list) {
      if (step.kind === 'end') ends.push(step.id)
      const uses = afterFailure ? null : usesOf(pack, step)
      if (uses !== null) acting.push({ step, uses, around })
      for (const { steps: inside, path } of listsInside(step)) {
        const branch = step.kind === 'choose' ? (path[0] === 'branches' ? step.branches[Number(path[1])]!.id : 'otherwise') : null
        if (path[0] === 'on_failure') walk(inside, around, true)
        else walk(inside, [...around, { step, branch }], afterFailure)
      }
    }
  }
  walk(steps, [], false)
  return { acting, ends }
}

/** The steps of which somebody has to know how far they came (`placesOfSteps`). */
export function stepsToAsk(pack: AgentPackage, workflow: Workflow): string[] {
  const { acting, ends } = actingIn(pack, workflow)
  return [...new Set([...ends, ...acting.flatMap(({ step, around }) => [step.id, ...around.map((one) => one.step.id)])])]
}

/** In the order of the workflow. Empty also when the run came to an `end`: then its workflow has decided that nothing more comes. */
export function notDone(pack: AgentPackage, workflow: Workflow, places: readonly PlacesOfStep[]): NotDone[] {
  const byStep = new Map(places.map((one) => [one.step, one]))
  const { acting, ends } = actingIn(pack, workflow)
  if (ends.some((id) => byStep.has(id))) return []
  return acting.flatMap(({ step, uses, around }): NotDone[] => {
    const own = byStep.get(step.id)
    const isOver = (id: string): boolean => (byStep.get(id)?.begun ?? 0) > 0 && byStep.get(id)!.begun === byStep.get(id)!.over
    const loops = around.filter((one) => one.step.kind === 'each' || one.step.kind === 'repeat')
    const isLast = (index: number): boolean => around.slice(0, index).every((one) => one.step.kind !== 'each' && one.step.kind !== 'repeat')
    // whatever stands around it is done, in all of its places: so is this, or it was not needed
    if (around.some((one, index) => isLast(index) && isOver(one.step.id))) return []
    // the other branch was taken
    if (around.some((one, index) => one.branch !== null && isLast(index) && byStep.has(one.step.id) && !byStep.get(one.step.id)!.branches.includes(one.branch))) return []
    const begun = own?.begun ?? 0
    const missing = begun - (own?.over ?? 0)
    const isPossible = (step.when !== undefined && (begun === 0 || loops.length > 0)) || around.some((one, index) => (one.branch !== null && !(isLast(index) && byStep.has(one.step.id))) || (one.step.when !== undefined && !byStep.has(one.step.id)))
    const say = (state: NotDone['state'], items: NotDone['items'] = null): NotDone[] => [{ step: step.id, title: step.title, kind: step.kind, uses, state, isPossible, items }]
    const list = loops.length === 1 && loops[0]!.step.kind === 'each' ? byStep.get(loops[0]!.step.id) : undefined
    if (list !== undefined && around.every(({ branch }) => branch === null)) {
      const left = list.items - (own?.over ?? 0)
      if (left <= 0) return []
      return say(begun === 0 ? 'not_begun' : 'partly', { left, of: list.items })
    }
    if (begun === 0) return say('not_begun')
    if (missing > 0) return say(loops.length > 0 && own!.over > 0 ? 'partly' : own!.failed === missing ? 'failed' : 'not_finished')
    // every place of it that has begun is done. In a list that is not over, there are others
    return loops.some((one) => one.step.kind === 'each') ? say('partly') : []
  })
}
