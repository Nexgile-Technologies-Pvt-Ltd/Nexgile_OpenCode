/**
 * Pinned answers of a try (FLW-10): what a step has given once, or what a system has said once, stands there in the next try too, without a
 * model, a system or a person being asked. They come with the order of a try and with nothing else: no package has a place for them, so no
 * release can bring one along.
 *
 * A step is named as a try names it (`TryStep.key`), without how often it was done again: `pay>check/2` is the second round of the step `check` in
 * the workflow that the step `pay` starts. Of a system, a read of the package is pinned, whatever is asked with it and whoever asks.
 *
 * What changes something has no pin: an action, and what a workflow remembers for its next run. In a try too, they go their whole way, with their
 * approvals and their limits.
 */
import { z } from 'zod'
import { checkData, type DataProblem } from '../schema/data-check.ts'
import type { DataSchema } from '../schema/data.ts'
import { formShape } from '../schema/forms.ts'
import type { AgentPackage } from '../schema/package.ts'
import { useOf } from '../schema/reads.ts'
import type { StepKind } from '../schema/step-kinds.ts'
import { ID_PATTERN } from '../schema/text.ts'
import { outputOfClassify, outputOfImprove } from '../scores/output.ts'
import type { Json } from '../schema/values.ts'
import { type Step, walkSteps, type Workflow } from '../schema/workflows.ts'
import { takeFilesOut } from './files.ts'

export const PIN_LIMITS = {
  /** Of one try. */
  count: 50,
  /** One answer, as JSON: a try tells a longer one only as its beginning. */
  bytes: 100 * 1024,
  /** All of one try. */
  allBytes: 1024 * 1024,
} as const

export const TryPins = z.object({
  steps: z.array(z.object({ step: z.string().min(1).max(2_000), output: z.json() })).max(PIN_LIMITS.count),
  reads: z.array(z.object({ read: z.string().max(100).regex(ID_PATTERN), output: z.json() })).max(PIN_LIMITS.count),
})
export type TryPins = z.infer<typeof TryPins>

/** The steps that give something and change nothing. */
const GIVES: ReadonlySet<StepKind> = new Set<StepKind>(['agent', 'read', 'rule', 'ask', 'each', 'repeat', 'wait', 'data', 'script', 'code', 'classify', 'rank', 'improve', 'workflow'])
export const mayBePinned = (step: Pick<Step, 'kind'> & { event?: string }): boolean => GIVES.has(step.kind) && (step.kind !== 'wait' || step.event !== undefined)

/** A key of a try without how often its steps were done again: a pin holds for each time. */
export const placeOfKey = (key: string): string => key.split('>').map((one) => one.replace(/\/back-\d+$/, '')).join('>')

/** The step behind a place in a workflow, through the workflows that its steps start. Null: there is none. */
export function stepAtPlace(workflows: AgentPackage['workflows'], workflow: string, place: string): Step | null {
  let inside: string | null = workflow
  let step: Step | null = null
  for (const part of place.split('>')) {
    if (inside === null || !Object.hasOwn(workflows, inside)) return null
    const [id, ...rounds] = part.split('/')
    const found = stepIn(workflows[inside]!, id!)
    if (!found || found.loops !== rounds.length || rounds.some((round) => !/^\d+$/.test(round))) return null
    step = found.step
    inside = step.kind === 'workflow' ? step.workflow : null
  }
  return step
}

/** A step and how many loops stand around it. What is done after a failure of a loop stands beside its rounds. */
function stepIn(workflow: Workflow, id: string): { step: Step; loops: number } | null {
  const found: Array<{ step: Step; loops: number }> = []
  walkSteps(workflow, (step, path) => {
    if (step.id !== id) return
    let loops = 0
    let here: unknown = workflow
    for (const part of path) {
      const { kind } = here as Partial<Step>
      if (part === 'steps' && (kind === 'each' || kind === 'repeat')) loops++
      here = (here as Record<string | number, unknown>)[part]
    }
    found.push({ step, loops })
  })
  return found[0] ?? null
}

/** The shape that the package says for what a step gives. Null: it says none, because the steps inside of it make it. */
export function shapeOfAnswer(pkg: Pick<AgentPackage, 'agents' | 'reads' | 'rules'>, step: Step): DataSchema | null {
  switch (step.kind) {
    case 'agent':
      return pkg.agents[step.agent]?.output ?? null
    case 'read':
      return pkg.reads[step.read]?.output ?? null
    case 'rule':
      return pkg.rules[step.rule]?.output ?? null
    case 'ask':
      return formShape(step.form)
    case 'script':
    case 'code':
      return step.output
    case 'wait':
      return step.output ?? null
    case 'classify':
      return outputOfClassify(step)
    case 'improve': {
      const agent = pkg.agents[step.agent]
      return agent ? outputOfImprove(step, agent) : null
    }
    default:
      return null
  }
}

/**
 * Why an answer cannot be pinned in this draft. `gone`: it has no such step or read. `changes`: it changes something. `documents`: a read of
 * documents, whose sources stand beside its answer. `file`: a file is in it, and it belongs to the case that brought it. `shape`: the draft says
 * another shape by now.
 */
export type PinProblem = { why: 'gone' | 'changes' | 'documents' | 'file' } | { why: 'shape'; problems: DataProblem[] }

/** `workflow`: in which the try begins. Null: it begins with one agent or one step alone, where no pin of a step holds. */
export function problemOfPin(pkg: Pick<AgentPackage, 'workflows' | 'agents' | 'reads' | 'rules'>, workflow: string | null, pin: TryPins['steps'][number] | TryPins['reads'][number]): PinProblem | null {
  if ('read' in pin) {
    const read = Object.hasOwn(pkg.reads, pin.read) ? pkg.reads[pin.read]! : null
    if (!read) return { why: 'gone' }
    return useOf(read) === null ? problemOfAnswer(read.output, pin.output) : { why: 'documents' }
  }
  const step = workflow === null ? null : stepAtPlace(pkg.workflows, workflow, pin.step)
  if (!step) return { why: 'gone' }
  return mayBePinned(step) ? problemOfAnswer(shapeOfAnswer(pkg, step), pin.output) : { why: 'changes' }
}

function problemOfAnswer(shape: DataSchema | null, output: Json): PinProblem | null {
  if (shape === null) return null
  if (takeFilesOut(shape, output).files.some(({ file }) => file !== null)) return { why: 'file' }
  const problems = checkData(shape, output)
  return problems.length > 0 ? { why: 'shape', problems } : null
}
