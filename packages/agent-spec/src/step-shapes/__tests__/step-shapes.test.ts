/** What goes into a step and what it gives, for a form of the page and for the names of values: the same as the check of a package knows. */
import { describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import { typeOfData } from '@nexgile/agent-spec/expr'
import { readPackage } from '@nexgile/agent-spec/files'
import { placesOfWorkflow } from '@nexgile/agent-spec/places'
import { type AgentPackage, type ObjectData, type Step, STEP_KINDS, walkSteps } from '@nexgile/agent-spec/schema'
import { inputOfStep, outputOfStep } from '@nexgile/agent-spec/step-shapes'
import { filesOf } from '../../../scripts/check-folder.ts'

const read = readPackage(filesOf(join(import.meta.dir, '../../../fixtures/v1/everything')))
if (!read.ok) throw new Error('The example does not fit the schemas.')
const pkg = read.package.model as AgentPackage
const steps = Object.values(pkg.workflows).flatMap((workflow) => {
  const found: Step[] = []
  walkSteps(workflow, (step) => void found.push(step))
  return found
})
const kindsWhere = (of: (step: Step) => unknown) => STEP_KINDS.filter((kind) => steps.some((step) => step.kind === kind && of(step) !== null))

describe('the shapes of a step', () => {
  test('a step has a form for its input when the package names the fields of its `with`', () => {
    expect(kindsWhere((step) => inputOfStep(pkg, step))).toEqual(['agent', 'read', 'rule', 'action', 'script', 'improve', 'plan', 'computer', 'workbench', 'workflow'])
    for (const step of steps) {
      const form = inputOfStep(pkg, step)
      if (form && 'with' in step) expect(Object.keys(form.properties), step.id).toEqual(expect.arrayContaining(Object.keys(step.with ?? {})))
    }
  })
  test('what it gives has the fields that the steps after it can use', () => {
    expect(kindsWhere((step) => outputOfStep(pkg, step))).toEqual(['agent', 'read', 'rule', 'action', 'ask', 'wait', 'script', 'code', 'classify', 'improve', 'plan', 'computer', 'workbench'])
    const compared = new Set<string>()
    for (const workflow of Object.values(pkg.workflows)) {
      const known = new Map(placesOfWorkflow(workflow, pkg).flatMap(({ types }) => Object.entries(types.steps ?? {})))
      walkSteps(workflow, (step) => {
        const [shape, says] = [outputOfStep(pkg, step), known.get(step.id)?.type]
        if (!shape || !says) return
        const ours = typeOfData(shape)
        expect(ours.kind, step.id).toBe(says.kind)
        if (ours.kind === 'object' && says.kind === 'object') expect(Object.keys(ours.fields), step.id).toEqual(Object.keys(says.fields))
        compared.add(step.kind)
      })
    }
    expect([...compared].sort()).toEqual(['action', 'agent', 'ask', 'classify', 'code', 'computer', 'improve', 'plan', 'read', 'rule', 'script', 'wait', 'workbench'])
  })
  test('a workflow of another package has the shapes that stand in the step', () => {
    const shape: ObjectData = { type: 'object', properties: { invoiceId: { type: 'string' } } }
    const step = (expects: object) => ({ id: 'other', title: 'Other', kind: 'workflow', package: 'invoices', workflow: 'pay', expects }) as unknown as Step
    expect([inputOfStep(pkg, step({ input: shape, output: shape })), outputOfStep(pkg, step({ input: shape, output: shape }))]).toEqual([shape, shape])
    expect(outputOfStep(pkg, step({ input: shape }))).toBeNull()
  })
  test('what the package does not have any more has no shape, and an agent or a script without an input takes nothing', () => {
    const none = { agents: {}, reads: {}, actions: {}, rules: {}, workflows: {} }
    const nothing: ObjectData = { type: 'object', properties: {} }
    const step = (kind: string, rest: object) => ({ id: 'one', title: 'One', kind, ...rest }) as unknown as Step
    for (const one of [step('read', { read: 'constructor' }), step('action', { action: 'gone' }), step('rule', { rule: 'gone' }), step('workflow', { workflow: 'toString' })]) expect([inputOfStep(none, one), outputOfStep(none, one)], one.kind).toEqual([null, null])
    for (const one of [step('agent', { agent: 'constructor' }), step('improve', { agent: 'gone' }), step('plan', { agent: 'gone' }), step('computer', { agent: 'gone' })]) expect([inputOfStep(none, one), outputOfStep(none, one)], one.kind).toEqual([nothing, null])
    expect(inputOfStep(none, step('script', { output: nothing }))).toEqual(nothing)
  })
})
