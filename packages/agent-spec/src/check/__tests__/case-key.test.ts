/** What a person, and a model still more often, writes into `case.key`: two values as one text. */
import { expect, test } from 'bun:test'
import { swap } from '../examples/index.ts'
import { found } from './helpers.ts'

const FLOW = 'workflows/refund.yaml'
const said = (key: string) => found('refund', swap(FLOW, 'key: ${input.invoiceId}', `key: ${key}`)).map(({ message, fix }) => ({ message, fix }))

test('two values in "case.key": one value has to name the case, and the input may need a field for it', () => {
  for (const key of ['"${input.invoiceId} ${input.letter}"', '${input.invoiceId}-${input.letter}', '"${input.invoiceId} + ${input.letter}"']) {
    const [first, ...more] = said(key)
    expect(more).toEqual([])
    expect(first!.fix).toBe(`At "case.key" in ${FLOW}: write one value that names the case alone, such as "\${input.requestId}", because an expression does not put texts together. When the input has no such field, add one to it, and to the start and the tests.`)
  }
})

test('elsewhere the repair says what an expression looks like, and names no page that only we can open', () => {
  const [first] = found('refund', swap(FLOW, "when: ${steps.decide.output.allowed}", 'when: ${steps.decide.output.allowed} ${input.letter}'))
  expect(first!.message).toBe('"${input.letter}" follows "${steps.decide.output.allowed}" without a sign between them.')
  expect(first!.fix).toContain('write one value or one comparison, such as ${input.amount} > 500')
})

test('a reference in quotes inside its brackets', () => {
  const [first] = found('refund', swap(FLOW, "when: ${steps.decide.output.allowed}", `when: "\${'steps.decide.output.allowed'}"`))
  expect(first!.message).toBe('A reference stands without quotes inside "${ }": write ${steps.decide.output.allowed}.')
})
