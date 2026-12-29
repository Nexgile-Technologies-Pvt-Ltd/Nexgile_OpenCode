/** Circles, steps that nothing reaches, and conditions that are never true. */
import { describe, expect, test } from 'bun:test'
import { checkPackage } from '../index.ts'
import { swap } from '../examples/index.ts'
import { bytes, codes, found, good, short } from './helpers.ts'

const W = 'workflows/w.yaml'
const RULE = 'ontology/rules/refund-allowed.yaml'
/** The package "refund" with one more workflow, that has these steps. */
function check(steps: string, more = '', others: Record<string, string> = {}): string[] {
  const files = new Map(good('refund'))
  files.set(W, bytes(`id: w
title: W
time_zone: Europe/Berlin
case: { key: "\${input.a}" }
triggers: []
input: { type: object, properties: { a: { type: string }, kind: { type: string, enum: [red, blue] }, yes: { type: boolean } }, required: [a, kind, yes] }
steps:
${steps}
deadline: 1d
${more}`))
  for (const [path, text] of Object.entries(others)) files.set(path, bytes(text))
  return checkPackage(files).findings.map((finding) => short(finding).replace(` ${W}`, ''))
}
const ask = (id: string, more = '') => `{ id: ${id}, title: Ask, kind: ask, to: role:lead, question: Go on?, form: [{ id: ok, label: Ok, kind: text, required: true }], deadline: 1h, stand_in: role:head${more} }`
const end = (id: string, more = '') => `{ id: ${id}, title: End, kind: end, result: ${id}${more} }`

describe('circles', () => {
  test('of two, of three, of one, and two of them in one list', () => {
    expect(check(`  - ${ask('a', ', after: [b]')}\n  - ${ask('b', ', after: [a]')}`)).toEqual(['STEP_CIRCLE steps[0].after'])
    expect(check(`  - ${ask('a', ', after: [a]')}`)).toEqual(['STEP_CIRCLE steps[0].after'])
    expect(check(`  - ${ask('a', ', after: [c]')}\n  - ${ask('b', ', after: [a]')}\n  - ${ask('c', ', after: [b]')}\n  - ${ask('d', ', after: [e]')}\n  - ${ask('e', ', after: [d]')}`)).toEqual(['STEP_CIRCLE steps[0].after', 'STEP_CIRCLE steps[3].after'])
  })

  test('the message shows the way round', () => {
    const [finding] = found('refund', swap('workflows/refund.yaml', '    kind: read\n', '    kind: read\n    after: [decide]\n'))
    expect(finding!.message).toContain('"invoice" → "decide" → "invoice"')
  })

  test('in a list inside of a step', () => {
    const inside = `  - id: which
    title: Which
    kind: choose
    branches:
      - { id: red, title: Red, when: "\${input.kind} == 'red'", steps: [${ask('a', ', after: [b]')}, ${ask('b')}] }
    otherwise: { steps: [] }`
    expect(check(inside)).toEqual(['STEP_CIRCLE steps[0].branches[0].steps[0].after'])
  })

  test('steps in a list wait for the step before them, and that is no circle', () => {
    expect(check(`  - ${ask('a')}\n  - ${ask('b')}\n  - ${ask('c', ', after: [a]')}\n  - ${ask('d', ', after: []')}`)).toEqual([])
  })

  test('workflows that start each other: said once, at the first name', () => {
    const start = (id: string, other: string) => `id: ${id}
title: W ${id}
time_zone: Europe/Berlin
case: { key: "\${input.a}" }
triggers: []
input: { type: object, properties: { a: { type: string } }, required: [a] }
steps: [{ id: go, title: Go, kind: workflow, workflow: ${other}, with: { a: "\${input.a}" } }]
deadline: 1d
`
    expect(check(`  - ${end('done')}`, '', { 'workflows/b.yaml': start('b', 'c'), 'workflows/c.yaml': start('c', 'b') })).toEqual(['WORKFLOW_CIRCLE workflows/b.yaml steps[0].workflow'])
    expect(check(`  - ${end('done')}`, '', { 'workflows/b.yaml': start('b', 'b') })).toEqual(['WORKFLOW_CIRCLE workflows/b.yaml steps[0].workflow'])
    // five deep is possible, and who starts a circle is not too deep as well
    const deep = Object.fromEntries(['a1', 'a2', 'a3', 'a4'].map((id, index) => [`workflows/${id}.yaml`, start(id, `a${index + 2}`)]))
    expect(check(`  - ${end('done')}`, '', { ...deep, 'workflows/a5.yaml': start('a5', 'x').replace(/steps:.*/, `steps: [${end('done')}]`) })).toEqual([])
    expect(check(`  - ${end('done')}`, '', { ...deep, 'workflows/a5.yaml': start('a5', 'a4') })).toEqual(['WORKFLOW_CIRCLE workflows/a4.yaml steps[0].workflow'])
  })
})

