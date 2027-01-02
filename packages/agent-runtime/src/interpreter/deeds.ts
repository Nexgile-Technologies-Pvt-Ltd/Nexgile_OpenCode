/**
 * What was done around a step, for an agent whose answer has to be true about it (docs/agents/sources-of-answers.md#what-was-done): the actions of the case or of
 * the conversation, what other steps of the workflow have done, and what comes after this step. A letter says "we have refunded you", and the
 * step behind it does it.
 */
import { evaluateValue } from '@nexgile/agent-spec/expr'
import { listsInside, type Step, walkSteps } from '@nexgile/agent-spec/schema'
import type { AgentStepRequest } from '../agent-step/index.ts'
import { inputInShort } from '../agent-step/older-messages.ts'
import type { Deed } from '../claims/index.ts'
import type { Json, JsonObject } from '../contracts/index.ts'
import type { DeedRef } from '../deeds/index.ts'
import type { ChatTurn } from './chat-turn.ts'
import type { Frame, Stretch, Work } from './work.ts'
import type { WorkflowRun } from './workflow-run.ts'

/** What only reads, works something out or puts steps in order is nothing that somebody can say they have done for a reader. The actions stand in the table. */
const DOES: ReadonlySet<Step['kind']> = new Set<Step['kind']>(['action', 'ask', 'write-file', 'workflow', 'plan', 'computer', 'workbench', 'remember', 'keep-in-knowledge'])

/** The request with what was done around it, when the agent or one of its helpers needs to know it. */
export async function withDeeds(run: WorkflowRun, { step, frame }: Pick<Work, 'step' | 'frame'>, request: AgentStepRequest, turn: ChatTurn | null = null): Promise<AgentStepRequest> {
  const acts = turn ? [] : actsOf(run)
  if (!needsDeeds(request)) return acts.length === 0 ? request : { ...request, acts }
  const { scope, services: { deeds }, checked: { pkg } } = run
  const refs = deeds ? ((await run.durable(`${request.key}@done`, async () => (await deeds.list(scope, turn ?? undefined)) as unknown as Json)) as unknown as DeedRef[]) : []
  const acted = deeds && refs.length > 0 ? await deeds.words(scope.areaId, refs) : []
  const actions = acted.map(({ action, ...one }): Deed => ({ title: pkg.actions[action]?.title ?? action, ...one }))
  return { ...request, ...(acts.length > 0 && { acts }), done: [...(turn ? [] : doneBefore(frame.stretch, frame)), ...actions, ...(turn ? [] : comesAfter(step.id, frame, (later) => givenTo(later, step.id, run, frame)))] }
}

/** What the workflow does by itself, each action as `id title`: a letter says "we have refunded you", and the step behind it does it. */
function actsOf({ start, checked: { pkg } }: WorkflowRun): string[] {
  const workflow = Object.hasOwn(pkg.workflows, start.workflow) ? pkg.workflows[start.workflow] : undefined
  const ids = new Set<string>()
  if (workflow) walkSteps(workflow, (step) => void (step.kind === 'action' && ids.add(step.action)))
  return [...ids].map((id) => `${id} ${pkg.actions[id]?.title ?? ''}`)
}

const needsDeeds = ({ agent: { sources, team } }: AgentStepRequest): boolean => sources?.deeds !== undefined || team?.helpers.some(({ needsDeeds }) => needsDeeds) === true

/** Steps of this workflow that are over, without its actions. */
function doneBefore({ steps, outer }: Stretch, frame: Frame): Deed[] {
  const walk = (list: readonly Step[]): Deed[] => list.flatMap((step) => {
    const result = Object.hasOwn(frame.steps, step.id) ? frame.steps[step.id]! : undefined
    const own = step.kind !== 'action' && DOES.has(step.kind) && result && 'output' in result ? [{ ...ofStep(step), when: 'earlier' as const, state: 'done' as const, with: null, said: inShort(result.output as Json) }] : []
    return [...own, ...listsInside(step).flatMap(({ steps: inside }) => walk(inside))]
  })
  return [...(outer ? doneBefore(outer.stretch, frame) : []), ...walk(steps)]
}

/** What a later step is done with, as far as anybody knows it now. */
type Given = (step: Step) => JsonObject

