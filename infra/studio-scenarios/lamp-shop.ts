/**
 * One package that has every part of an agent at once: the example "refund" with a second agent that answers the customer. It knows documents
 * and the facts out of them, remembers how each customer wants our letters, and a rule and a person stand between a letter and the money.
 */
import { withDocuments, withFacts, type Text } from './shelf.ts'
import { runnable, type TextFile } from './studio.ts'

const APPROVED = 'state: approved\nsource: { kind: person, ref: Mia }\nowner: role:service-lead\nvalid: { from: 2026-01-01, until: null }\n'
const READER = 'agents/letter-reader.yaml', WRITER = 'agents/letter-writer.yaml'

export const PAPERS: Text[] = [
  { title: 'Repairs', text: '# Repairs\n\n## Time\n\nA repair takes twelve working days.\n\n## Costs\n\nDuring the warranty of 24 months a repair is free.\n' },
  { title: 'Returns', text: '# Returns\n\nA customer can send an article back within 45 days after it arrived. We pay the parcel when the article is broken.\n' },
]
const FACTS: TextFile[] = [
  { path: 'ontology/objects/workshop.yaml', content: `id: workshop\ntitle: Workshop\nkey: [id]\nfields: { id: { type: string } }\n${APPROVED}` },
  { path: 'ontology/objects/article.yaml', content: `id: article\ntitle: Article\nkey: [id]\nfields: { id: { type: string } }\n${APPROVED}` },
  { path: 'ontology/links/repairs.yaml', content: `id: repairs\ntitle: repairs\nfrom: { object: workshop, fields: [id] }\nto: { object: article, fields: [id] }\nmany: both\n${APPROVED}` },
  { path: 'documents/workshops.md', content: '---\nid: workshops\ntitle: Our workshops\n---\n\n# Our workshops\n\nBirch Workshop repairs Lamp Aurora.\n' },
  { path: 'facts/workshops.yaml', content: JSON.stringify({
    id: 'workshops',
    things: { 'w-birch': { kind: 'workshop', name: 'Birch Workshop' }, 'a-aurora': { kind: 'article', name: 'Lamp Aurora' } },
    facts: [{ id: 'f1', from: 'w-birch', link: 'repairs', to: 'a-aurora', words: 'Birch Workshop repairs Lamp Aurora.', state: 'approved' }],
  }) },
]
const AGENT = `id: letter-writer
title: Writes the answer to the customer
role: You work in the finance team of a shop, and you write to customers.
instructions: |
  Write our answer to the letter of a customer.

  1. "outcome" in your input says what we decided. Say it first, with the amount.
  2. Does the letter ask something else? Search for each question once, and answer only with what you found. When you found nothing, write
     that you do not know it. Search for nothing that the letter does not ask.
  3. "way" is how this customer wants to get our letters: paper, email or phone. When neither the letter nor what you remember says it,
     it is "unknown".
model: main
mode: read
tools: []
memory: { about: customerId, what: How this customer wants to get our letters. Nothing else., keep: 180d }
input:
  type: object
  properties:
    customerId: { type: string, maxLength: 80 }
    letter: { type: string, maxLength: 20000 }
    outcome: { type: string, maxLength: 1000 }
  required: [customerId, letter, outcome]
output:
  type: object
  properties:
    way: { type: string, enum: [paper, email, phone, unknown] }
    answer: { type: string, minLength: 1, maxLength: 4000 }
  required: [way, answer]
budget: { money: { amount: "0.20", currency: EUR } }
max_model_calls: 10
max_answer_tokens: 3000
max_tool_calls: 10
timeout: 4m
`
const DECISION = '${steps.decide.output'
const FLOW = `id: letter
title: Answer a letter
time_zone: Europe/Berlin
case: { key: "\${input.letterId}", keep: 30d }
triggers: [{ id: by-hand, kind: manual }]
input:
  type: object
  properties:
    letterId: { type: string, minLength: 1, maxLength: 80 }
    customerId: { type: string, minLength: 1, maxLength: 80 }
    letter: { type: string, maxLength: 20000 }
  required: [letterId, customerId, letter]
steps:
  - id: read-letter
    title: Read the letter
    kind: agent
    agent: letter-reader
    with: { customerId: "\${input.customerId}", letter: "\${input.letter}" }
  - id: invoice
    title: Look at the invoice
    kind: read
    read: get-invoice
    with: { invoiceId: "\${steps.read-letter.output.invoiceId}" }
  - id: decide
    title: Is the refund allowed?
    kind: rule
    rule: refund-allowed
    with: { customerId: "\${input.customerId}", paidBy: "\${steps.invoice.output.customerId}", amount: "\${steps.read-letter.output.amount}", total: "\${steps.invoice.output.total}", refunded: "\${steps.invoice.output.refunded}", currency: "\${steps.invoice.output.currency}", status: "\${steps.invoice.output.status}" }
  - id: allowed
    title: Allowed or not
    kind: choose
    branches:
      - id: yes-book
        title: The refund is allowed
        when: ${DECISION}.allowed}
        steps:
          - id: book
            title: Book the refund
            kind: action
            action: book-refund
            with: { invoiceId: "\${steps.read-letter.output.invoiceId}", amount: "\${steps.read-letter.output.amount}", reason: "\${steps.read-letter.output.reason}" }
            on_failure:
              steps:
                - { id: not-booked, title: Not booked, kind: end, result: not-booked, message: You did not get the money back yet. A person in finance goes on with your case. }
              then: stop
          - id: tell-yes
            title: Write about the money
            kind: agent
            agent: letter-writer
            with: { customerId: "\${input.customerId}", letter: "\${input.letter}", outcome: "The customer gets \${steps.read-letter.output.amount} euros back." }
          - { id: paid, title: Paid back, kind: end, result: paid, message: "\${steps.tell-yes.output.answer}" }
    otherwise:
      steps:
        - id: tell-no
          title: Write why not
          kind: agent
          agent: letter-writer
          with: { customerId: "\${input.customerId}", letter: "\${input.letter}", outcome: "The customer does not get money back. ${DECISION}.reason}" }
        - { id: refused, title: No refund, kind: end, result: refused, message: "\${steps.tell-no.output.answer}" }
deadline: 10d
decides_about: { person: the customer who wrote the letter, review: { by: "role:finance-head", how: Write to the finance department of the shop within 30 days. } }
`
const TESTS: TextFile[] = [
  { path: 'tests/answers-everything.yaml', content: `id: answers-everything
title: Money, a question and a wish in one letter
workflow: letter
start: { ledgerly: { customers: [{ id: cus-1 }], invoices: [{ id: inv-1, customerId: cus-1, total: "120.00", description: Lamp Aurora }] } }
input:
  letterId: letter-20
  customerId: cus-1
  letter: My Lamp Aurora (invoice inv-1) arrived broken and I want my money back. Who repairs this lamp, and how many days does a repair take? Please send me all your letters on paper from now on.
expect:
  result: paid
  actions: [{ action: book-refund, times: 1, with: { invoiceId: inv-1, amount: "120.00" } }]
` },
  { path: 'tests/not-paid-by-then.yaml', content: `id: not-paid-by-then
title: The invoice was never paid
workflow: letter
start: { ledgerly: { customers: [{ id: cus-1 }], invoices: [{ id: inv-1, customerId: cus-1, total: "120.00", status: open, description: Lamp Aurora }] } }
input: { letterId: letter-21, customerId: cus-1, letter: "My Lamp Aurora (invoice inv-1) arrived broken and I want my money back." }
expect:
  result: refused
  actions: [{ action: book-refund, times: 0 }]
` },
]

const RIGHTS = ['book-refund', 'get-invoice'].map((action) => `permit (principal == Workflow::"letter", action == Action::"${action}", resource);\n`).join('\n')

export function lampShop(): TextFile[] {
  const files = [...runnable(), { path: 'policies/letter.cedar', content: RIGHTS }, { path: WRITER, content: AGENT }, { path: 'workflows/letter.yaml', content: FLOW }, ...TESTS]
  const reader = files.find(({ path }) => path === READER)!
  // only the agent that writes looks into the documents
  return withFacts([...withDocuments(files, PAPERS), ...FACTS]).map((file) => (file.path === READER ? reader : file))
}
