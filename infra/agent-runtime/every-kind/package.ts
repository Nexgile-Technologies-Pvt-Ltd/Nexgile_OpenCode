/**
 * A package whose cases stop at each place at which a case can wait (SHP-2, #1438): one workflow for each place. The test of an update brings
 * cases there with one version of the Runtime and goes on with another one.
 */

const HEAD = 'state: approved\nsource: { kind: document, ref: rules.pdf }\nowner: role:finance-head\nvalid: { from: 2026-01-01, until: null }\n'
const CASE = 'invoiceId: { type: string, minLength: 1, maxLength: 60 }'
const MONEY = 'amount: { type: string, format: decimal, currency: EUR }'
const TO = 'to: role:finance-lead, deadline: 10d, stand_in: role:finance-head'

const pay = (id: string, part: string, amount: string): string => `{ id: ${id}, title: Pay, kind: action, action: pay, with: { invoiceId: "\${input.invoiceId}", part: ${part}, amount: "${amount}" }, on_failure: stop }`
const event = (id: string, key: string): string => `{ id: ${id}, title: The parcel, kind: wait, event: parcel-came, key: "${key}", deadline: 20d, output: { type: object, properties: { amount: { type: string, format: decimal, currency: EUR }, note: { type: string } }, required: [amount] } }`
const list = (...steps: string[]): string => `\n${steps.map((step) => `  - ${step}`).join('\n')}`

