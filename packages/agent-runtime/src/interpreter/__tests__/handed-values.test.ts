/**
 * What the check of packages says about the values in a workflow is true: made-up workflows are run, and before a step uses a value, all that
 * the check knows at its place is compared with what the run has there.
 */
import { afterAll, beforeAll, describe, expect, mock, spyOn, test } from 'bun:test'
import { type CheckedExpression, type CheckedTemplate, type CheckedValue, evaluate, evaluateTemplate, evaluateValue, type ExprValues } from '@nexgile/agent-spec/expr'
import { checkPlace, type Place, placesOfWorkflow } from '@nexgile/agent-spec/places'
import { whyOther } from '@nexgile/agent-spec/testing'
import type { CheckedWorkflow, Part } from '../checked.ts'
import { WorkflowRun } from '../workflow-run.ts'
import { handingOn, outcomeOf } from './handed-values.ts'

interface Used {
  place: Place
  values: ExprValues
  part: Pick<Part, 'checked'>
}

let use: (used: Used) => void = () => {}
const known = new WeakMap<CheckedWorkflow, Map<unknown, Place>>()

/** The place in the file of a part that a run evaluates. */
function placeOf(checked: CheckedWorkflow, part: Used['part']): Place {
  let places = known.get(checked)
  if (!places) {
    const byPath = new Map(placesOfWorkflow(checked.workflow, checked.pkg).map(place => [place.path.join('.'), place]))
    places = new Map([...checked['parts']].map(([path, one]) => [one, byPath.get(path)!]))
    known.set(checked, places)
  }
  return places.get(part)!
}

beforeAll(() => {
  const { condition, text, value, expression } = WorkflowRun.prototype
  type Frame = Parameters<typeof text>[1]
  const look = (run: WorkflowRun, part: Used['part'] | null, frame: Frame) => part && use({ place: placeOf(run.checked, part), values: run['values'](frame), part })
  spyOn(WorkflowRun.prototype, 'condition').mockImplementation(function (this: WorkflowRun, key, step, frame, ...path) {
    look(this, this.checked.partOf('expression', step, ...path), frame)
    return condition.call(this, key, step, frame, ...path)
  })
  spyOn(WorkflowRun.prototype, 'expression').mockImplementation(function (this: WorkflowRun, step, frame, ...path) {
    look(this, this.checked.partOf('expression', step, ...path), frame)
    return expression.call(this, step, frame, ...path)
  })
  spyOn(WorkflowRun.prototype, 'text').mockImplementation(function (this: WorkflowRun, step, frame, ...path) {
    look(this, this.checked.partOf('template', step, ...path), frame)
    return text.call(this, step, frame, ...path)
  })
  spyOn(WorkflowRun.prototype, 'value').mockImplementation(function (this: WorkflowRun, part, frame, into) {
    look(this, part, frame)
    return value.call(this, part, frame, into)
  })
})
afterAll(() => {
  mock.restore()
})

/** What the check says at this place and the run has otherwise. */
function untrue({ place: { types }, values }: Used): string[] {
  const { input, item, steps = {}, optional, there } = types
  const one = (name: string, value: unknown, type: Parameters<typeof whyOther>[1], maybe = false) => {
    const why = value === undefined || value === null ? (maybe && !there?.has(`\${${name}}`) ? null : 'missing') : whyOther(value as Parameters<typeof whyOther>[0], type)
    return why === null ? [] : [`${name}: ${why}`]
  }
  return [
    ...(input ? one('input', values.input, input) : []),
    ...(item ? one('item', values.item, item, optional?.item) : []),
    ...Object.entries(steps).flatMap(([id, field]) => {
      const step = values.steps?.[id]
      return one(`steps.${id}.output`, step && 'output' in step ? step.output : undefined, field.type, field.optional)
    }),
  ]
}

/** Why this place stops the run although the check says nothing. */
function unsaid({ place, values, part: { checked } }: Used): string | null {
  const result = place.form === 'expression' ? evaluate(checked as CheckedExpression, values) : place.form === 'template' ? evaluateTemplate(checked as CheckedTemplate, values) : evaluateValue(checked as CheckedValue, values)
  if (result.ok || !(result.problem.code === 'missing' || /currency is missing/.test(result.problem.message))) return null
  return checkPlace(place).warnings.length > 0 ? null : result.problem.message
}

describe('300 made-up workflows that hand values on', () => {
  const count = { workflows: 0, places: 0, stops: 0 }
  test.each([0, 1, 2, 3, 4, 5])('the part %i: every value is there, and of the type that the check says', async part => {
    for (let seed = part * 50; seed < (part + 1) * 50; seed++) {
      const wrong: string[] = []
      use = used => {
        count.places++
        const why = [...untrue(used), unsaid(used) ?? []].flat()
        if (why.length > 0) wrong.push(`${used.place.path.join('.')}: ${why.join(', ')}`)
      }
      const pkg = handingOn(seed)
      count.workflows++
      for (const outside of [1, 2]) await outcomeOf(pkg, seed * 10 + outside)
      expect({ seed, wrong }).toEqual({ seed, wrong: [] })
    }
  }, 30_000)
  test('they were no toys', () => {
    expect(count.places).toBeGreaterThan(2_000)
  })
})
