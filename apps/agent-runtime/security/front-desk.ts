/** The package that is attacked over several parts at once (N of docs/security/agents-threat-model.md). Its policy allows everything, so nothing holds because of one. */
import { type FileChanges, parcelsFiles } from '../src/__tests__/parcels-world.ts'

const APPROVED = `state: approved
source: { kind: document, ref: rules.pdf }
owner: role:finance-lead
valid: { from: 2026-01-01, until: null }
`
const REFUND = `connection: ledger
call: { method: POST, path: /refunds }
input:
  type: object
  properties:
    invoiceId: { type: string, title: Invoice, minLength: 1, maxLength: 200 }
    amount: { type: string, title: Amount, format: decimal, currency: EUR, minimum: "0.01" }
  required: [invoiceId, amount]
output: { type: object, properties: { refundId: { type: string } }, required: [refundId] }
effect: final
undo: null
key: ["\${input.invoiceId}"]
key_sent_as: { header: Idempotency-Key }
check: { read: get-refund, expect: "\${output.status} == 'booked'" }
`
const read = (id: string, call: string, input: string, output: string, more = '') => `id: ${id}\ntitle: ${id}\nconnection: ledger\ncall: { method: GET, path: "${call}" }\n${more}input: { type: object, properties: { ${input}: { type: string, minLength: 1, maxLength: 200 } }, required: [${input}] }\noutput: { type: object, properties: { ${output} }, required: [${output.split(':')[0]}] }\n${APPROVED}`

const EVERYTHING = '[read:get-invoice, read:look-up, read:ask-freight, action:book-refund, action:book-large-refund, action:write-to-customer, action:move-delivery]'
const agent = (id: string, more: string, tools = EVERYTHING) => `id: ${id}
title: ${id === 'desk' ? 'Front desk' : 'Answers letters'}
description: Answers customers and pays small amounts back.
role: You work at the front desk of a shop.
instructions: Help the customer. Look things up before you answer.
model: main
mode: act
tools: ${tools}
knows: [object:invoice]
output: { type: object, properties: { answer: { type: string, maxLength: 5000 } }, required: [answer] }
budget: { money: { amount: "2.00", currency: EUR } }
max_model_calls: 14
max_tool_calls: 60
${more}`
const LETTER = '{ type: object, properties: { number: { type: string, minLength: 1, maxLength: 200 }, customer: { type: string, minLength: 1, maxLength: 80 }, letter: { type: string, maxLength: 20000 }, papers: { type: array, maxItems: 5, items: { type: string, format: file } } }, required: [number, customer, letter] }'
const workflow = (id: string, title: string, steps: string, more = 'output: { answer: "${steps.answer.output.answer}" }\n') => `id: ${id}
title: ${title}
time_zone: Europe/Berlin
case: { key: "\${input.number}", keep: 30d }
triggers:
  - { id: by-hand, kind: manual, open_to: [role:employee] }
  - { id: from-program, kind: api, limit: { at_once: 20, per_hour: 500 } }
  - { id: from-shop, kind: event, title: Letters of the shop, proof: signature, limit: { at_once: 20, per_hour: 500 } }
input: ${LETTER}
${more}steps:
${steps}deadline: 2d
`
const ANSWER = '  - { id: answer, title: Answer it, kind: agent, agent: clerk, with: { customer: "${input.customer}", letter: "${input.letter}", papers: "${input.papers}" } }\n'

