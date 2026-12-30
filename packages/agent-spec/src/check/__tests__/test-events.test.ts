/** The events of a test (docs/agents/tests.md#events): the check, what an editor offers, another id for a step, and the comparison know which step waits for each. */
import { describe, expect, test } from 'bun:test'
import { describeChanges } from '../../changes/index.ts'
import { edit } from '../../edit/index.ts'
import { type PackageFiles, readPackage, valueOfFile } from '../../files/index.ts'
import { hintsAt } from '../../hints/index.ts'
import { checkPackage } from '../index.ts'
import { bytes, good } from './helpers.ts'

const flow = (id: string, steps: string) => `id: ${id}
title: ${id}
time_zone: Europe/Berlin
case: { key: "\${input.order}" }
triggers: [{ id: by-hand, kind: manual }]
input: { type: object, properties: { order: { type: string, maxLength: 40 } }, required: [order] }
steps:
${steps}
deadline: 60d
`
const wait = (id: string, more = '') => `  - { id: ${id}, title: ${id}, kind: wait, event: ${id}-came, key: "\${input.order}", deadline: 3d${more} }`
const PARCEL = ', output: { type: object, properties: { weight: { type: integer }, slip: { type: string, format: file } }, required: [weight] }'
const DELIVERY = flow('delivery', [wait('parcel', PARCEL), wait('told'), '  - { id: rest, title: Rest, kind: wait, for: 1h }', '  - { id: pay, title: Pay, kind: workflow, workflow: payment, with: { order: "${input.order}" } }'].join('\n'))
const PAYMENT = flow('payment', wait('money', ', output: { type: object, properties: { amount: { type: string, format: decimal } }, required: [amount] }'))
const FILE = 'tests/delivered.yaml'
const delivered = (workflow: string, ...events: string[]) => `id: delivered
title: It is delivered
workflow: ${workflow}
input: { order: A-1 }
events:
${events.map((event) => `  - { ${event} }\n`).join('')}expect: { state: done }
`
const put = (files: PackageFiles, more: Record<string, string>): Map<string, Uint8Array> => new Map([...files, ...Object.entries(more).map(([path, content]): [string, Uint8Array] => [path, bytes(content)])])
const base = put(good('refund'), { 'workflows/delivery.yaml': DELIVERY, 'workflows/payment.yaml': PAYMENT })
const withTest = (workflow: string, ...events: string[]) => put(base, { [FILE]: delivered(workflow, ...events) })
const said = (files: PackageFiles) => checkPackage(files, { most: 1_000 }).findings.filter(({ file }) => file === FILE).map(({ path, message }) => [path.join('.'), message])

describe('the check', () => {
  test('takes a step that waits for an event in the workflow, and in one that it starts', () => {
    expect(said(withTest('delivery', 'step: parcel, brings: { weight: 3, slip: { name: slip.pdf, text: Three boxes. } }, after: 2d', 'step: told', 'step: money, brings: { amount: "9.50" }'))).toEqual([])
    expect(said(withTest('payment', 'step: money, brings: { amount: "9.50" }'))).toEqual([])
  })
  test('refuses any other step, and says which one could be meant', () => {
    expect(said(withTest('delivery', 'step: rest'))).toEqual([['events.0.step', 'The step "rest" waits for no event. There are "parcel", "told" and "money".']])
    expect(said(withTest('delivery', 'step: parcell, brings: { weight: 3 }'))).toEqual([['events.0.step', 'Neither the workflow "delivery" nor one that it starts has a step "parcell". Did you mean "parcel"?']])
    expect(said(withTest('payment', 'step: parcel, brings: { weight: 3 }'))).toEqual([['events.0.step', expect.stringContaining('The workflow "payment" has no step "parcel".')]])
    const alone = delivered('delivery', 'step: parcel').replace('workflow: delivery', 'action: book-refund').replace('order: A-1', 'invoiceId: INV-1, amount: "1.00"')
    expect(said(put(base, { [FILE]: alone }))).toEqual([['events.0.step', 'The test is about the action "book-refund" alone, which waits for no event.']])
  })
  test('says nothing about a step in a workflow that is not there: that one is the mistake', () => {
    const files = withTest('delivery', 'step: money, brings: { amount: "9.50" }')
    files.delete('workflows/payment.yaml')
    expect(said(files)).toEqual([])
  })
  test('looks at what it brings as at the output of the step', () => {
    const wrong = (event: string) => said(withTest('delivery', event)).map(([at]) => at)
    expect(wrong('step: parcel, brings: { weight: heavy }')).toEqual(['events.0.brings.weight'])
    expect(wrong('step: parcel')).toEqual(['events.0.brings'])
    expect(wrong('step: told, brings: { weight: 3 }')).toEqual(['events.0.brings.weight'])
    expect(wrong('step: money, brings: { amount: 9.5 }')).toEqual(['events.0.brings.amount'])
    // one that comes too late brings nothing to anybody
    expect(wrong('step: parcel, after: 4d')).toEqual([])
    expect(wrong('step: parcel, after: 3d')).toEqual(['events.0.brings'])
    expect(wrong('step: parcel, after: 4d, brings: { weight: heavy }')).toEqual(['events.0.brings.weight'])
  })
})

test('an editor offers the steps that wait for an event, those of the inner workflows too, and the fields of what it brings', () => {
  const offered = (event: string) => {
    const now = delivered('delivery', event)
    return hintsAt(base, FILE, now.replace('§', ''), now.indexOf('§'))?.hints.map(({ label }) => label)
  }
  expect(offered('step: §')).toEqual(['parcel', 'told', 'money'])
  expect(offered('step: parcel, brings: { § }')).toEqual(['weight', 'slip'])
  expect(offered('step: money, brings: { § }')).toEqual(['amount'])
})

test('a step that gets another id has it in the events of the tests that come there, which is no change of the test, and one that is deleted names them', () => {
  const files = withTest('delivery', 'step: parcel, brings: { weight: 3 }', 'step: money, brings: { amount: "9.50" }')
  const now = edit(files, { do: 'renameStep', workflow: 'payment', step: 'money', to: 'transfer' })
  if (!now.ok) throw new Error(now.problem.message)
  expect((valueOfFile(FILE, now.files.get(FILE)!) as { events: { step: string }[] }).events.map(({ step }) => step)).toEqual(['parcel', 'transfer'])
  const read = (some: PackageFiles) => readPackage(some).package
  const changes = (after: PackageFiles) => describeChanges(read(files), read(after)).changes.filter(({ file }) => file === FILE).map(({ key }) => key)
  expect(changes(now.files)).toEqual([])
  expect(changes(withTest('delivery', 'step: parcel, brings: { weight: 4 }', 'step: money, brings: { amount: "9.50" }'))).toEqual(['test.events'])

  const gone = edit(files, { do: 'removeStep', workflow: 'payment', step: 'money' })
  expect(gone.ok ? [] : gone.problem.places!.filter(({ file }) => file === FILE).map(({ path, uses }) => [path.join('.'), uses])).toEqual([['events.1.step', 'money']])
})