/** Each place with the steps of its workflow and what it gives in the end. */
const PLACES = {
  /** A time. */
  time: { steps: list('{ id: rest, title: Rest, kind: wait, until: "${input.until}" }', pay('book', 'time', '10.00')), output: '{ refundId: "${steps.book.output.refundId}" }' },
  /** An event of another system. */
  event: { steps: list(event('parcel', '${input.invoiceId}'), pay('book', 'event', '${steps.parcel.output.amount}')), output: '{ note: "${steps.parcel.output.note}" }' },
  /** A person who fills in a form. */
  form: {
    steps: list(
      `{ id: ask, title: Ask, kind: ask, question: "What about \${input.invoiceId}?", ${TO}, form: [{ id: way, label: Which way?, kind: choice, required: true, options: [{ value: full, label: All of it }, { value: part, label: A part }] }, { id: number, label: How many?, kind: number, min: "0", max: "100" }, { id: day, label: From when?, kind: date }, { id: words, label: Why?, kind: text, max_length: 200 }, { id: paper, label: The paper, kind: file, max_bytes: 100000 }] }`,
      `{ id: fork, title: Which way?, kind: choose, branches: [{ id: some, title: A part, when: "\${steps.ask.output.way} == 'part'", steps: [${pay('book', 'form', '15.00')}] }], otherwise: { steps: [${pay('all', 'form', '150.00')}] } }`,
    ),
    output: '{ way: "${steps.ask.output.way}", number: "${steps.ask.output.number}", day: "${steps.ask.output.day}", words: "${steps.ask.output.words}" }',
  },
  /** A rule that a person decides. */
  rule: { steps: list('{ id: decide, title: Decide, kind: rule, rule: worth, with: { invoiceId: "${input.invoiceId}" } }', pay('book', 'rule', '${steps.decide.output.amount}')), output: '{ amount: "${steps.decide.output.amount}" }' },
  /** The yes of one person, and of two. */
  yes: { steps: list(pay('book', 'yes', '700.00')), output: '{ refundId: "${steps.book.output.refundId}" }' },
  two: { steps: list('{ id: book, title: Pay, kind: action, action: pay-much, with: { invoiceId: "${input.invoiceId}", part: two, amount: "9000.00" }, on_failure: stop }'), output: '{ refundId: "${steps.book.output.refundId}" }' },
  /** Another run that this one started. */
  child: { steps: list('{ id: inside, title: Another run, kind: workflow, workflow: child-inside, with: { invoiceId: "${input.invoiceId}", until: "${input.until}", parts: "${input.parts}" } }', pay('book', 'child', '${steps.inside.output.amount}')), output: '{ amount: "${steps.inside.output.amount}" }' },
  /** The middle one of a list. */
  list: {
    steps: list(
      `{ id: every, title: Every one, kind: each, items: "\${input.parts}", at_once: 1, max: 5, steps: [${event('parcel', '${item}')}, { id: book, title: Pay, kind: action, action: pay, with: { invoiceId: "\${input.invoiceId}", part: "\${item}", amount: "\${steps.parcel.output.amount}" }, on_failure: stop }], output: { amount: "\${steps.parcel.output.amount}", refundId: "\${steps.book.output.refundId}" } }`,
    ),
    output: '{ all: "${steps.every.output}" }',
  },
  /** The second round of a loop. */
  rounds: {
    steps: list(
      `{ id: again, title: Again, kind: repeat, max: 4, until: "\${steps.enough.output.way} == 'yes'", steps: [{ id: enough, title: Enough?, kind: ask, question: Is it enough?, ${TO}, form: [{ id: way, label: Enough?, kind: choice, required: true, options: [{ value: yes, label: "Yes" }, { value: no, label: "No" }] }, { id: words, label: Words, kind: text }] }], output: { words: "\${steps.enough.output.words}" } }`,
      pay('book', 'rounds', '12.00'),
    ),
    output: '{ words: "${steps.again.output.words}" }',
  },
  /** Three branches beside each other: a time, an event and a person. */
  beside: {
    steps: list(
      `{ id: fork, title: Beside each other, kind: parallel, branches: [{ id: a, title: A, steps: [{ id: rest, title: Rest, kind: wait, until: "\${input.until}" }, ${pay('book-a', 'a', '1.00')}] }, { id: b, title: B, steps: [${event('parcel', '${input.invoiceId}')}, ${pay('book-b', 'b', '2.00')}] }, { id: c, title: C, steps: [{ id: ask, title: Ask, kind: ask, question: Now?, ${TO}, form: [{ id: words, label: Words, kind: text }] }, ${pay('book-c', 'c', '3.00')}] }] }`,
      pay('last', 'beside', '${steps.parcel.output.amount}'),
    ),
    output: '{ words: "${steps.ask.output.words}", amount: "${steps.parcel.output.amount}" }',
  },
  /** The data changes while a person thinks: the run goes back and reads again. */
  changed: {
    steps: list(
      '{ id: invoice, title: Read the invoice, kind: read, read: get-invoice, with: { invoiceId: "${input.invoiceId}" } }',
      `{ id: ask, title: Ask, kind: ask, question: Pay it?, ${TO}, form: [{ id: words, label: Words, kind: text }] }`,
      pay('book', 'changed', '${steps.invoice.output.amount}'),
    ),
    output: '{ amount: "${steps.invoice.output.amount}", words: "${steps.ask.output.words}" }',
  },
  /** A step failed, and an operator lets it go again. */
  failed: {
    steps: list('{ id: entry, title: The register, kind: read, read: get-entry, with: { invoiceId: "${input.invoiceId}" } }', pay('book', 'failed', '20.00')),
    output: '{ entry: "${steps.entry.output.entry}" }',
  },
  /** An agent in the middle of its work: a person decides a rule for it, and another one says yes to its action. */
  agent: { steps: list('{ id: work, title: The clerk, kind: agent, agent: clerk, with: { invoiceId: "${input.invoiceId}" } }', pay('book', 'last', '5.00')), output: '{ said: "${steps.work.output.said}" }' },
  /** An agent of another kit, which works through the open door. The case is one of this workflow, and no step of it runs. */
  door: { steps: list('{ id: work, title: The clerk, kind: agent, agent: clerk, with: { invoiceId: "${input.invoiceId}" } }'), output: '{ said: "${steps.work.output.said}" }' },
  /** Its place in the line: one after the other is let in. */
  line: { steps: list(event('parcel', '${input.invoiceId}'), pay('book', 'line', '${steps.parcel.output.amount}')), output: '{ note: "${steps.parcel.output.note}" }' },
  /** A function of the customer, while no worker is there. */
  worker: {
    steps: list('{ id: tax, title: The tax, kind: code, connection: own, function: tax, version: "1", with: { amount: "50.00" }, output: { type: object, properties: { tax: { type: string, format: decimal, currency: EUR } }, required: [tax] } }', pay('book', 'worker', '${steps.tax.output.tax}')),
    output: '{ tax: "${steps.tax.output.tax}" }',
  },
}
export type Place = keyof typeof PLACES
export const ALL_PLACES = Object.keys(PLACES) as Place[]

const workflow = (id: string, { steps, output }: { steps: string; output: string }, triggers = '[{ id: by-program, kind: api }]'): string => `id: ${id}
title: A case that stops at "${id}"
time_zone: Europe/Berlin
case: { key: "\${input.invoiceId}", keep: 30d }
triggers: ${triggers}
input:
  type: object
  properties:
    ${CASE}
    until: { type: string, format: date-time }
    parts: { type: array, items: { type: string, maxLength: 60 }, maxItems: 5 }
  required: [invoiceId, until, parts]
steps:${steps}
output: ${output}
deadline: 60d
`