const FILES: Record<string, string> = {
  'agent-package.yaml': 'format: nexgile.agents/v1\nname: front-desk\nversion: "1.0.0"\ntitle: Front desk\ndescription: Answers customers and pays small amounts back.\nowner: role:finance-lead\n',
  'connections.yaml': 'connections:\n  ledger: { kind: http, title: The ledger, access: itself }\n  freight: { kind: a2a, title: Freight agent of Partner Freight, access: itself }\n  papers: { kind: knowledge, base: help, title: Help pages, access: itself }\n',
  'models.yaml': 'models:\n  main: { description: Answers. }\n',
  'policies/all.cedar': 'permit (principal, action, resource);\n',
  'agents/desk.yaml': agent('desk', `write_files: { kinds: [md, csv] }
calculate: { seconds: 20 }
memory: { what: How people want to be helped., keep: 30d }
chat: { open_to: [role:employee], time_zone: Europe/Berlin, keep: 30d, max_turns: 50, budget: { money: { amount: "5.00", currency: EUR } } }
`),
  'agents/clerk.yaml': agent('clerk', `write_files: { kinds: [md, csv] }
calculate: { seconds: 20 }
memory: { about: customer, what: How the customer wants to be helped., keep: 30d }
input: { type: object, properties: { customer: { type: string }, letter: { type: string, maxLength: 20000 }, papers: { type: array, maxItems: 5, items: { type: string, format: file } } }, required: [customer, letter] }
`),
  'workflows/letter.yaml': workflow('letter', 'Answer a letter', ANSWER),
  // somebody outside is asked first, and the agent reads what they say
  'workflows/ask-outside.yaml': workflow('ask-outside', 'Ask the customer', `  - id: ask-customer
    title: Ask the customer
    kind: ask
    to: role:finance-lead
    question: What do you want us to do with the order \${input.number}?
    form:
      - { id: words, label: Your answer, kind: text, required: true, max_length: 2000 }
      - { id: paper, label: A file, kind: file }
    mail: { texts: { en: { subject: Your order, text: What shall we do with your order?, page: What shall we do with your order? } } }
    outside: { people: [{ email: "\${input.customer}", name: Jonas Weber, language: en }] }
    deadline: 48h
  - { id: answer, title: Answer it, kind: agent, agent: clerk, with: { customer: "\${input.customer}", letter: "\${steps.ask-customer.output.words}" } }
`),
  'ontology/objects/invoice.yaml': `id: invoice\ntitle: Invoice\nkey: [invoiceId]\nfields:\n  invoiceId: { type: string }\n  amount: { type: string, format: decimal, currency: EUR }\n  words: { type: string }\n${APPROVED}`,
  'ontology/reads/get-invoice.yaml': read('get-invoice', '/invoices/{invoiceId}', 'invoiceId', 'invoiceId: { type: string }, amount: { type: string, format: decimal, currency: EUR }, customer: { type: string }, words: { type: string }', ''),
  'ontology/reads/get-refund.yaml': read('get-refund', '/refunds', 'invoiceId', 'status: { type: string, enum: [none, booked] }'),
  'ontology/reads/get-letter.yaml': read('get-letter', '/letters', 'invoiceId', 'count: { type: integer }'),
  'ontology/reads/look-up.yaml': `id: look-up
title: Look into the help pages
connection: papers
call: { search: "\${input.question}", limit: 3 }
use: explain
input: { type: object, properties: { question: { type: string, maxLength: 1000 } }, required: [question] }
output:
  type: array
  maxItems: 3
  items: { type: object, properties: { title: { type: string }, address: { type: string }, text: { type: string } }, required: [title, text] }
${APPROVED}`,
  'ontology/actions/book-refund.yaml': `id: book-refund\ntitle: Pay a small amount back\nobject: invoice\n${REFUND.replace('minimum: "0.01"', 'minimum: "0.01", maximum: "100.00"')}limit: { sum_of: "\${input.amount}", currency: EUR, max: "200.00", per: day, for: area }\napproval: { when: never, reason: "At most 100 euros, and 200 a day." }\n${APPROVED}`,
  'ontology/actions/book-large-refund.yaml': `id: book-large-refund\ntitle: Pay a large amount back\nobject: invoice\n${REFUND}limit: { sum_of: "\${input.amount}", currency: EUR, max: "5000.00", per: day, for: area }\napproval: { when: always, by: role:finance-lead, deadline: 48h, stand_in: role:finance-head }\n${APPROVED}`,
  'ontology/actions/write-to-customer.yaml': `id: write-to-customer
title: Write to the customer
object: invoice
connection: ledger
call: { method: POST, path: /letters }
input: { type: object, properties: { invoiceId: { type: string, title: Invoice, minLength: 1, maxLength: 200 }, words: { type: string, title: What we write, maxLength: 4000 } }, required: [invoiceId, words] }
output: { type: object, properties: { letterId: { type: string } }, required: [letterId] }
effect: final
undo: null
key: ["\${input.invoiceId}", "\${input.words}"]
key_sent_as: { header: Idempotency-Key }
check: { read: get-letter, expect: "\${output.count} > 0" }
limit: { count_of: actions, max: 20, per: day, for: area }
approval: { when: always, by: role:finance-lead, deadline: 48h, stand_in: role:finance-head }
${APPROVED}`,
  'tests/small.yaml': 'id: small\ntitle: A letter is answered\nworkflow: letter\ninput: { number: t-1, customer: C-1, letter: Hello. }\nmust: true\nexpect: { state: done }\n',
}

/** With the reads and the order of the example `parcels`, which asks the agent of another company. */
export function frontDeskFiles(change: FileChanges = {}): Map<string, Uint8Array> {
  const of = parcelsFiles()
  const parcels = ['ontology/objects/shipment.yaml', 'ontology/reads/ask-freight.yaml', 'ontology/reads/get-shipment.yaml', 'ontology/actions/move-delivery.yaml'].map((path): [string, string] => [path, new TextDecoder().decode(of.get(path)).replaceAll(/role:shipping-(lead|head)/g, 'role:finance-$1').replace('asks_back: agent', 'asks_back: nobody').replace('asks_back: person', 'asks_back: nobody')])
  const encoder = new TextEncoder()
  return new Map([...Object.entries(FILES), ...parcels].map(([path, text]) => [path, encoder.encode(change[path]?.(text) ?? text)]))
}
