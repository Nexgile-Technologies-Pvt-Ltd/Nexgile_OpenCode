/** An agent that calculates with code, in the package of the other tests of runs. */
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import { packageWith, workflowFile } from '../../interpreter/__tests__/made-up.ts'

export interface AnalystOptions {
  /** Of its entry `calculate`. Null: it has none. */
  calculate?: string | null
  tools?: readonly string[]
  mode?: 'read' | 'act'
  instructions?: string
  /** The fields of its input beside `question`, as YAML. */
  input?: string
  with?: string
  timeout?: string
  calls?: number
  /** The steps of the workflow. Left out: only the agent. */
  steps?: (figures: string) => string
  /** The one field of its output. */
  answer?: string
  more?: string
  /** Beside those of the example. */
  files?: Array<[path: string, text: string]>
}

export const ANALYST = 'analyst'
/** An agent that calculates for another one. */
export const COUNTER: [path: string, text: string] = ['agents/counter.yaml', `id: counter
title: Counter
description: Works out a number.
role: You work out numbers.
instructions: Work out the number.
model: main
mode: read
tools: []
calculate: { seconds: 20 }
input: { type: object, properties: { what: { type: string, maxLength: 1000 } }, required: [what] }
output: { type: object, properties: { answer: { type: string } }, required: [answer] }
budget: { money: { amount: "5.00", currency: EUR } }
max_model_calls: 5
max_tool_calls: 5
timeout: 2m
`]
/** For an agent whose input names a file too. */
export const WITH_FILE: Pick<AnalystOptions, 'input' | 'with'> = { input: '    file: { type: string, format: file }', with: '{ question: "${input.invoiceId}", file: "${input.file}" }' }

const STANDS = `state: approved
source: { kind: document, ref: made-up.pdf, place: page 1, quote: Papers lie in the archive. }
owner: role:finance-head
valid: { from: 2027-01-01, until: null }
`
/** A system that gives a file with the answer of a read, and that takes one with an action. */
export const ARCHIVE: Array<[path: string, text: string]> = [
  ['ontology/reads/get-paper.yaml', `id: get-paper
title: Get the paper of an invoice
object: invoice
connection: ledgerly
call: { method: GET, path: /papers }
input: { type: object, properties: { invoiceId: { type: string } }, required: [invoiceId] }
output: { type: object, properties: { note: { type: string }, paper: { type: string, format: file } }, required: [note, paper] }
${STANDS}`],
  ['ontology/actions/put-paper.yaml', `id: put-paper
title: Put a paper into the archive
object: invoice
connection: ledgerly
call: { method: POST, path: /papers }
input: { type: object, properties: { invoiceId: { type: string }, paper: { type: string, format: file } }, required: [invoiceId, paper] }
output: { type: object, properties: { refundId: { type: string } }, required: [refundId] }
effect: final
undo: null
key: ["\${run.caseId}", "\${input.paper}"]
key_sent_as: { header: Idempotency-Key }
check: { read: get-refund, expect: "\${output.status} == 'booked'" }
limit: { count_of: actions, max: 50, per: day, for: area }
approval: { when: never, reason: A paper does no harm. }
${STANDS}`],
  ['policies/archive.cedar', ['get-paper', 'put-paper'].map((id) => `permit (\n  principal == Agent::"${ANALYST}",\n  action == Action::"${id}",\n  resource\n);\n`).join('\n')],
]

/** A rule that says an amount itself. */
const MOST = `id: most-refund
title: How much goes back at most
description: The most that is given back for an invoice.
input: { type: object, properties: { status: { type: string, enum: [open, paid] } }, required: [status] }
output: { type: object, properties: { most: { type: string, format: decimal, currency: EUR } }, required: [most] }
table:
  fits: one
  rows:
    - { id: paid, when: { status: paid }, then: { most: "77.00" } }
    - { id: open, when: { status: open }, then: { most: "0.00" } }
state: approved
source: { kind: document, ref: made-up.pdf, place: page 1, quote: At most 77 euros. }
owner: role:finance-head
valid: { from: 2027-01-01, until: null }
`

export function analystPackage({ calculate = '{ seconds: 20 }', tools = [], mode = 'read', instructions = 'Answer the question.', input = '', with: given = '{ question: "${input.invoiceId}" }', timeout = '5m', calls = 20, steps: around = (figures) => figures, answer = '{ type: string }', more = '', files = [] }: AnalystOptions = {}): AgentPackage {
  const steps = around(`- { id: figures, title: Figures, kind: agent, agent: ${ANALYST}, with: ${given} }`)
  return packageWith(workflowFile('flow', steps, 'output: { answer: "${steps.figures.output.answer}" }'), [
    `agents/${ANALYST}.yaml`,
    `id: ${ANALYST}
title: Analyst
role: You answer questions about numbers.
instructions: ${instructions}
model: main
mode: ${mode}
tools: [${tools.join(', ')}]
${calculate === null ? '' : `calculate: ${calculate}\n`}input:
  type: object
  properties:
    question: { type: string, maxLength: 20000 }
${input}
  required: [question]
output:
  type: object
  properties:
    answer: ${answer}
  required: [answer]
budget:
  money: { amount: "50.00", currency: EUR }
max_model_calls: ${calls}
max_tool_calls: ${calls}
timeout: ${timeout}
${more}`,
  ], ...files, ['ontology/rules/most-refund.yaml', MOST], ['policies/analyst.cedar', [`Agent::"${ANALYST}"`, 'Workflow::"flow"'].flatMap((who) => ['get-invoice', 'book-refund'].map((id) => `permit (\n  principal == ${who},\n  action == Action::"${id}",\n  resource\n);\n`)).join('\n')])
}