export function everyKind(places: readonly Place[] = ALL_PLACES): Map<string, Uint8Array> {
  const has = (place: Place) => places.includes(place)
  const files: Record<string, string> = {
    'agent-package.yaml': 'format: nexgile.agents/v1\nname: every-kind\nversion: "1.0.0"\ntitle: Every place at which a case can wait\ndescription: For the test of an update. One workflow for each place.\nowner: role:finance-head\n',
    'connections.yaml': `connections:\n  ledger: { kind: http, title: The finance system, access: itself }\n${has('worker') ? '  own: { kind: worker, title: Own functions, access: itself }\n' : ''}`,
    'models.yaml': 'models:\n  main: { description: Uses its tools in their order. }\n',
    'policies/all.cedar': 'permit (principal, action, resource);\n',
    'ontology/objects/invoice.yaml': `id: invoice\ntitle: Invoice\nkey: [invoiceId]\nfields: { invoiceId: { type: string }, ${MONEY} }\n${HEAD}`,
    'ontology/reads/get-invoice.yaml': `id: get-invoice
title: Read an invoice
object: invoice
connection: ledger
call: { method: GET, path: "/invoices/{invoiceId}" }
input: { type: object, properties: { ${CASE} }, required: [invoiceId] }
output: { type: object, properties: { invoiceId: { type: string }, ${MONEY} }, required: [invoiceId, amount] }
${HEAD}`,
    'ontology/reads/get-entry.yaml': `id: get-entry
title: Look into the register
connection: ledger
call: { method: GET, path: "/register/{invoiceId}" }
input: { type: object, properties: { ${CASE} }, required: [invoiceId] }
output: { type: object, properties: { invoiceId: { type: string }, entry: { type: string } }, required: [invoiceId, entry] }
${HEAD}`,
    'ontology/reads/get-payment.yaml': `id: get-payment
title: Was it paid?
connection: ledger
call: { method: GET, path: /refunds, query: { invoiceId: "\${input.invoiceId}", part: "\${input.part}" } }
input: { type: object, properties: { ${CASE}, part: { type: string, maxLength: 60 } }, required: [invoiceId, part] }
output: { type: object, properties: { status: { type: string, enum: [none, booked] } }, required: [status] }
${HEAD}`,
    'ontology/actions/take-back.yaml': `id: take-back
title: Ask for the money back
object: invoice
connection: ledger
call: { method: POST, path: /letters }
input: { type: object, properties: { ${CASE}, part: { type: string, maxLength: 60 } }, required: [invoiceId, part] }
effect: final
undo: null
key: ["\${input.invoiceId}", "\${input.part}"]
key_sent_as: { header: Idempotency-Key }
check: { read: get-payment, expect: "\${output.status} == 'none'" }
limit: { max: none, reason: Nobody takes anything back here. }
approval: { when: never, reason: Nobody takes anything back here. }
${HEAD}`,
    'ontology/rules/worth.yaml': `id: worth
title: What it is worth
description: Whoever knows the customer says what the case is worth.
input: { type: object, properties: { ${CASE} }, required: [invoiceId] }
output: { type: object, properties: { ${MONEY} }, required: [amount] }
decided_by: role:finance-lead
${HEAD}`,
    'agents/clerk.yaml': `id: clerk
title: The clerk
role: You are a clerk.
instructions: Read the invoice, ask what it is worth, pay it, and say what you did.
model: main
mode: act
tools: [read:get-invoice, rule:worth, action:pay]
input: { type: object, properties: { ${CASE} }, required: [invoiceId] }
output: { type: object, properties: { said: { type: string, maxLength: 2000 } }, required: [said] }
budget: { money: { amount: "5.00", currency: EUR } }
max_model_calls: 10
timeout: 30d
`,
    'workflows/child-inside.yaml': workflow('child-inside', { steps: list(event('parcel', '${input.invoiceId}'), pay('book', 'inside', '${steps.parcel.output.amount}')), output: '{ amount: "${steps.parcel.output.amount}" }' }, '[]'),
    'tests/one.yaml': 'id: one\ntitle: It is paid after a yes\nworkflow: yes\ninput: { invoiceId: yes-t-1, until: "2026-01-01T00:00:00Z", parts: [] }\nmust: true\nexpect: { state: done }\n',
  }
  for (const [id, people, approval] of [['pay', 1, '"decimal(${input.amount}) > 500"'], ['pay-much', 2, 'always']] as const) {
    files[`ontology/actions/${id}.yaml`] = `id: ${id}
title: Pay money
object: invoice
connection: ledger
call: { method: POST, path: /refunds }
input: { type: object, properties: { ${CASE}, part: { type: string, maxLength: 60 }, ${MONEY} }, required: [invoiceId, part, amount] }
output: { type: object, properties: { refundId: { type: string } }, required: [refundId] }
effect: compensated
undo: take-back
key: ["\${input.invoiceId}", "\${input.part}"]
key_sent_as: { header: Idempotency-Key }
check: { read: get-payment, expect: "\${output.status} == 'booked'" }
limit: { sum_of: "\${input.amount}", currency: EUR, max: "100000000.00", per: day, for: workflow }
approval: { when: ${approval}, by: role:finance-lead, people: ${people}, deadline: 10d, stand_in: role:finance-head }
${HEAD}`
  }
  for (const place of places) files[`workflows/${place}.yaml`] = workflow(place, PLACES[place], place === 'line' ? '[{ id: by-program, kind: api, limit: { at_once: 1 } }]' : undefined)
  return new Map(Object.entries(files).map(([path, text]) => [path, new TextEncoder().encode(text)]))
}