/** Every value of its `with` that can be read already, and the others as the file says them: "text: text of this answer". `id`: the step that answers. */
function givenTo(step: Step, id: string, run: WorkflowRun, frame: Frame): JsonObject {
  const part = run.checked.partOf('value', step, 'with')
  if (!('with' in step) || !step.with || part?.checked.kind !== 'object') return {}
  const written = step.with as JsonObject
  const values = run.values(frame)
  return Object.fromEntries(part.checked.fields.map(([name, checked]) => {
    const now = evaluateValue(checked, values)
    return [name, now.ok ? now.value : ofThisAnswer(written[name] ?? null, id)]
  }))
}

/** `${steps.write.output.amount}` is the field `amount` of the text that the model has before it. */
const ofThisAnswer = (value: Json, id: string): Json =>
  typeof value === 'string'
    ? value.replace(/\$\{\s*steps\.([\w-]+)\.output(?:\.([\w.-]+))?\s*\}/gu, (all, step: string, field?: string) => (step !== id ? all : field ? `${field} of this answer` : 'this answer'))
    : Array.isArray(value) ? value.map((one) => ofThisAnswer(one, id)) : value !== null && typeof value === 'object' ? Object.fromEntries(Object.entries(value).map(([name, one]) => [name, ofThisAnswer(one, id)])) : value

/** What the workflow does when this step is over, as far as its file says it. In another run that has started this one, nobody looks. */
function comesAfter(id: string, frame: Frame, given: Given): Deed[] {
  const found: Deed[] = []
  for (let [at, stretch] = [id, frame.stretch as Stretch | undefined]; stretch; [at, stretch] = [stretch.outer?.holder ?? '', stretch.outer?.stretch]) found.push(...after(stretch.steps, at, frame, given) ?? [])
  return found
}

/** Null: the step is not in this list. */
function after(steps: readonly Step[], id: string, frame: Frame, given: Given): Deed[] | null {
  const at = steps.findIndex((step) => step.id === id || listsInside(step).some(({ steps: inside }) => after(inside, id, frame, given) !== null))
  if (at < 0) return null
  const inside = steps[at]!.id === id ? [] : listsInside(steps[at]!).flatMap(({ steps: list }) => after(list, id, frame, given) ?? [])
  const rest = steps.filter((step, index) => index !== at && !Object.hasOwn(frame.steps, step.id))
  let isSure = true
  return [...inside, ...rest.flatMap((step) => {
    const deeds = ofLater(step, isSure, [], given)
    // behind a step that can end the run, nothing is sure
    if (canEnd(step)) isSure = false
    return deeds
  })]
}

function ofLater(step: Step, isSure: boolean, when: readonly string[], given: Given): Deed[] {
  const conditions = 'when' in step && step.when !== undefined ? [...when, step.when] : when
  const sure = isSure && conditions.length === 0
  const own = DOES.has(step.kind) ? [{ ...ofStep(step), when: 'after' as const, state: sure ? ('comes' as const) : ('may_come' as const), with: inShort({ ...(conditions.length > 0 && { 'only when': conditions.join(' and ') }), ...given(step) }), said: null }] : []
  if (step.kind === 'choose') {
    const others = step.otherwise ? step.otherwise.steps.flatMap((one) => ofLater(one, false, conditions, given)) : []
    return [...step.branches.flatMap((branch) => branch.steps.flatMap((one) => ofLater(one, false, [...conditions, branch.when], given))), ...others]
  }
  if (step.kind === 'parallel') return step.branches.flatMap((branch) => branch.steps.flatMap((one) => ofLater(one, isSure, conditions, given)))
  // a list can be empty
  if (step.kind === 'each' || step.kind === 'repeat') return step.steps.flatMap((one) => ofLater(one, isSure && step.kind === 'repeat', conditions, given))
  return own
}

const canEnd = (step: Step): boolean => step.kind === 'end' || listsInside(step).some(({ steps, path }) => path[0] !== 'on_failure' && steps.some(canEnd))
const ofStep = (step: Step): Pick<Deed, 'title' | 'tool' | 'receipt'> => ({ title: step.kind === 'ask' ? `A person is asked: ${step.title}` : step.title, tool: step.kind === 'action' ? `action:${step.action}` : null, receipt: null })
const inShort = (value: Json): string | null => (value === null ? null : typeof value === 'object' ? inputInShort(value) : String(value))
