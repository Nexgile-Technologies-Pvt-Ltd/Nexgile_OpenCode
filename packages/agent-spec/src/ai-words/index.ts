/**
 * Which values of a workflow hold words that a model has written. A file, an email or a message that carries them says so for programs (Article 50(2) of
 * the EU AI Act, docs/agents/written-by-ai.md).
 *
 * It is read from the package: a step that only hands on or calculates is followed back to where its values come from. What a system answers, what a
 * person types and what a rule decides is not written by a model, also where a model was asked before.
 */
import { checkExpression, checkValue, type CheckedExpression, type CheckedValue, evaluate, type ExprReference, type ExprValues } from '../expr/index.ts'
import { type DataResult, type Json, listsInside, type Step, type StepKind, type Workflow } from '../schema/index.ts'
import { holdsText, isMoreThanALine } from './length.ts'

export { holdsText, isMoreThanALine }

/** The kinds in which a model writes the output. `classify` gives the name of a class and `rank` an order, and the package has written both. */
const WRITE: ReadonlySet<StepKind> = new Set(['agent', 'improve', 'plan', 'computer', 'workbench'])

/** Whether a value or an expression that stands in this step holds words of a model. */
export interface AiWords {
  value(step: Step, value: Json): boolean
  expression(step: Step, text: string): boolean
}

/** Whether the input of a run holds such words: in this field, or anywhere when none is named. */
export type AiInput = (field: string | undefined) => boolean

/** `workflows`: those of the package, for a step that starts one of them. `input`: left out, nothing in the input was written by a model. */
export function aiWordsIn(workflow: Workflow, workflows: Readonly<Record<string, Workflow>>, input: AiInput = () => false): AiWords {
  const { isIn, listsOf } = reader(workflow, { workflows, input, above: new Set([workflow.id]) })
  return {
    value: (step, value) => isIn(checkValue(value, NOTHING).references, listsOf(step.id), new Set()),
    expression: (step, text) => isIn(checkExpression(text, NOTHING).references, listsOf(step.id), new Set()),
  }
}

/**
 * Whether a text of a model that is longer than a line comes into a value. The words of the package around it do not count, and neither does a name that
 * a model has read. `values`: what the run has. `isFrom`: whether a model has written what this expression gives (`AiWords.expression`).
 */
export function holdsAiText(value: CheckedValue | CheckedExpression, values: ExprValues, isFrom: (text: string) => boolean): boolean {
  if ('expr' in value) {
    if (!isFrom(value.text)) return false
    const found = evaluate(value, values)
    return found.ok && holdsText(found.value)
  }
  switch (value.kind) {
    case 'fixed': return false
    case 'template': return value.template.parts.some((part) => typeof part !== 'string' && holdsAiText(part, values, isFrom))
    case 'list': return value.items.some((one) => holdsAiText(one, values, isFrom))
    case 'object': return value.fields.some(([, one]) => holdsAiText(one, values, isFrom))
  }
}

/** What stands there is found also where nobody says what it is. */
const NOTHING = { steps: {} }

interface Around {
  workflows: Readonly<Record<string, Workflow>>
  input: AiInput
  /** The workflows whose steps have started this one. */
  above: ReadonlySet<string>
}
/** What the steps `each` around a place go through, the nearest first. */
type Lists = readonly string[]

function reader(workflow: Workflow, { workflows, input, above }: Around) {
  const steps = new Map<string, { step: Step; lists: Lists }>()
  const kept = new Map<string, Array<{ value: Json; lists: Lists }>>()
  const walk = (list: readonly Step[], lists: Lists): void => {
    for (const step of list) {
      steps.set(step.id, { step, lists })
      if (step.kind === 'remember') kept.set(step.name, [...(kept.get(step.name) ?? []), ...[step.set, step.add, step.put].flatMap((value) => (value === undefined ? [] : [{ value, lists }]))])
      for (const inside of listsInside(step)) walk(inside.steps, step.kind === 'each' ? [step.items, ...lists] : lists)
    }
  }
  walk(workflow.steps, [])
  walk(workflow.on_failure?.steps ?? [], [])

  const isIn = (references: readonly ExprReference[], lists: Lists, seen: Set<string>): boolean =>
    references.some(({ reference }) => {
      switch (reference.root) {
        case 'steps': return ofStep(reference.step, reference.path[0], seen)
        case 'input': return input(reference.path[0])
        case 'item': return lists[0] !== undefined && inExpression(lists[0], lists.slice(1), seen)
        case 'kept': return ofKept(reference.name, seen)
        default: return false
      }
    })
  const inValue = (value: Json | undefined, lists: Lists, seen: Set<string>): boolean => value !== undefined && isIn(checkValue(value, NOTHING).references, lists, seen)
  const inExpression = (text: string, lists: Lists, seen: Set<string>): boolean => isIn(checkExpression(text, NOTHING).references, lists, seen)

  const isNew = (what: string, seen: Set<string>): boolean => seen.size !== seen.add(what).size
  /** A run before this one has kept it, with the same steps. */
  const ofKept = (name: string, seen: Set<string>): boolean => isNew(`kept ${name}`, seen) && (kept.get(name) ?? []).some(({ value, lists }) => inValue(value, lists, seen))

  function ofStep(id: string, field: string | undefined, seen: Set<string>): boolean {
    const found = steps.get(id)
    if (!found) return false
    const { step, lists } = found
    if (WRITE.has(step.kind)) return true
    if (!isNew(step.kind === 'data' ? `${id} ${field}` : id, seen)) return false
    switch (step.kind) {
      case 'data': {
        const named = field === undefined ? undefined : step.results[field]
        return (named === undefined ? Object.values(step.results) : [named]).some((result) => textsOf(result).some(({ text, of }) => inExpression(text, of === null ? lists : [of, ...lists], seen)))
      }
      // what a program makes out of a text is still this text
      case 'script':
      case 'code': return inValue(step.with, lists, seen)
      case 'protect': return inValue(step.value as Json, lists, seen)
      case 'rank': return inExpression(step.items, lists, seen)
      case 'remember': return ofKept(step.name, seen)
      case 'each': return inValue(step.output, [step.items, ...lists], seen)
      case 'repeat': return inValue(step.output, lists, seen)
      case 'workflow': {
        const child = step.package === undefined ? workflows[step.workflow] : undefined
        // what another package does stands in its own release. Most of them have agents, and nobody is told less than what can be true
        if (!child) return true
        if (child.output === undefined || above.has(child.id)) return false
        const inside = reader(child, { workflows, above: new Set([...above, child.id]), input: (name) => inValue(name === undefined ? step.with : step.with?.[name], lists, new Set(seen)) })
        return inside.inValue(field === undefined || child.output[field] === undefined ? child.output : child.output[field], [], new Set())
      }
      // what a system answers, and what a person says
      default: return false
    }
  }
  return { isIn, inValue, listsOf: (id: string): Lists => steps.get(id)?.lists ?? [] }
}

/** The expressions whose values a result has. `of`: the list whose items `${item}` is there. A file is no text of a model, and a condition is only looked at. */
function textsOf(result: DataResult): Array<{ text: string; of: string | null }> {
  if (typeof result === 'string') return [{ text: result, of: null }]
  if ('value' in result) return [{ text: result.value, of: null }]
  if ('each' in result) return Object.values(result.fields).map((text) => ({ text, of: result.each }))
  return []
}