describe('"after"', () => {
  test('a step of another list is not possible, and the message says why', () => {
    const steps = `  - id: which
    title: Which
    kind: choose
    branches:
      - { id: red, title: Red, when: "\${input.kind} == 'red'", steps: [${ask('inside')}] }
    otherwise: { steps: [] }
  - ${ask('b', ', after: [inside]')}`
    expect(check(steps)).toEqual(['UNKNOWN_STEP steps[1].after[0]'])
  })
})

describe('steps that nothing reaches', () => {
  test('after an end, after a choice in which every way ends', () => {
    expect(check(`  - ${end('done')}\n  - ${ask('b')}\n  - ${ask('c')}`)).toEqual(['STEP_NOT_REACHED steps[1]'])
    const choose = (first: string, second: string) => `  - id: which
    title: Which
    kind: choose
    branches:
      - { id: red, title: Red, when: "\${input.kind} == 'red'", steps: [${first}] }
    otherwise: { steps: [${second}] }
  - ${ask('b')}`
    expect(check(choose(end('one'), end('two')))).toEqual(['STEP_NOT_REACHED steps[1]'])
    expect(check(choose(end('one'), ask('two')))).toEqual([])
    expect(check(choose(end('one'), ''))).toEqual([])
    // one of the ends has a condition
    expect(check(choose(end('one', ', when: "${input.yes}"'), end('two')))).toEqual([])
  })

  test('an end that is always taken, and one in a branch beside others', () => {
    expect(check(`  - ${end('done', ', when: "1 == 1"')}\n  - ${ask('b')}`)).toEqual(['STEP_NOT_REACHED steps[1]'])
    expect(check(`  - { id: both, title: Both, kind: parallel, branches: [{ id: x, title: X, steps: [${end('done')}] }, { id: y, title: Y, steps: [${ask('a')}] }] }\n  - ${ask('b')}`)).toEqual(['STEP_NOT_REACHED steps[1]'])
    // steps that do not wait for the end
    expect(check(`  - ${end('done')}\n  - ${ask('b', ', after: []')}`)).toEqual([])
  })

  test('many steps that each wait for two others: there are a billion ways through them, and it takes no longer', () => {
    const rows = Array.from({ length: 30 }, (_, row) => ['l', 'r'].map((side) => `  - ${ask(`${side}${row}`, `, after: [${row === 0 ? '' : `l${row - 1}, r${row - 1}`}]`)}`)).flat()
    const began = performance.now()
    expect(check(rows.join('\n'))).toEqual([])
    expect(performance.now() - began).toBeLessThan(2_000)
  })
})

