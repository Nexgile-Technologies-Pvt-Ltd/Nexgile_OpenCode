/** An approval or a branch that hangs on a word which an agent writes freely: where the check warns, and where it has to be quiet. */
import { describe, expect, test } from 'bun:test'
import type { Change } from '../examples/index.ts'
import { swap } from '../examples/example.ts'
import { codes, found } from './helpers.ts'

const MOVE = 'ontology/actions/move-delivery.yaml'
const LETTER = 'ontology/actions/send-letter.yaml'
const CLERK = 'agents/clerk.yaml'
const COMPLAINT = 'workflows/complaint.yaml'
const WARNING = `APPROVAL_BY_A_WORD ${MOVE} approval.when`

const FIELDS = `    reason: { type: string, title: Why, maxLength: 200 }
    mail: { type: string, format: email, title: Who wants it }
    pieces: { type: integer, title: How many, minimum: 1, maximum: 100 }
    kind: { type: string, title: Which kind, enum: [letter, pallet] }
    marks: { type: array, title: Marks on it, maxItems: 5, items: { type: string, maxLength: 20 } }
`
/** The dispatcher moves a delivery itself, and writes each of these fields. */
const moves = (when: string): Change[] => [
  swap(MOVE, 'approval: { when: always,', `approval: { when: ${JSON.stringify(when)},`),
  swap(MOVE, '  required: [number, day]\n', `${FIELDS}  required: [number, day, reason, mail, pieces, kind, marks]\n`),
  swap(MOVE, 'day: "${input.day}" }\n  asks_back', 'day: "${input.day}", reason: "${input.reason}", mail: "${input.mail}", pieces: "${input.pieces}", kind: "${input.kind}", marks: "${input.marks}" }\n  asks_back'),
]

describe('an agent writes the word itself', () => {
  for (const when of [
    "${input.reason} == 'strike'",
    "'strike' == ${input.reason}",
    "lower(${input.reason}) == 'strike'",
    "contains(${input.reason}, 'strike')",
    "starts_with(${input.reason}, 'strike')",
    "one_of(${input.reason}, 'strike', 'snow')",
    "not (${input.reason} != 'strike')",
    "${input.pieces} > 20 or ${input.reason} == 'strike'",
    "${input.pieces} > 20 and ${input.reason} == 'strike'",
    "not (${input.pieces} < 20 and ${input.reason} != 'strike')",
    "${input.mail} == 'anna@shop.test'",
    "contains(${input.marks}, 'glass')",
  ]) test(`warns: ${when}`, () => expect(codes('parcels', ...moves(when))).toEqual([WARNING]))

  for (const when of [
    // each word that nobody knows leads to a person
    "${input.reason} != 'holiday'",
    "not (${input.reason} == 'holiday')",
    "not one_of(${input.reason}, 'holiday', 'late')",
    "not contains(${input.reason}, 'holiday')",
    // a number, a day, a choice and a length have one way of writing
    '${input.pieces} > 20',
    '${input.day} == 2027-12-24',
    "${input.kind} == 'pallet'",
    "one_of(${input.kind}, 'pallet')",
    'len(${input.reason}) > 100',
  ]) test(`is quiet: ${when}`, () => expect(codes('parcels', ...moves(when))).toEqual([]))

  test('one warning for all its words', () => {
    const [finding, ...others] = found('parcels', ...moves("${input.reason} == 'strike' or ${input.reason} == 'snow' or ${input.mail} == 'anna@shop.test'"))
    expect(others).toEqual([])
    expect(finding!.message).toBe('A person is asked about "move-delivery" only when "reason" and "mail" have certain words in them, and the agent "dispatcher" writes them freely. The same in other letters or other words goes past the approval.')
  })
})

describe('a step hands on what an agent has written', () => {
  const asks = (when: string) => swap(LETTER, 'approval: { when: never, reason: The workflow lets a person read every answer before. }', `approval: { when: ${JSON.stringify(when)}, by: role:service-lead, deadline: 24h, stand_in: role:service-head }`)
  const warning = `APPROVAL_BY_A_WORD ${LETTER} approval.when`

  test('through the input of another workflow', () => expect(codes('complaints', asks("contains(${input.text}, 'refund')"))).toEqual([warning]))
  test('in the middle of other words', () =>
    expect(codes('complaints', asks("contains(${input.text}, 'refund')"), swap(COMPLAINT, 'text: "${steps.write.output.answer}"', 'text: "Good day. ${steps.write.output.answer}"'))).toEqual([warning]))
  test('not when the word comes from the system that starts the workflow', () => expect(codes('complaints', asks("${input.customerId} == 'C-1'"))).toEqual([]))
  test('not when the agent can only choose', () =>
    expect(codes('complaints', asks("contains(${input.text}, 'refund')"), swap(CLERK, 'answer: { type: string, maxLength: 5000 }', 'answer: { type: string, enum: [refund, sorry] }'))).toEqual([]))
})

describe('a branch goes by what an agent has written', () => {
  const [CHECK, EXPERT] = ['workflows/check-customer.yaml', 'agents/credit-expert.yaml']
  const RELIABLE = "${steps.assess.output.reliable}"
  const when = (condition: string) => swap(CHECK, `${RELIABLE} != 'good'\n`, `${condition}\n`)
  const free = swap(EXPERT, 'enum: [good, unsure, bad] }', 'maxLength: 20 }')
  const warning = `BRANCH_BY_A_WORD ${CHECK} steps[1].branches[0].when`

  for (const condition of [`${RELIABLE} == 'bad'`, `${RELIABLE} != 'good'`, `lower(trim(${RELIABLE})) == 'bad'`, `one_of(${RELIABLE}, 'bad', 'unsure')`, `not ('good' == ${RELIABLE})`]) {
    test(`warns: ${condition}`, () => expect(codes('credit-check', free, when(condition))).toEqual([warning]))
    test(`is quiet when the agent can only choose: ${condition}`, () => expect(codes('credit-check', when(condition))).toEqual([]))
  }
  // a word for nothing stands in no list of values, and words inside a long text are looked for on purpose
  for (const condition of [`${RELIABLE} == 'none'`, `${RELIABLE} == ''`, `contains(${RELIABLE}, 'bad')`, `len(${RELIABLE}) > 10`, `${RELIABLE} == \${input.customerId}`]) {
    test(`is quiet: ${condition}`, () => expect(codes('credit-check', free, when(condition))).toEqual([]))
  }

  test('each item of a list that an agent has written', () => {
    const mark = swap(COMPLAINT, "        title: Mark the invoice\n", `        title: Mark the invoice\n        when: "\${item} == 'INV-1'"\n`)
    expect(codes('complaints', mark)).toEqual([`BRANCH_BY_A_WORD ${COMPLAINT} steps[1].steps[0].when`])
    expect(found('complaints', mark)[0]!.message).toStartWith('This step goes by what the agent "reader" writes into "invoiceIds"')
  })

  test('one warning for a field, with each word', () => {
    const [finding, ...others] = found('credit-check', free, when(`${RELIABLE} == 'bad' or ${RELIABLE} == 'unsure'`))
    expect(others).toEqual([])
    expect(finding!.message).toBe('This branch goes by what the agent "credit-expert" writes into "reliable", and it can write any text there. Only exactly "bad" and "unsure" count: in other letters or other words, the case takes another way, and nobody is told.')
    expect(finding!.fix).toBe('Name the possible values of "reliable" with "enum" in "output" of agents/credit-expert.yaml: then the agent can write no other one.')
  })
})
