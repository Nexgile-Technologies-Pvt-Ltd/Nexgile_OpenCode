/** What a step gives to the steps behind it: the output of a run that ended in the middle, an amount with and without its currency, a written list of numbers. */
import { describe, expect, test } from 'bun:test'
import { parse } from 'yaml'
import { fixOf } from '../../check/expressions.ts'
import { evaluateValue, type Json } from '../../expr/index.ts'
import { fixture } from '../../schema/__tests__/fixtures.ts'
import { type AgentPackage, type Workflow, WorkflowSchema } from '../../schema/index.ts'
import { checkExpressions, checkPlace, placesOfWorkflow } from '../index.ts'

const refund = fixture('refund')
const INPUT = `{ type: object, properties: { no: { type: string }, list: { type: array, items: { type: string } }, exact: { type: string, format: decimal }, amounts: { type: array, items: { type: object, properties: { sum: { type: string, format: decimal, currency_field: currency }, currency: { type: string } }, required: [sum, currency] } }, sum: { type: string, format: decimal, currency_field: currency }, currency: { type: string } }, required: [no, list, exact, amounts, sum, currency] }`
const workflow = (id: string, steps: string, more = ''): Workflow => WorkflowSchema.parse(parse(`
id: ${id}
title: W
time_zone: Europe/Berlin
deadline: 5d
case: { key: "\${input.no}" }
triggers: [{ id: by-hand, kind: manual }]
input: ${INPUT}
steps:
${steps}
${more}`))
const packageOf = (...workflows: Workflow[]): AgentPackage => ({ ...refund, workflows: Object.fromEntries(workflows.map((one) => [one.id, one])) })
/** Where something is said, and what to do. */
const said = (...workflows: Workflow[]): Array<[place: string, fix: string]> =>
  checkExpressions(packageOf(...workflows)).filter(({ file }) => file.startsWith('workflows/')).map((problem) => [`${problem.severity} ${problem.path.join('.')}`, fixOf(problem).replace(/^At "[^"]*" in workflows\/[a-z]+\.yaml: /, '')])

const PAUSE = 'kind: wait, for: 1h'
const say = (question: string) => `  - { id: say, title: Say, kind: ask, to: role:lead, question: '${question}', form: [{ id: ok, label: Ok, kind: text }], deadline: 1h }`

describe('the output of a workflow that can end in the middle', () => {
  const OUT = 'output: { found: "${steps.all.output}" }'
  const loop = (inside: string, more = '') => `  - { id: all, title: All, kind: each, items: "\${input.list}", at_once: 1, max: 9${more}, steps: [${inside}] }`
  const END = '{ id: stop, title: Stop, kind: end, result: stopped, when: "${item} == \'stop\'" }'
  const NOTE = `{ id: note, title: Note, ${PAUSE} }`
  const MAY_LACK = 'add "when: not is_missing(${steps.all.output})" to this step or to the branch around it, or make sure that the step "all" always has a result.'

  test('a loop with an end inside may have no result when the run is over', () => {
    const outOf = (steps: string) => said(workflow('w', steps, OUT.replace('"${steps.all.output}"', '["${steps.all.output}"]')))
    expect(outOf(loop(NOTE))).toEqual([])
    expect(outOf(loop(END))).toEqual([['warning output.found.0', MAY_LACK]])
    expect(outOf(loop(`{ id: way, title: Way, kind: choose, branches: [{ id: a, title: A, when: "true", steps: [${END}] }], otherwise: { steps: [] } }`))).toEqual([['warning output.found.0', MAY_LACK]])
    const repeat = (inside: string) => `  - { id: all, title: All, kind: repeat, until: "true", max: 2, steps: [${inside}] }`
    expect(outOf(repeat(NOTE))).toEqual([])
    expect(outOf(repeat(END.replace('${item}', '${input.no}')))).toEqual([['warning output.found.0', MAY_LACK]])
  })
  test('a step beside the one that ends the run may not be done yet, and one that it waits for is', () => {
    const steps = (after: string) => `${loop(NOTE, ', after: []')}\n  - ${END.replace('${item}', '${input.no}').replace(' }', `, after: ${after} }`)}`
    const outOf = (after: string) => said(workflow('w', steps(after), OUT.replace('"${steps.all.output}"', '["${steps.all.output}"]')))
    expect(outOf('[]')).toEqual([['warning output.found.0', MAY_LACK]])
    expect(outOf('[all]')).toEqual([])
  })
  test('the workflow that starts it knows that the field may be missing', () => {
    const outer = (more = '') => workflow('outer', `  - { id: inner, title: Inner, kind: workflow, workflow: inner, with: { no: "1", list: [], exact: "1", amounts: [], sum: "1", currency: EUR } }\n${say('How many? ${steps.inner.output.many}')}`.replace("deadline: 1h }", `deadline: 1h${more} }`))
    const inner = (inside: string) => workflow('inner', `${loop(inside)}\n${say('So?').replace('id: say', 'id: last').replace('kind: text }', 'kind: text, required: true }')}`, 'output: { many: "${steps.last.output.ok}" }')
    expect(said(inner(NOTE), outer())).toEqual([])
    expect(said(inner(END), outer())).toEqual([['warning steps.1.question', 'add "when: not is_missing(${steps.inner.output.many})" to this step or to the branch around it, or name ${steps.inner.output.many} under "required" in the schema that it comes from.']])
    expect(said(inner(END), outer(', when: "not is_missing(${steps.inner.output.many})"'))).toEqual([])
  })
})

describe('an amount is handed on', () => {
  const each = (output: string) => `  - { id: all, title: All, kind: each, items: "\${input.amounts}", at_once: 1, max: 9, output: ${output}, steps: [{ id: note, title: Note, ${PAUSE} }] }\n`
  const repeat = (output: string) => `  - { id: all, title: All, kind: repeat, until: "true", max: 2, output: ${output}, steps: [{ id: note, title: Note, ${PAUSE} }] }\n`
  const USE = say('Is it ${steps.all.output.total}?')
  const LOST = ['warning steps.1.question', 'write a field with "${input.currency}" beside the amount in the "output" that it comes from.'] as [string, string]

  test('with its currency beside it, under any name', () => {
    expect(said(workflow('w', repeat('{ total: "${input.sum}", currency: "${input.currency}" }') + USE))).toEqual([])
    expect(said(workflow('w', repeat('{ total: "${input.sum}", money: "${input.currency}" }') + USE))).toEqual([])
    expect(said(workflow('w', repeat('{ total: "${input.sum}", currency: EUR }') + USE))).toEqual([])
    // the whole group, and the amount in it
    expect(said(workflow('w', repeat('{ first: "${input}" }').replace('"${input}"', '{ total: "${input.sum}", money: "${input.currency}" }') + USE.replace('output.total', 'output.first.total')))).toEqual([])
  })
  test('without it nobody can say what amount it is', () => {
    expect(said(workflow('w', repeat('{ total: "${input.sum}" }') + USE))).toEqual([LOST])
    expect(said(workflow('w', repeat('{ total: "${input.sum}", money: "${input.no}" }') + USE))).toEqual([LOST])
    expect(said(workflow('w', repeat('{ total: "${input.sum}", more: { currency: "${input.currency}" } }') + USE))).toEqual([LOST])
    // a field with this name that holds something else than a text says no currency
    expect(said(workflow('w', repeat('{ total: "${input.sum}", currency: 5 }') + USE))).toEqual([LOST])
    // it is said where the amount is used: it can be handed on, and asked about
    expect(said(workflow('w', repeat('{ total: "${input.sum}" }') + USE.replace('Is it ${steps.all.output.total}?', 'So?').replace('kind: ask', 'kind: ask, when: "not is_missing(${steps.all.output.total})"')))).toEqual([])
  })
  test('in each round of a loop, in a list, and through a second step', () => {
    const items = (output: string, use: string) => `${each(output)}  - { id: each, title: Each, kind: each, items: "\${steps.all.output}", at_once: 1, max: 9, steps: [{ id: last, title: Last, ${PAUSE}, when: "${use}" }] }`
    expect(said(workflow('w', items('{ total: "${item.sum}", money: "${item.currency}" }', "${item.money} == 'EUR' and decimal(${item.total}) > 5")))).toEqual([])
    expect(said(workflow('w', items('{ total: "${item.sum}" }', 'decimal(${item.total}) > 5')))).toEqual([['warning steps.1.steps.0.when', LOST[1].replace('input', 'item')]])
    const list = 'max(${steps.all.output.both}) == max(${steps.all.output.both})'
    expect(said(workflow('w', `${repeat('{ both: ["${input.sum}", "${input.sum}"] }')}${USE.replace('Is it ${steps.all.output.total}?', 'So?').replace('kind: ask', `kind: ask, when: "${list}"`)}`))).toEqual([['warning steps.1.when', LOST[1]]])
    const twice = repeat('{ total: "${input.sum}" }') + repeat('{ total: "${steps.all.output.total}" }').replace('id: all', 'id: again').replace('id: note', 'id: other')
    expect(said(workflow('w', twice + USE.replace('steps.all', 'steps.again'))).at(-1)).toEqual(['warning steps.2.question', LOST[1]])
  })
})

test('whole and exact numbers in a written list are read in one way', () => {
  const steps = `  - { id: all, title: All, kind: repeat, until: "true", max: 2, output: { sizes: ["\${input.exact}", 2], more: [{ n: 1 }, { n: "\${input.exact}" }], whole: [1, 2] }, steps: [{ id: note, title: Note, ${PAUSE} }] }
  - { id: end, title: End, kind: end, result: done, when: "max(\${steps.all.output.sizes}) > 5 and contains(\${steps.all.output.sizes}, 2)" }`
  const w = workflow('w', steps)
  expect(said(w)).toEqual([])
  const place = placesOfWorkflow(w, packageOf(w)).find(({ path }) => path.join('.') === 'steps.0.output')!
  const { checked } = checkPlace(place)
  const value = checked?.form === 'value' ? evaluateValue(checked.checked, { input: { exact: '12.50' } }) : null
  // an exact number is a text in JSON, so the whole one beside it is one too
  expect(value).toEqual({ ok: true, value: { sizes: ['12.50', '2'], more: [{ n: '1' }, { n: '12.50' }], whole: [1, 2] } as Json })
})