describe('conditions', () => {
  const when = (condition: string) => check(`  - ${ask('a', `, when: "${condition}"`)}`)

  test('never true', () => {
    expect(when('1 == 2')).toEqual(['CONDITION_NEVER_TRUE steps[0].when'])
    expect(when("${input.kind} == 'red' and 2 > 3")).toEqual(['CONDITION_NEVER_TRUE steps[0].when'])
    expect(when('false')).toEqual(['CONDITION_NEVER_TRUE steps[0].when'])
    expect(when('not true')).toEqual(['CONDITION_NEVER_TRUE steps[0].when'])
  })

  test('sometimes true, or not known', () => {
    for (const condition of ["${input.kind} == 'red'", '${input.yes}', 'not ${input.yes}', "${input.a} == 'x'", 'today() > 2027-01-01', "${input.kind} != 'red' or 1 == 2", 'true']) expect([condition, when(condition)]).toEqual([condition, []])
  })

  test('a step that is reached only when a rule says yes, and the rule never does', () => {
    // each row of the table says no
    const never = swap(RULE, 'then: { allowed: true, reason: The invoice is paid. }', 'then: { allowed: false, reason: The invoice is paid. }')
    const [finding, ...others] = found('refund', never)
    expect(others).toEqual([])
    expect(finding).toMatchObject({ code: 'CONDITION_NEVER_TRUE', severity: 'warning', file: 'workflows/refund.yaml' })
    expect(finding!.fix).toContain('or the rule that it asks')
    // and when it always says yes, the other way is allowed to be missing
    const file = 'workflows/refund.yaml'
    const otherwise = `    otherwise:
      steps:
        - id: refused
          title: No refund
          kind: end
          result: refused
          message: You do not get the money back. \${steps.decide.output.reason}
`
    expect(codes('refund', swap(file, otherwise, ''))).toEqual([`CHOOSE_WITHOUT_OTHERWISE ${file} steps[3]`])
    expect(codes('refund', swap(file, otherwise, ''), swap(RULE, 'allowed: false, reason: Finance', 'allowed: true, reason: Finance'), swap(RULE, 'allowed: false, reason: There', 'allowed: true, reason: There'))).toEqual([])
  })

  test('a rule with expressions', () => {
    const rule = (allowed: string) => `id: ex
title: Ex
input: { type: object, properties: { kind: { type: string, enum: [red, blue] } }, required: [kind] }
output: { type: object, properties: { allowed: { type: boolean } }, required: [allowed] }
expressions: { allowed: "${allowed}" }
state: approved
source: { kind: person, ref: Cora }
owner: role:head
valid: { from: 2027-01-01, until: null }
`
    const steps = `  - { id: ex, title: Ex, kind: rule, rule: ex, with: { kind: "\${input.kind}" } }\n  - ${ask('a', ', when: "${steps.ex.output.allowed}"')}`
    expect(check(steps, '', { 'ontology/rules/ex.yaml': rule('1 > 2') })).toEqual(['CONDITION_NEVER_TRUE steps[1].when'])
    expect(check(steps, '', { 'ontology/rules/ex.yaml': rule("${input.kind} == 'red'") })).toEqual([])
  })

  test('tables: what one row gives is known, and a sum of several rows stands in none of them', () => {
    const rule = (id: string, fits: string, amounts: string[]) => `id: ${id}
title: ${id}
input: { type: object, properties: { days: { type: integer } }, required: [days] }
output: { type: object, properties: { amount: { type: string, format: decimal } }, required: [amount] }
table:
  fits: ${fits}
  rows:
${amounts.map((amount, row) => `    - { id: row-${row}, when: { days: { at_least: ${row} } }, then: { amount: "${amount}" } }\n`).join('')}  otherwise: { amount: "0.00" }
state: approved
source: { kind: person, ref: Cora }
owner: role:head
valid: { from: 2027-01-01, until: null }
`
    const asks = (id: string) => `  - { id: ${id}, title: ${id}, kind: rule, rule: ${id}, with: { days: 3 } }`
    const steps = [asks('fees'), asks('limits'), `  - ${ask('a', ', when: "${steps.fees.output.amount} == ${steps.limits.output.amount}"')}`].join('\n')
    const said = (fits: string) => check(steps, '', { 'ontology/rules/fees.yaml': rule('fees', fits, ['10.00', '20.00']), 'ontology/rules/limits.yaml': rule('limits', 'first', ['30.00', '30.00']).replace('otherwise: { amount: "0.00" }', 'otherwise: { amount: "30.00" }') })
    expect(said('largest').filter((one) => one.startsWith('CONDITION'))).toEqual(['CONDITION_NEVER_TRUE steps[2].when'])
    expect(said('sum').filter((one) => one.startsWith('CONDITION'))).toEqual([])
  })
})
