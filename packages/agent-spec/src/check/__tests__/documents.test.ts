/** Where the two codes about documents begin and end. The mistakes themselves are in `codes.test.ts`. */
import { describe, expect, test } from 'bun:test'
import { type Change, EXAMPLES, swap } from '../examples/index.ts'
import { codes } from './helpers.ts'

const LETTERS = 'agents/letters.yaml'
const CLERK = 'agents/clerk.yaml'
const READ = 'ontology/reads/find-letters.yaml'
const ACTION = 'ontology/actions/write-note.yaml'

/** The letters lie in a document system. */
const documents = (use: 'explain' | 'decide' | null): [Change, ...Change[]] => [
  swap(READ, 'object: customer\nconnection: ledgerly\ncall: { method: GET, path: "/customers/{customerId}/letters" }\n', `connection: handbook\ncall: { search: "\${input.customerId}", limit: 5 }\n${use === null ? '' : `use: ${use}\n`}`),
  swap('connections.yaml', 'connections:\n', 'connections:\n  handbook: { kind: sharepoint, title: The letters, access: person }\n'),
]
const answers = (fields: string, required = 'summary'): [Change, ...Change[]] => [
  swap(LETTERS, '    complaints: { type: integer, minimum: 0, description: "How many letters are complaints." }\n    summary: { type: string, maxLength: 1000 }\n  required: [complaints, summary]', `    ${fields}\n  required: [${required}]`),
]

/** A person looks at each note anyway. */
const always = swap(ACTION, 'approval: { when: never, reason: "A note costs nothing, and can be taken away." }', 'approval: { when: always, by: role:finance-lead, deadline: 48h, stand_in: role:finance-head }')

describe('an answer that is compared with documents', () => {
  const TEXT = 'summary: { type: string, maxLength: 1000 }'
  test('one number is enough, and only a read for a decision needs it', () => {
    expect(codes('credit', ...documents('decide'), always)).toEqual([])
    expect(codes('credit', ...documents('explain'), ...answers(TEXT))).toEqual([])
    expect(codes('credit', ...documents(null), ...answers(TEXT))).toEqual([])
    // the letters come from a system that is no document system
    expect(codes('credit', ...answers(TEXT))).toEqual([])
  })
  test.each([
    ['a day', 'summary: { type: string, format: date }', true],
    ['an amount', 'summary: { type: string, format: decimal, currency: EUR }', true],
    ['a choice', 'summary: { type: string, enum: [good, bad] }', true],
    ['yes or no', 'summary: { type: boolean }', true],
    ['a list of choices', 'summary: { type: array, items: { type: string, enum: [good, bad] } }', true],
    ['a field in a field', 'summary: { type: object, properties: { days: { type: integer } } }', true],
    ['a list of texts', 'summary: { type: array, items: { type: string, maxLength: 100 } }', false],
    ['a text in a field', 'summary: { type: object, properties: { why: { type: string, maxLength: 100 } } }', false],
    ['an address', 'summary: { type: string, format: email }', false],
  ])('%s', (_, field, isCompared) => {
    expect(codes('credit', ...documents('decide'), ...answers(field), always)).toEqual(isCompared ? [] : [`DECISION_NOT_COMPARED ${LETTERS} output`])
  })
})

describe('an agent that searches and acts', () => {
  const searching: [Change, ...Change[]] = [swap(CLERK, 'tools: [read:get-customer, action:write-note]', 'tools: [read:get-customer, read:find-letters, action:write-note]'), swap('policies/finance.cedar', 'permit (principal == Agent::"clerk", action in [', 'permit (principal == Agent::"clerk", action in [Action::"find-letters", ')]
  test('with each kind of search, and not with another read', () => {
    for (const use of ['explain', 'decide', null] as const) expect(codes('credit', ...documents(use), ...searching)).toEqual([`ACTS_ON_DOCUMENTS ${CLERK} tools[2]`])
    expect(codes('credit', ...searching)).toEqual([])
  })
  test('when a person looks at each of its actions anyway, there is nothing to say', () => {
    expect(codes('credit', ...documents('decide'), ...searching, always)).toEqual([])
  })
  test('an agent that may only read does nothing', () => {
    expect(codes('credit', ...documents('decide'), ...searching, swap(CLERK, 'mode: act', 'mode: read'))).not.toContain(`ACTS_ON_DOCUMENTS ${CLERK} tools[2]`)
  })
})

describe('another agent between the decision and the action', () => {
  const WORKFLOW = 'workflows/refund.yaml'
  const example = EXAMPLES.find(({ code }) => code === 'DECISION_PASSED_ON')!
  const FOUND = [`DECISION_PASSED_ON ${WORKFLOW} steps[1]`]
  const passedOn = (...more: Change[]) => codes('refund', ...example.changes, ...more)
  const direct = swap(WORKFLOW, 'amount: ${steps.summary.output.amount}\n            on_failure:', 'amount: ${steps.read-letter.output.amount}\n            on_failure:')

  test('an action by its answer waits, and one by the decision itself does not', () => {
    expect(passedOn()).toEqual(FOUND)
    expect(passedOn(direct)).toEqual([])
  })
  test('also when a rule or the way of the workflow goes by its answer', () => {
    expect(passedOn(direct, swap(WORKFLOW, '      amount: ${steps.read-letter.output.amount}\n      status:', '      amount: ${steps.summary.output.amount}\n      status:'))).toEqual(FOUND)
    expect(passedOn(direct, swap(WORKFLOW, 'when: ${steps.decide.output.allowed}', "when: ${steps.decide.output.allowed} and ${steps.summary.output.reason} == 'broken'"))).toEqual(FOUND)
  })
  test('not when it has not heard of the decision, and not when nothing was decided by documents', () => {
    expect(passedOn(swap(WORKFLOW, 'letter: "${steps.read-letter.output.reason}"', 'letter: "${input.letter}"'))).toEqual([])
    expect(passedOn(swap('ontology/reads/find-rules.yaml', 'use: decide', 'use: explain'))).toEqual([])
  })

  const lead = 'DECISION_PASSED_ON agents/lead.yaml team'
  test('a team in which one decides and another one acts', () => {
    expect(codes('credit', ...documents('decide'))).toEqual([lead])
    expect(codes('credit', ...documents('explain'))).toEqual([])
  })
  test.each([
    ['says something else', 'reliable', 'enum: [good, unsure, bad]', 'enum: [good, bad]', true],
    ['only repeats what its helper has decided', 'complaints', '{ type: string, enum: [good, unsure, bad] }', '{ type: integer }', false],
  ])('an agent with a helper that decides: %s', (_, field, from, to, isFound) => {
    const found = codes(
      'credit', ...documents('decide'),
      swap('agents/lead.yaml', '    reliable: { type: string, enum: [good, unsure, bad] }', `    ${field}: { type: string, enum: [good, unsure, bad] }`.replace(from, to)), swap('agents/lead.yaml', 'required: [reliable, why]', 'required: [why]'),
      swap('workflows/credit.yaml', '        - { id: small, title: Allowed, kind: end, result: allowed }', '        - { id: note, title: Note it, kind: action, action: write-note, with: { customerId: "${input.customerId}", note: "${steps.assess.output.why}" }, on_failure: continue }'),
    )
    expect(found.includes('DECISION_PASSED_ON workflows/credit.yaml steps[0]')).toBe(isFound)
  })
})
