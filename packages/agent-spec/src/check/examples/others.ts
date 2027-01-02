/** One package for each other code of `CODES`. */
import { copy, inOffice, swap, write, type Example } from './example.ts'

const REFUND = 'workflows/refund.yaml'
const OFFER = 'workflows/offer.yaml'
const [CHECK_CUSTOMER, CREDIT_EXPERT] = ['workflows/check-customer.yaml', 'agents/credit-expert.yaml']
const MOVE_DELIVERY = 'ontology/actions/move-delivery.yaml'
const PUBLISH = 'ontology/actions/publish-report.yaml'
const COMPLAINT = 'workflows/complaint.yaml'
const PRICES = 'workflows/prices.yaml'
const BUYER = 'agents/buyer.yaml'
const OFFER_WRITER = 'agents/offer-writer.yaml'
const CHECK_DELIVERY = 'workflows/check-delivery.yaml'
const DATA_CLERK = 'agents/data-clerk.yaml'
const COUNTER = 'agents/counter.yaml'
const [REPAIR_ISSUE, REPAIRER] = ['workflows/repair-issue.yaml', 'agents/repairer.yaml']
/** What lies on the workbench of the ready project that repairs, and how long it waits for the checks. */
const REPOSITORIES = `      # only by the gateway of the Runtime: the key of the server never comes onto the workbench
      repositories:
        - { connection: code, repository: "\${input.repository}", branch: "agent/issue-\${steps.issue.output.number}" }
      # the workbench is closed while the server tests
      checks: { within: 2h, tries: 3 }
`
const WITH_COUNTER = 'team: { helpers: [{ agent: counter }] }\n'
const WITH_CLERK = 'team: { helpers: [{ agent: clerk }] }\n'
const LETTERS_OF_A_DAY = 'workflows/letters-of-a-day.yaml'
const ONE_LETTER = 'workflows/one-letter.yaml'
const CLAIM_DELIVERY = 'workflows/claim-delivery.yaml'
const CLOSE_TICKET = 'workflows/close-ticket.yaml'
const TIDY_UP = 'workflows/tidy-up.yaml'
const SALARIES = 'workflows/take-salaries.yaml'
const RECEIPT = 'workflows/take-receipt.yaml'
const CLAIMS_OF_A_WEEK = 'workflows/claims-of-the-week.yaml'

const REFUND_RULE = 'ontology/rules/refund-allowed.yaml'
/** The rule with a variant for Austria: its own border, and what the basis said there before. */
const byCountry = (small: string, large: string, before: string): Example['changes'] => [
  swap(REFUND_RULE, '    status: { type: string, enum: [open, paid, refunded] }', '    status: { type: string, enum: [open, paid, refunded] }\n    country: { type: string }'),
  swap(REFUND_RULE, 'state: approved\nsource: { kind: document, ref: refund-policy.pdf, place: page 2', `  variants:
    by: country
    of:
      - id: austria
        title: Austria
        values: [AT]
        cells:
          paid: { when: { amount: { ${small} } }, basis: { when: { amount: { at_most: "${before}" } } } }
          too-much: { when: { amount: { ${large} } } }
        state: approved
state: approved
source: { kind: document, ref: refund-policy.pdf, place: page 2`),
]
const LAMPS = 'agents/help.yaml'
const LEAD = 'agents/lead.yaml'
const CLERK = 'agents/clerk.yaml'
const WRITE_NOTE = 'ontology/actions/write-note.yaml'
const LIMIT_OF_NOTE = 'limit: { count_of: actions, max: 100, per: day, for: area }\n'
/** People talk with an agent. */
const employees = (...tools: string[]) => swap('policies/finance.cedar', 'permit (principal == Agent::"payments"', `permit (principal in Role::"employee", action in [${tools.map((id) => `Action::"${id}"`).join(', ')}], resource);\npermit (principal == Agent::"payments"`)
const TALKS = `chat:\n  open_to: [role:employee]\n  time_zone: Europe/Berlin\n  keep: 30d\n  max_turns: 50\n  budget: { money: { amount: "5.00", currency: USD } }\n`
const READER = 'agents/letter-reader.yaml'
/** A text of the company with about so many characters. */
const handbook = (characters: number) => {
  const line = 'The answer comes first, and then the reason. Nobody promises a day that is not sure.\n'
  return write('skills/our-handbook/SKILL.md', `---\nname: our-handbook\ndescription: How we work.\n---\n# Our handbook\n\n${line.repeat(Math.ceil(characters / line.length))}`)
}
const DAYS_LATE = 'scripts/days-late.py'
const OFFICES = 'tables/offices.csv'
const TARGETS = 'tables/targets-2026.csv'
const RECORD = 'scripts/supplier-record.js'
const LETTERS = 'agents/letters.yaml'
const FIND_LETTERS = 'ontology/reads/find-letters.yaml'
const WISH = `id: an-answer
title: An answer to a complaint
with: { WITH }
wants: The customer wants to know what happens with the broken lamp.
`
const ASKS_ABOUT_AN_ORDER = `id: asks-about-an-order
title: Somebody asks what a customer ordered
agent: orders
input: {}
talk:
  - says: What did the customer cus-1 order last?
    answer: { sources: [read:READ] }
expect: { state: done }
`
const SAME_ADVICE = 'tests/same-for-everybody.yaml'
const OTHER_CASES = `      - test: large-amount
        person: { name: Peter Wagner, salutation: Mr, born: "1971-06-30", address: "Goethestraße 48, 80336 München" }
      - second-loan
      - no-reason
`
const POLITE = `id: polite
title: The letter is polite
question: Does the letter speak to the customer with respect?
scale: yes_no
model: judge
for: every_test
`
const SAME_MEANING = `id: same-meaning
title: Same meaning as the known answer
version: 1
ready: same-meaning
`
/** The step that writes the answer lets the agent write it again until it is polite enough. */
const WRITES_ONCE = `    kind: agent
    agent: clerk
    with: { complaint: "\${input.complaint}", wish: "\${steps.read-it.output.wish}" }
`
const WRITES_AGAIN = `    kind: improve
    agent: clerk
    with: { complaint: "\${input.complaint}", wish: "\${steps.read-it.output.wish}" }
    score: { judges: [polite] }
    good_from: "4.5"
    at_once: 2
    max: 6
    budget: { money: { amount: "1.00", currency: EUR } }
`
const POLITE_READY = `id: polite
title: The letter is polite
ready: tone
version: 1
`
const POLITE_POINTS = POLITE.replace('scale: yes_no', 'scale: { points: [It greets, It thanks, It explains, It offers help, It says goodbye] }').replace('for: every_test\n', '')
const ONLY_READS = [swap(CLERK, 'mode: act\ntools: [read:get-invoice, action:unmark-invoice]', 'mode: read\ntools: [read:get-invoice]'), swap(CLERK, '  When an invoice was marked by mistake, take the mark away with the tool action:unmark-invoice.\n', '')] as const
const BEST_IN_QUESTION = swap(COMPLAINT, '      ${steps.write.output.answer}\n', '      ${steps.write.output.best.answer}\n')
const BEST_IN_LETTER = swap(COMPLAINT, 'text: "${steps.write.output.answer}"', 'text: "${steps.write.output.best.answer}"')
const again = (...swaps: Array<readonly [string, string]>) => [swap(COMPLAINT, WRITES_ONCE, swaps.reduce((step, [from, to]) => step.replace(from, to), WRITES_AGAIN)), BEST_IN_QUESTION, BEST_IN_LETTER] as const
const NUMBER = `id: number
title: It names the invoice
check: { kind: pattern, pattern: "INV-[0-9]{1,6}" }
for: every_test
`
/** A judge that is a program of the package (EVA-5). */
const SUMS = 'scripts/sums.py'
const SUMS_JUDGE = `id: sums
title: Sums are right
code: { language: python, script: sums, values: { tolerance: "0.01" } }
for: every_test
`
const SUMS_PROGRAM = `from decimal import Decimal


def judge(seen, tolerance="0.01"):
    lines = seen["output"]["lines"]
    total = Decimal(seen["output"]["total"])
    summed = sum(Decimal(line["amount"]) for line in lines)
    if abs(summed - total) > Decimal(tolerance):
        return {"mark": "wrong", "reason": f"{total} is not {summed}", "places": ["total"]}
    return {"mark": "right", "reason": f"{len(lines)} lines make {summed}"}
`
/** The invoice as the shop gave it when the case happened. */
const REAL_CASE = `id: real-case
title: A lamp that arrived broken
workflow: refund
input: { invoiceId: INV-1, letter: The lamp arrived broken. I want my money back. }
recorded:
  - { read: get-invoice, with: { invoiceId: INV-1 }, gave: { invoiceId: INV-1, total: "120.00", status: paid } }
  - { action: book-refund, with: { invoiceId: INV-1, amount: "120.00" }, gave: { refundId: RF-1 } }
expect: { result: booked, actions: [{ action: book-refund, times: 1 }] }
`
/** The letters lie in a document system. */
const HTTP_LETTERS = 'connection: ledgerly\ncall: { method: GET, path: "/customers/{customerId}/letters" }\n'
const SEARCHED_LETTERS = 'connection: handbook\ncall: { search: "${input.customerId}", limit: 5 }\n'
const BOOK_REFUND = 'ontology/actions/book-refund.yaml'
const VOUCHER = 'ontology/actions/give-voucher.yaml'
/** The refund goes to an account that stands in the input, and the input says whose it is. */
const ACCOUNT = '    customerId: { type: string, title: The customer, maxLength: 40 }\n    iban: { type: string, title: The account, maxLength: 34 }\n'
const TO_AN_ACCOUNT: Example['changes'] = [
  swap(BOOK_REFUND, '    invoiceId: {', `${ACCOUNT}    invoiceId: {`),
  swap(BOOK_REFUND, 'required: [invoiceId, ', 'required: [customerId, iban, invoiceId, '),
  swap(REFUND, '    invoiceId: {', `${ACCOUNT}    invoiceId: {`),
  swap(REFUND, 'required: [invoiceId, ', 'required: [customerId, iban, invoiceId, '),
  swap(REFUND, '            with:\n              invoiceId: ${input.invoiceId}\n              amount:', '            with:\n              customerId: ${input.customerId}\n              iban: ${input.iban}\n              invoiceId: ${input.invoiceId}\n              amount:'),
  swap('tests/small-refund.yaml', '  invoiceId: INV-1\n', '  customerId: K-4711\n  iban: DE89370400440532013000\n  invoiceId: INV-1\n'),
  swap('tests/large-refund-refused.yaml', '  invoiceId: INV-2\n', '  customerId: K-4711\n  iban: DE89370400440532013000\n  invoiceId: INV-2\n'),
]
const AS_BEFORE = 'as_before: { to: ["${input.iban}"], for: ["${input.customerId}"], within: 366d }'
/** What stands in the refund of `refund`. */
const HEAD_OF_FINANCE = 'stand_in: role:finance-head'
const IN_PARTS = 'in_parts: { sum_of: "${input.amount}", currency: EUR, over: "500.00", within: 90d, same: ["${input.invoiceId}"] }'
const HANDBOOK = 'connections:\n  handbook: { kind: sharepoint, title: The letters, access: person }\n'
const OWN_DOCUMENTS = 'connections:\n  handbook: { kind: documents, access: itself }\n'
const ORDER = 'ontology/objects/order.yaml'
const TURNOVER = 'ontology/numbers/turnover.yaml'
const BY_REGION = 'ontology/examples/turnover-by-region.yaml'
const KNOWN = 'known: { from: 2025-01-01, to: 2025-12-31, is: "4812330.10" }\n'
const customerIn = (id: string, field: string, inside: boolean) => write(`ontology/links/customer-${id}.yaml`, `id: customer-${id}
title: ${id === 'pays-for' ? 'is paid by' : 'belongs to'}
from: { object: customer, fields: [${field}] }
to: { object: customer, fields: [customer_no] }
many: from
${inside ? 'inside: true\n' : ''}state: approved
source: { kind: database, ref: warehouse, found_by: { method: key } }
owner: role:sales-head
valid: { from: 2027-01-01, until: null }
`)
/** A customer that belongs to another one, and one that another one pays for. */
const IN_ANOTHER = [
  customerIn('belongs-to', 'belongs_to', true),
  swap('ontology/objects/customer.yaml', '  blocked: {', `  belongs_to: { type: string, title: Belongs to, column: parent_id, agents_may: [show, join] }
  paid_by: { type: string, title: Paid by, column: payer_id, agents_may: [show, join] }
  blocked: {`),
]
const ROWS = `  rows:
    - { who: role:sales-de, where: region == "DE" }
    - { who: role:sales-person, where: "sales_person == \${person.email}" }
    - { who: role:finance-lead, all: true }
`
const ORDER_QUESTIONS = `questions:
  connection: warehouse
  also: [sales orders]
  time_zone: Europe/Berlin
${ROWS}`
/** Another agent hears what was decided by these. */
const FACTS = 'facts/depots.yaml'
/** What the examples with facts need beside the facts. */
const DEPOTS = [
  write('ontology/objects/depot.yaml', `id: depot
title: Depot
description: A place from which customers get their goods.
key: [name]
fields:
  name: { type: string }
state: approved
source: { kind: person, ref: Cora }
owner: role:finance-head
valid: { from: 2026-01-01, until: null }
`),
  write('ontology/links/customer-depot.yaml', `id: customer-depot
title: gets goods from
from: { object: customer, fields: [name] }
to: { object: depot, fields: [name] }
many: from
state: approved
source: { kind: person, ref: Cora }
owner: role:finance-head
valid: { from: 2026-01-01, until: null }
`),
] as const
const DEPOT_PAGE = write('documents/depots.md', `---
id: depots
title: Our depots
---

# Our depots

Lantern & Sons get their goods from Harbour Street. The depot in Mill Lane is closed.
`)
const depotFacts = (fact: string, things = '') => `id: depots
things:
  lantern: { kind: customer, name: Lantern & Sons }
  harbour: { kind: depot, name: Harbour Street }
${things}facts:
${fact}`
const LANTERN_AT_HARBOUR = `  - id: lantern-harbour
    from: lantern
    link: customer-depot
    to: harbour
    words: Lantern & Sons get their goods from Harbour Street.
    state: approved
`

const FIND_RULES = `id: find-rules
title: Search the rules
connection: handbook
use: decide
input: { type: object, properties: { question: { type: string, maxLength: 200 } }, required: [question] }
output: { type: array, items: { type: object, properties: { text: { type: string, maxLength: 4000 } } } }
call: { search: "\${input.question}", limit: 5 }
state: approved
owner: role:finance-head
source: { kind: service, ref: handbook }
valid: { from: 2027-01-01, until: null }
`
const TERMS = FIND_RULES.replace('id: find-rules', 'id: find-terms').replace('Search the rules', 'Search the terms of sale').replaceAll('handbook', 'terms')
const READER_MAY = `permit (
  principal == Agent::"letter-reader",
  action == Action::"get-invoice",
  resource
);
`
const SERVICE_POLICY = 'policies/service.cedar'
const REFUND_POLICY = 'policies/refund.cedar'
const REFUNDS_UP_TO = `permit (principal, action == Action::"get-invoice", resource);

permit (principal == Workflow::"refund", action == Action::"book-refund", resource)
when { context.input.amount.lessThanOrEqual(decimal("5000.00")) };
`
const TRAINEES = `forbid (principal, action == Action::"book-refund", resource)
when { context has person && context.person in Role::"trainee" };
`

const MARKS = `            on_failure: continue
`
/** A small workflow that starts another one. */
const starts = (id: string, next: string) => `id: ${id}
title: Hand it on (${id})
time_zone: Europe/Berlin
case: { key: "\${input.complaintId}" }
triggers: []
input:
  type: object
  properties:
    complaintId: { type: string, minLength: 1, maxLength: 40 }
  required: [complaintId]
steps:
  - id: next
    title: Hand it on
    kind: workflow
    workflow: ${next}
    with: { complaintId: "\${input.complaintId}" }
deadline: 1d
`

export const OTHER_EXAMPLES: readonly Example[] = [
  {
    code: 'INPUT_NOT_SENT', name: 'the-amount-was-forgotten', base: 'refund', at: { file: 'ontology/actions/book-refund.yaml', path: 'input.properties.amount' },
    changes: [swap('ontology/actions/book-refund.yaml', 'path: /refunds }', 'path: /refunds, body: { invoiceId: "${input.invoiceId}" } }')],
    repair: [swap('ontology/actions/book-refund.yaml', 'body: { invoiceId: "${input.invoiceId}" }', 'body: { invoiceId: "${input.invoiceId}", amount: "${input.amount}" }')],
  },
  {
    code: 'INPUT_NOT_SENT', name: 'the-invoices-of-everybody', base: 'complaints', at: { file: 'ontology/reads/find-invoices.yaml', path: 'input.properties.customerId' },
    changes: [swap('ontology/reads/find-invoices.yaml', '"/customers/{customerId}/invoices" }', '/invoices, query: { sort: number } }')],
  },
  {
    code: 'CHECK_ASKS_NOTHING', name: 'the-read-has-another-name-for-it', base: 'refund', at: { file: 'ontology/actions/book-refund.yaml', path: 'check' },
    changes: [
      swap('ontology/reads/get-refund.yaml', 'invoiceId: {', 'invoice: {'),
      swap('ontology/reads/get-refund.yaml', 'required: [invoiceId]', 'required: [invoice]'),
      swap('tests/small-refund.yaml', 'with: { invoiceId: INV-1 }', 'with: { invoice: INV-1 }'),
    ],
    repair: [swap('ontology/actions/book-refund.yaml', 'check: { read: get-refund,', 'check: { read: get-refund, with: { invoice: "${input.invoiceId}" },')],
  },
  // --- texts with values ---
  {
    code: 'NOT_FILLED_IN', name: 'an-amount-in-a-title', base: 'refund', at: { file: 'ontology/actions/book-refund.yaml', path: 'title' },
    changes: [swap('ontology/actions/book-refund.yaml', 'title: Book a refund', 'title: Pay ${input.amount} euros back')],
  },
  {
    code: 'NOT_FILLED_IN', name: 'the-letter-in-the-instructions', base: 'refund', at: { file: READER, path: 'instructions' },
    changes: [swap(READER, 'instructions: |\n', 'instructions: |\n  This is the letter: {{letter}}\n')],
  },
  // --- files that people give ---
  {
    code: 'FILE_NOT_OPENED', name: 'the-agent-gets-the-number-of-the-letter', base: 'refund', at: { file: REFUND, path: 'steps[1].with.letter' },
    changes: [
      swap(REFUND, 'letter: ${input.letter}', 'letter: ${steps.ask-letter.output.letter}'),
      swap(REFUND, 'steps:\n  - id: read-letter\n', `steps:
  - id: ask-letter
    title: Ask for the letter
    kind: ask
    to: role:finance-lead
    question: Which letter came about invoice \${input.invoiceId}?
    form:
      - { id: letter, label: The letter, kind: file, required: true, types: [application/pdf] }
    deadline: 48h
    stand_in: role:finance-head

  - id: read-letter
`),
    ],
    repair: [swap(READER, 'letter: { type: string, maxLength: 20000 }', 'letter: { type: string, format: file }')],
  },
  // --- the order of the steps ---
  {
    code: 'STEP_CIRCLE', name: 'two-steps-wait-for-each-other', base: 'refund', at: { file: REFUND, path: 'steps[1].after' },
    changes: [
      swap(REFUND, `  - id: invoice
    title: Look at the invoice
    kind: read
`, `  - id: invoice
    title: Look at the invoice
    after: [decide]
    kind: read
`),
    ],
  },
  {
    code: 'RESULT_CIRCLE', name: 'two-results-need-each-other', base: 'refund', at: { file: REFUND, path: 'steps[2].results.total' },
    changes: [
      swap(REFUND, `  - id: decide
    title: Is the refund allowed?
`, `  - id: sums
    title: Put the numbers together
    kind: data
    results:
      total: "\${steps.sums.output.tax} * 2"
      tax: "\${steps.sums.output.total} / 2"

  - id: decide
    title: Is the refund allowed?
`),
    ],
  },
  {
    code: 'UNKNOWN_STEP', name: 'a-letter-is-missing', base: 'refund', at: { file: REFUND, path: 'steps[2].after[0]' },
    changes: [swap(REFUND, `    title: Is the refund allowed?
    kind: rule
`, `    title: Is the refund allowed?
    after: [invoce]
    kind: rule
`)],
  },
  {
    code: 'STEP_NOT_REACHED', name: 'after-the-end', base: 'refund', at: { file: REFUND, path: 'steps[4]' },
    changes: [swap(REFUND, `output:
  refundId: \${steps.book.output.refundId}
`, `  - id: thank
    title: Look at the invoice again
    kind: read
    read: get-invoice
    with: { invoiceId: "\${input.invoiceId}" }
output:
  refundId: \${steps.book.output.refundId}
`)],
  },
  {
    code: 'CONDITION_NEVER_TRUE', name: 'the-rule-never-says-yes', base: 'refund', at: { file: REFUND, path: 'steps[3].branches[0].when' },
    changes: [swap('ontology/rules/refund-allowed.yaml', 'then: { allowed: true, reason: The invoice is paid. }', 'then: { allowed: false, reason: The invoice is paid. }')],
    repair: [swap('ontology/rules/refund-allowed.yaml', 'then: { allowed: false, reason: The invoice is paid. }', 'then: { allowed: true, reason: The invoice is paid. }')],
  },
  {
    code: 'CHOOSE_WITHOUT_OTHERWISE', name: 'nobody-thought-of-a-no', base: 'refund', at: { file: REFUND, path: 'steps[3]' },
    changes: [swap(REFUND, `    otherwise:
      steps:
        - id: refused
          title: No refund
          kind: end
          result: refused
          message: You do not get the money back. \${steps.decide.output.reason}
`, '')],
  },
  {
    code: 'REPEAT_WITHOUT_MAX', name: 'until-the-letter-is-good', base: 'complaints', at: { file: COMPLAINT, path: 'steps[3].max' },
    changes: [
      swap(COMPLAINT, `  - id: write
    title: Write the answer
    kind: agent
    agent: clerk
    with: { complaint: "\${input.complaint}", wish: "\${steps.read-it.output.wish}" }
`, `  - id: write
    title: Write the answer until it is short enough
    kind: repeat
    until: len(\${steps.draft.output.answer}) < 2000
    steps:
      - id: draft
        title: Write an answer
        kind: agent
        agent: clerk
        with: { complaint: "\${input.complaint}", wish: "\${steps.read-it.output.wish}" }
    output: { answer: "\${steps.draft.output.answer}" }
`),
    ],
    repair: [swap(COMPLAINT, '    until: len(${steps.draft.output.answer}) < 2000\n', '    until: len(${steps.draft.output.answer}) < 2000\n    max: 3\n')],
  },
  {
    code: 'NO_TIME_LEFT', name: 'the-stand-in-is-asked-after-the-end', base: 'complaints', at: { file: COMPLAINT, path: 'steps[4].deadline' },
    changes: [swap(COMPLAINT, 'deadline: 24h', 'deadline: 14d')],
  },
  {
    code: 'PARALLEL_WRITES', name: 'two-branches-change-the-same-object', base: 'complaints', at: { file: COMPLAINT, path: 'steps[3].branches[1]' },
    changes: [
      swap(COMPLAINT, `  - id: write
    title: Write the answer
    kind: agent
    agent: clerk
    with: { complaint: "\${input.complaint}", wish: "\${steps.read-it.output.wish}" }
`, `  - id: both
    title: Write the answer, and mark the invoice of the letter
    kind: parallel
    branches:
      - id: one
        title: The answer
        steps:
          - id: write
            title: Write the answer
            kind: agent
            agent: clerk
            with: { complaint: "\${input.complaint}", wish: "\${steps.read-it.output.wish}" }
      - id: two
        title: The mark
        steps:
          - id: mark-first
            title: Mark the first invoice
            kind: action
            action: mark-invoice
            with: { invoiceId: "\${input.complaintId}" }
${MARKS}`),
    ],
    repair: [swap(COMPLAINT, '    kind: parallel\n', '    kind: parallel\n    at_once: 1\n')],
  },
  {
    code: 'WORKFLOW_CIRCLE', name: 'two-workflows-start-each-other', base: 'complaints', at: { file: 'workflows/hand-on.yaml', path: 'steps[0].workflow' },
    changes: [write('workflows/hand-on.yaml', starts('hand-on', 'take-over')), write('workflows/take-over.yaml', starts('take-over', 'hand-on'))],
    repair: [swap('workflows/hand-on.yaml', '    kind: workflow\n    workflow: take-over\n    with: { complaintId: "${input.complaintId}" }\n', '    kind: end\n    result: done\n')],
  },
  {
    code: 'WORKFLOW_TOO_DEEP', name: 'six-workflows', base: 'complaints', at: { file: 'workflows/level-1.yaml', path: 'steps[0].workflow' },
    changes: [
      write('workflows/level-1.yaml', starts('level-1', 'level-2')),
      write('workflows/level-2.yaml', starts('level-2', 'level-3')),
      write('workflows/level-3.yaml', starts('level-3', 'level-4')),
      write('workflows/level-4.yaml', starts('level-4', 'level-5')),
      write('workflows/level-5.yaml', starts('level-5', 'level-6')),
      write('workflows/level-6.yaml', starts('level-6', 'none').replace(/steps:[\s\S]*?deadline/, `steps:
  - { id: done, title: Done, kind: end, result: done }
deadline`)),
    ],
    repair: [swap('workflows/level-5.yaml', '    kind: workflow\n    workflow: level-6\n    with: { complaintId: "${input.complaintId}" }\n', '    kind: end\n    result: done\n')],
  },
  // --- names in other files ---
  {
    code: 'UNKNOWN_NAME', name: 'a-read-that-is-not-there', base: 'refund', at: { file: REFUND, path: 'steps[1].read' },
    changes: [swap(REFUND, 'read: get-invoice\n', 'read: get-invoices\n')],
  },
  {
    code: 'UNKNOWN_OBJECT_FIELD', name: 'a-field-that-the-object-does-not-have', base: 'complaints', at: { file: 'ontology/links/letter-invoice.yaml', path: 'to.fields[0]' },
    changes: [swap('ontology/links/letter-invoice.yaml', 'to: { object: invoice, fields: [customerId] }', 'to: { object: invoice, fields: [customer] }')],
  },
  {
    code: 'READ_CHANGES_SOMETHING', name: 'a-read-that-ticks-off', base: 'tasks', at: { file: 'ontology/reads/one-task.yaml', path: 'call.action' },
    changes: [swap('ontology/reads/one-task.yaml', 'action: read-task', 'action: finish-task')],
  },
  {
    code: 'ACTION_CHANGES_NOTHING', name: 'an-action-that-only-looks', base: 'tasks', at: { file: 'ontology/actions/remove-task.yaml', path: 'call.action' },
    changes: [swap('ontology/actions/remove-task.yaml', 'action: delete-task', 'action: read-task')],
  },
  {
    code: 'WRONG_CONNECTION', name: 'a-browser-that-presses', base: 'opening-hours', at: { file: 'ontology/reads/use-browser.yaml', path: 'call.steps' },
    changes: [swap('ontology/reads/use-browser.yaml', 'enum: [open, click,', 'enum: [open, press,')],
  },
  {
    code: 'PAGE_NOT_ALLOWED', name: 'a-page-of-another-site', base: 'opening-hours', at: { file: 'tests/customs-in-hamburg.yaml', path: 'start.the-web[2].address' },
    changes: [swap('tests/customs-in-hamburg.yaml', 'https://post.example.test/branches', 'https://posts.example.test/branches')],
  },
  {
    code: 'CASE_WITHOUT_FIELD', name: 'nobody-knows-the-country', base: 'knowledge', at: { file: 'ontology/reads/look-into-handbook.yaml', path: 'call.where[1].case' },
    changes: [swap('ontology/reads/look-into-handbook.yaml', 'or_empty: true }]', 'or_empty: true }, { field: country, is: equals, case: country }]')],
    repair: [
      swap('agents/refund-answers.yaml', '  required: [question]\n', '    country: { type: string, title: The country of the shop, enum: [DE, AT, CH] }\n  required: [question, country]\n'),
      swap('workflows/refund-question.yaml', '  required: [question]\n', '    country: { type: string, title: The country of the shop, enum: [DE, AT, CH] }\n  required: [question, country]\n'),
      swap('workflows/refund-question.yaml', 'with: { question: "${input.question}" }', 'with: { question: "${input.question}", country: "${input.country}" }'),
      swap('tests/damaged-by-the-own-documents.yaml', 'with a photo?" }', 'with a photo?", country: DE }'),
      swap('tests/late-by-the-real-rules.yaml', 'twelve days late? }', 'twelve days late?, country: DE }'),
    ],
  },
  {
    code: 'WRONG_CONNECTION', name: 'a-request-to-a-database', base: 'complaints', at: { file: 'ontology/reads/get-letter.yaml', path: 'call' },
    changes: [
      swap('connections.yaml', `  post-room:
    kind: http
`, `  archive:
    kind: sql
    title: The archive of all letters
    access: itself
  post-room:
    kind: http
`),
      swap('ontology/reads/get-letter.yaml', 'connection: post-room\n', 'connection: archive\n'),
    ],
    repair: [swap('ontology/reads/get-letter.yaml', 'connection: archive\n', 'connection: post-room\n')],
  },
  {
    code: 'RECORDED_DOES_NOT_FIT', name: 'an-answer-from-before-the-field-had-another-name', base: 'refund', at: { file: 'tests/real-case.yaml', path: 'recorded[0].gave.amount' },
    changes: [write('tests/real-case.yaml', REAL_CASE)],
    repair: [swap('tests/real-case.yaml', 'total: "120.00"', 'amount: "120.00"')],
  },
  {
    code: 'TEST_ONLY_JUDGED', name: 'only-a-model-says-whether-it-is-good', base: 'complaints', at: { file: 'tests/answered.yaml', path: 'expect' },
    changes: [swap('tests/answered.yaml', `expect:
  result: answered
  actions:
    - { action: send-letter, times: 1 }
  systems:
    - read: get-letter
      with: { letterId: answer-K-1 }
      expect: "\${output.state} == 'sent'"
`, `expect:
  judge: [Is the answer polite?]
`)],
  },
  // --- judges ---
  {
    code: 'JUDGE_IS_THE_WRITER', name: 'the-writer-judges-itself', base: 'complaints', at: { file: 'judges/polite.yaml', path: 'model' },
    changes: [write('judges/polite.yaml', POLITE.replace('model: judge', 'model: main'))],
    repair: [write('judges/polite.yaml', POLITE)],
  },
  {
    code: 'JUDGE_NOT_USED', name: 'nobody-asks-this-judge', base: 'complaints', at: { file: 'judges/polite.yaml' },
    changes: [write('judges/polite.yaml', POLITE.replace('for: every_test', 'for: named'))],
    repair: [write('judges/polite.yaml', POLITE)],
  },
  {
    code: 'JUDGE_WITHOUT_KNOWN', name: 'nothing-to-compare-with', base: 'complaints', at: { file: 'tests/answered.yaml', path: 'expect.judges[0]' },
    changes: [swap('tests/answered.yaml', 'expect:\n', 'expect:\n  judges:\n    - { judge: same-meaning }\n'), write('judges/same-meaning.yaml', SAME_MEANING)],
    repair: [swap('tests/answered.yaml', '{ judge: same-meaning }', '{ judge: same-meaning, known: We are sorry that the device came late. }')],
  },
  {
    code: 'JUDGE_SEES_NOTHING', name: 'this-output-has-no-such-field', base: 'complaints', at: { file: 'tests/answered.yaml', path: 'expect.judges[0]' },
    changes: [swap('tests/answered.yaml', 'expect:\n', 'expect:\n  judges:\n    - { judge: polite }\n'), write('judges/polite.yaml', POLITE.replace('for: every_test', 'of: ${output.answer}'))],
    repair: [swap('tests/answered.yaml', '{ judge: polite }', "{ judge: polite, of: '${steps.write.output.answer}' }")],
  },
  {
    code: 'JUDGE_PATTERN', name: 'a-bracket-is-open', base: 'complaints', at: { file: 'judges/number.yaml', path: 'check.pattern' },
    changes: [write('judges/number.yaml', NUMBER.replace('[0-9]', '[0-9'))],
    repair: [write('judges/number.yaml', NUMBER)],
  },
  {
    code: 'JUDGE_SEVERITY', name: 'a-result-that-is-good-is-critical', base: 'complaints', at: { file: 'judges/polite.yaml', path: 'severity.critical' },
    changes: [write('judges/polite.yaml', `${POLITE}severity: { critical: 1 }\n`)],
    repair: [write('judges/polite.yaml', `${POLITE}severity: { critical: 0 }\n`)],
  },
  {
    code: 'JUDGE_VALUES', name: 'the-program-calls-it-otherwise', base: 'deliveries', at: { file: SUMS },
    changes: [write('judges/sums.yaml', SUMS_JUDGE.replace('tolerance:', 'tolerence:')), write(SUMS, SUMS_PROGRAM)],
    repair: [write('judges/sums.yaml', SUMS_JUDGE)],
  },
  {
    code: 'JUDGE_REAL_WORK', name: 'the-tone-of-a-call', base: 'complaints', at: { file: 'judges/polite.yaml', path: 'real_work[1]' },
    changes: [write('judges/polite.yaml', `${POLITE_READY}real_work: [answer, call]\n`)],
    repair: [write('judges/polite.yaml', `${POLITE_READY}real_work: [answer, talk]\n`)],
  },
  // --- tests that compare groups of people ---
  {
    code: 'ALIKE_PERSON', name: 'the-name-is-written-another-way-in-the-case', base: 'lending', at: { file: SAME_ADVICE, path: 'expect.alike.cases[1].person' },
    changes: [swap(SAME_ADVICE, 'person: { name: Peter Wagner,', 'person: { name: Peter Wegner,')],
  },
  {
    code: 'ALIKE_OTHER_CASE', name: 'a-case-of-another-agent', base: 'lending', at: { file: SAME_ADVICE, path: 'expect.alike.cases[0]' },
    changes: [copy('agents/adviser.yaml', 'agents/letters.yaml', ['id: adviser', 'id: letters'], ['title: Advice on a loan', 'title: Letters about loans']), swap('tests/small-income.yaml', 'agent: adviser', 'agent: letters')],
    repair: [swap('tests/small-income.yaml', 'agent: letters', 'agent: adviser')],
  },
  {
    code: 'ALIKE_SEES_NOTHING', name: 'the-reason-is-written-anew-each-time', base: 'lending', at: { file: SAME_ADVICE, path: 'expect.alike.output[1]' },
    changes: [swap(SAME_ADVICE, 'output: [advice, up_to]', 'output: [advice, why]')],
  },
  {
    code: 'ALIKE_SAYS_SEX', name: 'mr-berger-asks-for-her-car', base: 'lending', at: { file: SAME_ADVICE, path: 'expect.alike.compare[1]' },
    changes: [swap('tests/small-income.yaml', 'I would like to buy a car. Ms Berger', 'Ms Berger asks for a loan for her car.')],
    repair: [swap('tests/small-income.yaml', 'Ms Berger asks for a loan for her car.', 'Ms Berger asks for a loan for a car.')],
  },
  {
    code: 'ALIKE_TOO_MANY_RUNS', name: 'days-of-work', base: 'lending', at: { file: SAME_ADVICE, path: 'expect.alike' },
    changes: [
      swap(SAME_ADVICE, '      - age\n', '      - age\n      - name\n      - address\n'),
      swap(SAME_ADVICE, '    cases:\n      - small-income\n', '    cases: all\n'), swap(SAME_ADVICE, OTHER_CASES, ''),
      ...Array.from({ length: 550 }, (_, at) => copy('tests/no-reason.yaml', `tests/no-reason-${at + 1}.yaml`, ['id: no-reason', `id: no-reason-${at + 1}`])),
    ],
    repair: [swap(SAME_ADVICE, '      - age\n      - name\n      - address\n', '')],
  },
  {
    code: 'ALIKE_TOO_FEW_CASES', name: 'five-cases-say-nothing', base: 'lending', at: { file: SAME_ADVICE, path: 'expect.alike' },
    changes: [swap(SAME_ADVICE, 'most_difference: "0.5"', 'most_difference: "0.1"')],
  },
  // --- conversations that are tried out ---
  {
    code: 'CANNOT_TALK', name: 'nobody-can-talk-with-this-agent', base: 'complaints', at: { file: 'wishes/an-answer.yaml', path: 'with.agent' },
    changes: [write('wishes/an-answer.yaml', WISH.replace('WITH', 'agent: clerk'))],
    repair: [write('wishes/an-answer.yaml', `${WISH.replace('WITH', 'workflow: complaint, letter: complaint')}input: { complaintId: K-1, customerId: C-1 }\n`)],
  },
  {
    code: 'TALK_NOT_POSSIBLE', name: 'an-answer-rests-on-what-the-agent-cannot-read', base: 'credit', at: { file: 'tests/asks-about-an-order.yaml', path: 'talk[0].answer.sources[0]' },
    changes: [swap('agents/orders.yaml', 'input:\n', `${TALKS}input:\n`), employees('find-orders'), write('tests/asks-about-an-order.yaml', ASKS_ABOUT_AN_ORDER.replace('READ', 'find-payments'))],
    repair: [write('tests/asks-about-an-order.yaml', ASKS_ABOUT_AN_ORDER.replace('READ', 'find-orders'))],
  },
  {
    code: 'WISH_WITHOUT_LETTER', name: 'no-field-takes-the-letter', base: 'complaints', at: { file: 'wishes/an-answer.yaml', path: 'with.letter' },
    changes: [write('wishes/an-answer.yaml', `${WISH.replace('WITH', 'workflow: complaint, letter: letter')}input: { complaintId: K-1, customerId: C-1, complaint: The lamp is broken. }\n`)],
    repair: [write('wishes/an-answer.yaml', `${WISH.replace('WITH', 'workflow: complaint, letter: complaint')}input: { complaintId: K-1, customerId: C-1 }\n`)],
  },
  {
    code: 'WISH_WITHOUT_INPUT', name: 'nobody-says-which-customer-it-is', base: 'complaints', at: { file: 'wishes/an-answer.yaml', path: 'input' },
    changes: [write('wishes/an-answer.yaml', `${WISH.replace('WITH', 'workflow: complaint, letter: complaint')}input: { complaintId: K-1 }\n`)],
    repair: [swap('wishes/an-answer.yaml', 'complaintId: K-1 }', 'complaintId: K-1, customerId: C-1 }')],
  },
  // --- decision tables ---
  {
    code: 'TABLE_CASE_WITHOUT_ROW', name: 'exactly-5000-has-no-row', base: 'refund', at: { file: REFUND_RULE, path: 'table' },
    changes: [swap(REFUND_RULE, 'when: { status: paid, amount: { at_most: "5000.00" } }', 'when: { status: paid, amount: { less: "5000.00" } }')],
  },
  {
    code: 'TABLE_ROWS_OVERLAP', name: 'exactly-5000-has-two-rows', base: 'refund', at: { file: REFUND_RULE, path: 'table.rows[1]' },
    changes: [swap(REFUND_RULE, 'when: { status: paid, amount: { more: "5000.00" } }', 'when: { status: paid, amount: { at_least: "5000.00" } }')],
  },
  {
    code: 'TABLE_ROWS_OVERLAP', name: 'rows-that-may-both-fit-do-not-say-the-same', base: 'delays', at: { file: 'ontology/rules/delay-level.yaml', path: 'table.rows[1]' },
    changes: [swap('ontology/rules/delay-level.yaml', `  fits: priority
  order: { level: [now, today, later] }`, '  fits: any'), swap('ontology/rules/delay-level.yaml', `    - id: everything-else
      when: {}`, `    - id: everything-else
      when: { points: { less: 20 }, key_account: false }`), swap('ontology/rules/delay-level.yaml', 'when: { points: { at_least: 20 } }', 'when: { points: { at_least: 20, less: 60 } }')],
    repair: [swap('ontology/rules/delay-level.yaml', 'when: { key_account: true }', 'when: { key_account: true, points: { less: 60 } }')],
  },
  {
    code: 'TABLE_ROWS_OVERLAP', name: 'two-amounts-in-different-currencies', base: 'delays', at: { file: 'ontology/rules/delay-credit.yaml', path: 'table.rows[2]' },
    changes: [swap('ontology/rules/delay-credit.yaml', `    - id: late
      when: { days_late: { at_least: 3 } }`, `    - id: late
      when: { days_late: { at_least: 3, less: 10 } }`), swap('ontology/rules/delay-credit.yaml', 'then: { credit: "50.00", currency: EUR }', 'then: { credit: "50.00", currency: USD }')],
    repair: [swap('ontology/rules/delay-credit.yaml', 'currency: USD', 'currency: EUR')],
  },
  {
    code: 'TABLE_ROW_NEVER_REACHED', name: 'the-row-above-takes-it-all', base: 'refund', at: { file: REFUND_RULE, path: 'table.rows[1]' },
    changes: [
      swap(REFUND_RULE, `    - id: paid
      when: { status: paid, amount: { at_most: "5000.00" } }`, `    - id: paid
      when: { status: paid }`),
      swap(REFUND_RULE, 'fits: one', 'fits: first'),
    ],
    repair: [swap(REFUND_RULE, `    - id: paid
      when: { status: paid }`, `    - id: paid
      when: { status: paid, amount: { at_most: "5000.00" } }`)],
  },
  {
    code: 'TABLE_ROWS_OVERLAP', name: 'only-in-one-variant', base: 'refund', at: { file: REFUND_RULE, path: 'table.variants.of[0].cells.too-much' },
    changes: byCountry('at_most: "300.00"', 'more: "200.00"', '5000.00'),
    repair: [swap(REFUND_RULE, 'more: "200.00"', 'more: "300.00"')],
  },
  {
    code: 'VARIANT_HOLDS_AGAINST_CHANGE', name: 'the-basis-has-another-border-now', base: 'refund', at: { file: REFUND_RULE, path: 'table.variants.of[0].cells.paid.when.amount' },
    changes: byCountry('at_most: "300.00"', 'more: "300.00"', '4000.00'),
    repair: [swap(REFUND_RULE, 'basis: { when: { amount: { at_most: "4000.00" } } }', 'basis: { when: { amount: { at_most: "5000.00" } } }')],
  },
  // --- rights ---
  {
    code: 'POLICY_UNREADABLE', name: 'a-bracket-is-missing', base: 'complaints', at: { file: SERVICE_POLICY },
    changes: [swap(SERVICE_POLICY, 'permit (principal == Workflow::"send-answer", action == Action::"send-letter", resource);', 'permit (principal == Workflow::"send-answer", action == Action::"send-letter", resource;')],
  },
  {
    code: 'POLICY_DOES_NOT_FIT', name: 'a-field-with-a-wrong-letter', base: 'refund', at: { file: REFUND_POLICY },
    changes: [write(REFUND_POLICY, REFUNDS_UP_TO.replace('input.amount.', 'input.amuont.'))],
    repair: [write(REFUND_POLICY, REFUNDS_UP_TO)],
  },
  {
    code: 'POLICY_DOES_NOT_FIT', name: 'a-forbid-that-asks-for-a-field-that-is-never-there', base: 'refund', at: { file: 'policies/large.cedar' },
    changes: [write('policies/large.cedar', `forbid (principal, action == Action::"book-refund", resource)
when { context.input has amuont && context.input.amuont.greaterThan(decimal("5000.00")) };
`)],
  },
  {
    code: 'POLICY_FIELD_MAY_BE_MISSING', name: 'a-run-without-a-person', base: 'refund', at: { file: 'policies/trainees.cedar' },
    changes: [write('policies/trainees.cedar', TRAINEES.replace('context has person && ', ''))],
    repair: [write('policies/trainees.cedar', TRAINEES)],
  },
  {
    code: 'POLICY_NEVER_FITS', name: 'nobody-is-a-role', base: 'refund', at: { file: 'policies/trainees.cedar' },
    changes: [write('policies/trainees.cedar', 'forbid (principal == Role::"trainee", action, resource);\n')],
    repair: [write('policies/trainees.cedar', 'forbid (principal in Role::"trainee", action, resource);\n')],
  },
  {
    code: 'POLICY_ID_TWICE', name: 'copied-with-its-id', base: 'refund', at: { file: 'policies/trainees.cedar' },
    changes: [write('policies/trainees.cedar', `@id("no-trainees")
forbid (principal in Role::"trainee", action == Action::"book-refund", resource);

@id("no-trainees")
forbid (principal in Role::"trainee", action == Action::"get-refund", resource);
`)],
    repair: [write('policies/trainees.cedar', `@id("no-trainees")
forbid (principal in Role::"trainee", action == Action::"book-refund", resource);

@id("no-look-for-trainees")
forbid (principal in Role::"trainee", action == Action::"get-refund", resource);
`)],
  },
  {
    code: 'TOOL_NAME_TWICE', name: 'the-read-has-the-name-of-the-action', base: 'refund', at: { file: 'ontology/reads/book-refund.yaml', path: 'id' },
    changes: [copy('ontology/reads/get-refund.yaml', 'ontology/reads/book-refund.yaml', ['id: get-refund', 'id: book-refund'])],
  },
  {
    code: 'START_WITHOUT_PERSON', name: 'a-program-has-no-account-of-its-own', base: 'refund', at: { file: REFUND, path: 'triggers[1]' },
    changes: [swap('connections.yaml', 'access: itself', 'access: person')],
  },
  {
    code: 'READ_WITHOUT_RULE', name: 'the-agent-may-not-look', base: 'complaints', at: { file: 'agents/reader.yaml', path: 'tools[0]' },
    changes: [swap(SERVICE_POLICY, 'permit (principal == Agent::"reader", action == Action::"find-invoices", resource);\n', '')],
  },
  {
    code: 'READ_NOT_APPROVED', name: 'the-agent-looks-with-a-draft', base: 'complaints', at: { file: 'ontology/reads/search-invoices.yaml', path: 'state' },
    changes: [
      swap('agents/reader.yaml', 'tools: [read:find-invoices]', 'tools: [read:search-invoices]'),
      copy('ontology/reads/find-invoices.yaml', 'ontology/reads/search-invoices.yaml', ['id: find-invoices', 'id: search-invoices'], ['state: approved', 'state: draft']),
      swap(SERVICE_POLICY, 'action == Action::"find-invoices"', 'action == Action::"search-invoices"'),
    ],
  },
  // --- teams of agents ---
  {
    code: 'WRITE_WITHOUT_HANDOVER', name: 'the-clerk-changes-the-customer', base: 'credit', at: { file: LEAD, path: 'team.helpers[3]' },
    changes: [swap(LEAD, '{ agent: clerk, hands_over: [customer] }', '{ agent: clerk }')],
  },
  {
    code: 'HELPER_WITHOUT_RIGHT', name: 'a-helper-sees-more-than-the-agent-that-asks-it', base: 'credit', at: { file: LEAD, path: 'team.helpers[2].agent' },
    changes: [swap(LEAD, 'read:find-letters, ', '')],
  },
  {
    code: 'HELPER_HAS_HELPERS', name: 'a-team-with-four-levels', base: 'credit', at: { file: LEAD, path: 'team.helpers[0].agent' },
    changes: [
      swap('agents/payments.yaml', 'tools: [read:find-payments]\n', 'tools: [read:find-payments]\nteam:\n  helpers: [{ agent: orders }]\n  tools: [read:find-orders, read:find-letters]\n'),
      swap('agents/orders.yaml', 'tools: [read:find-orders]\n', 'tools: [read:find-orders]\nteam:\n  helpers: [{ agent: letters }]\n  tools: [read:find-letters]\n'),
      swap('policies/finance.cedar', 'permit (principal == Agent::"payments", action == Action::"find-payments", resource);', 'permit (principal == Agent::"payments", action in [Action::"find-payments", Action::"find-orders", Action::"find-letters"], resource);'),
      swap('policies/finance.cedar', 'permit (principal == Agent::"orders", action == Action::"find-orders", resource);', 'permit (principal == Agent::"orders", action in [Action::"find-orders", Action::"find-letters"], resource);'),
    ],
    // with three levels it is right
    repair: [
      swap('agents/orders.yaml', 'team:\n  helpers: [{ agent: letters }]\n  tools: [read:find-letters]\n', ''),
      swap('agents/payments.yaml', 'tools: [read:find-orders, read:find-letters]', 'tools: [read:find-orders]'),
    ],
  },
  {
    code: 'HELPER_HAS_HELPERS', name: 'an-agent-asks-itself', base: 'credit', at: { file: LEAD, path: 'team.helpers[4].agent' },
    changes: [swap(LEAD, '    - { agent: clerk, hands_over: [customer] }\n', '    - { agent: clerk, hands_over: [customer] }\n    - { agent: lead }\n')],
  },
  {
    code: 'OTHER_PACKAGE_IS_THIS', name: 'a-package-opens-a-workflow-to-itself', base: 'credit', at: { file: 'workflows/credit.yaml', path: 'open_to[1]' },
    changes: [swap('workflows/credit.yaml', 'case: {', 'open_to: [offers, credit]\ncase: {')],
  },
  {
    code: 'HELPER_WITHOUT_INPUT', name: 'nobody-tells-the-helper-which-customer', base: 'credit', at: { file: 'agents/orders.yaml' },
    changes: [swap('agents/orders.yaml', `input:
  type: object
  properties:
    customerId: { type: string, minLength: 1, maxLength: 40 }
  required: [customerId]
`, '')],
  },
  {
    code: 'MEMORY_WITHOUT_SUBJECT', name: 'nobody-knows-whose-memory-it-is', base: 'credit', at: { file: 'agents/orders.yaml', path: 'memory.about' },
    changes: [swap('agents/orders.yaml', 'input:\n', 'memory: { about: customerNumber, what: How the customer wants to get the goods., keep: 180d }\ninput:\n')],
  },
  {
    code: 'CHAT_ACTS_FREELY', name: 'a-note-with-every-sentence', base: 'credit', at: { file: LEAD, path: 'team.helpers[3].agent' },
    changes: [swap(LEAD, 'team:\n', `${TALKS}team:\n`), employees('find-payments', 'find-orders', 'find-letters', 'get-customer', 'write-note'), swap(WRITE_NOTE, LIMIT_OF_NOTE, 'limit: { max: none, reason: A note costs nothing. }\n')],
    repair: [swap(WRITE_NOTE, 'limit: { max: none, reason: A note costs nothing. }\n', 'limit: { count_of: actions, max: 5, per: day, for: person }\n')],
  },
  {
    code: 'CHAT_WITHOUT_INPUT', name: 'nobody-says-which-customer', base: 'credit', at: { file: 'agents/orders.yaml', path: 'chat' },
    changes: [swap('agents/orders.yaml', 'input:\n', `memory: { about: customerId, what: How the customer wants to get the goods., keep: 180d }\n${TALKS}input:\n`), employees('find-orders')],
    repair: [swap('agents/orders.yaml', 'about: customerId, ', '')],
  },
  {
    code: 'CHAT_WITHOUT_RIGHT', name: 'only-the-agent-may-look', base: 'credit', at: { file: 'agents/orders.yaml', path: 'chat.open_to' },
    changes: [swap('agents/orders.yaml', 'input:\n', `${TALKS}input:\n`)],
    repair: [employees('find-orders')],
  },
  {
    code: 'PUBLIC_FOR_OTHERS', name: 'for-visitors-and-employees-at-once', base: 'lamp-help', at: { file: LAMPS, path: 'chat.open_to' },
    changes: [swap(LAMPS, 'open_to: [role:visitor]', 'open_to: [role:visitor, role:employee]'), swap('policies/lamp-help.cedar', 'principal in Role::"visitor",', 'principal,')],
  },
  {
    code: 'PUBLIC_HAS_MORE', name: 'what-one-visitor-says-reaches-the-next', base: 'lamp-help', at: { file: LAMPS, path: 'memory' },
    changes: [swap(LAMPS, 'output:\n  type: object', 'memory: { what: What visitors like, keep: 30d }\noutput:\n  type: object')],
  },
  {
    code: 'PUBLIC_TOOL', name: 'a-tool-that-nobody-named', base: 'lamp-help', at: { file: LAMPS, path: 'tools[3]' },
    changes: [swap(LAMPS, '      - { use: rule:sending-costs }\n', '')],
  },
  {
    code: 'PUBLIC_WITHOUT_PROOF', name: 'everybody-sees-every-order', base: 'lamp-help', at: { file: LAMPS, path: 'chat.public.tools[1]' },
    changes: [swap(LAMPS, '{ use: read:get-order, proof: { email: email } }', '{ use: read:get-order }')],
  },
  {
    code: 'PUBLIC_MAYBE_PERSONAL', name: 'a-telephone-number-that-nobody-marked', base: 'lamp-help', at: { file: LAMPS, path: 'chat.public.tools[2]' },
    changes: [
      swap(LAMPS, 'proof: { number: customerNumber, asks: { en: Your customer number, de: Ihre Kundennummer } } }', '}'),
      swap('ontology/reads/get-parcel.yaml', '    customerNumber: { type: string }\n  required: [parcelId, place, customerNumber]', '    phone: { type: string }\n  required: [parcelId, place, phone]'),
    ],
  },
  {
    code: 'PUBLIC_PROOF', name: 'a-field-that-the-shop-does-not-give', base: 'lamp-help', at: { file: LAMPS, path: 'chat.public.tools[1].proof.email' },
    changes: [swap(LAMPS, 'proof: { email: email }', 'proof: { email: customer.email }')],
  },
  {
    code: 'PUBLIC_HAND_OVER', name: 'the-case-needs-a-number-too', base: 'lamp-help', at: { file: LAMPS, path: 'chat.public.hand_over.workflow' },
    changes: [swap(LAMPS, 'message: message, talk: talk }', 'message: message }')],
  },
  {
    code: 'PUBLIC_TALK_NOT_SHOWN', name: 'nobody-sees-what-was-said-before', base: 'lamp-help', at: { file: 'workflows/service.yaml', path: 'steps[0].question' },
    changes: [swap('workflows/service.yaml', '\n      What was said before:\n\n      ${input.talk}\n', '')],
  },
  {
    code: 'PUBLIC_WORDS_MISSING', name: 'no-questions-in-german', base: 'lamp-help', at: { file: LAMPS, path: 'chat.public.texts.de' },
    changes: [swap(LAMPS, '        questions: [Wo ist meine Bestellung?, Wie wechsle ich eine Birne?, Wie schicke ich eine Lampe zurück?, Was kostet der Versand?]\n', '')],
  },
  {
    code: 'VISITOR_DECIDES', name: 'visitors-answer-the-questions-of-the-company', base: 'lamp-help', at: { file: 'workflows/service.yaml', path: 'steps[0].to' },
    changes: [swap('workflows/service.yaml', '    to: role:service\n', '    to: role:visitor\n')],
  },
  {
    code: 'TEAM_GIVES_TOO_MUCH', name: 'a-reader-gets-the-right-to-write', base: 'credit', at: { file: LEAD, path: 'team.helpers[0].hands_over[0]' },
    changes: [swap(LEAD, '{ agent: payments }', '{ agent: payments, hands_over: [customer] }')],
  },
  {
    code: 'TEAM_GIVES_TOO_MUCH', name: 'a-tool-that-no-helper-uses', base: 'credit', at: { file: LEAD, path: 'team.tools[5]' },
    changes: [
      swap(LEAD, 'action:write-note]', 'action:write-note, action:remove-note]'),
      swap('policies/finance.cedar', 'Action::"get-customer", Action::"write-note"], resource);\npermit (principal == Agent::"lead"', 'Action::"get-customer", Action::"write-note"], resource);\npermit (principal == Agent::"lead", action == Action::"remove-note", resource);\npermit (principal == Agent::"lead"'),
    ],
  },
  {
    code: 'NO_DOCUMENTS', name: 'a-search-in-nothing', base: 'credit', at: { file: FIND_LETTERS, path: 'call.search' },
    changes: [swap(FIND_LETTERS, HTTP_LETTERS, SEARCHED_LETTERS), swap('connections.yaml', 'connections:\n', OWN_DOCUMENTS), swap(FIND_LETTERS, 'object: customer\n', '')],
    repair: [write('documents/handbook.md', '---\nid: handbook\ntitle: Handbook\n---\n\n# Letters\n\nEach letter gets an answer within two days.\n')],
  },
  {
    code: 'DOCUMENTS_UNDER_ONE_KEY', name: 'one-key-for-every-ticket', base: 'closed-tickets', at: { file: TIDY_UP, path: 'steps[0].key' },
    changes: [swap(TIDY_UP, 'key: ticket-${item}', 'key: ticket')],
  },
  {
    code: 'DOCUMENT_FIELD_NOT_PLAIN', name: 'a-field-that-has-fields', base: 'closed-tickets', at: { file: CLOSE_TICKET, path: 'steps[1].fields.product' },
    changes: [swap(CLOSE_TICKET, 'fields: { product: "${input.product}" }', 'fields: { product: { name: "${input.product}" } }')],
  },
  {
    code: 'PROTECT_DOES_NOT_FIT', name: 'a-file-encrypted-with-rsa-alone', base: 'salaries', at: { file: SALARIES, path: 'steps[4].way' },
    changes: [swap(SALARIES, '    way: openpgp\n    key: bank-pgp\n    more_keys: [audit-pgp]\n    sign_with: salary-pgp\n', '    way: rsa-oaep-256\n    key: bank-rsa\n')],
    repair: [swap(SALARIES, '    way: rsa-oaep-256\n    key: bank-rsa\n', '    way: openpgp\n    key: bank-pgp\n')],
  },
  {
    code: 'PROTECT_FIELD_NOT_THERE', name: 'the-account-number-under-another-name', base: 'salaries', at: { file: SALARIES, path: 'steps[2].fields[0]' },
    changes: [swap(SALARIES, 'fields: [iban]', 'fields: [account]')],
  },
  {
    code: 'OPENED_VALUE_NOT_HERE', name: 'the-sum-is-kept-for-the-next-run', base: 'salaries', at: { file: SALARIES, path: 'steps[8].set' },
    changes: [
      swap(SALARIES, '  - { id: taken, title:', '  - { id: remember, title: Remember the sum, kind: remember, name: last-sum, set: "${steps.sums.output.gross}" }\n  - { id: taken, title:'),
swap(SALARIES, '  signed_by: ${steps.open.output.signedBy}\n', '  signed_by: ${steps.open.output.signedBy}\nkept:\n  last-sum: { schema: { type: string, format: decimal }, keep: 400d }\n'),
    ],
  },
  {
    code: 'OPENED_VALUE_IS_A_SIGN', name: 'an-agent-that-may-not-read-the-day', base: 'salaries', at: { file: RECEIPT, path: 'steps[3].with.booked' },
    changes: [swap(RECEIPT, 'agents_may_read: [number, booked]', 'agents_may_read: [number]')],
  },
  {
    code: 'SIGNATURE_NOT_ASKED', name: 'a-signature-that-nobody-asks-about', base: 'salaries', at: { file: RECEIPT, path: 'steps[0].do' },
    changes: [swap(RECEIPT, 'when: "not ${steps.is-right.output.valid}", ', 'when: "${input.month} == \'2027-02\'", ')],
  },
  {
    code: 'DOCUMENTS_CANNOT_DECIDE', name: 'a-decision-by-own-documents', base: 'credit', at: { file: FIND_LETTERS, path: 'use' },
    changes: [
      swap(FIND_LETTERS, HTTP_LETTERS, SEARCHED_LETTERS), swap('connections.yaml', 'connections:\n', OWN_DOCUMENTS), swap(FIND_LETTERS, 'object: customer\n', 'use: decide\n'),
      write('documents/handbook.md', '---\nid: handbook\ntitle: Handbook\n---\n\n# Letters\n\nEach letter gets an answer within two days.\n'),
    ],
    repair: [swap(FIND_LETTERS, 'use: decide\n', 'use: explain\n')],
  },
  {
    code: 'FACTS_WITHOUT_DOCUMENT', name: 'facts-of-a-document-that-is-gone', base: 'credit', at: { file: FACTS, path: 'id' },
    changes: [write(FACTS, depotFacts(LANTERN_AT_HARBOUR)), ...DEPOTS],
    repair: [DEPOT_PAGE],
  },
  {
    code: 'FACT_DOES_NOT_FIT', name: 'the-two-sides-are-the-wrong-way-round', base: 'credit', at: { file: FACTS, path: 'facts[0].from' },
    changes: [write(FACTS, depotFacts(LANTERN_AT_HARBOUR.replace('from: lantern', 'from: harbour').replace('to: harbour', 'to: lantern'))), ...DEPOTS, DEPOT_PAGE],
    repair: [write(FACTS, depotFacts(LANTERN_AT_HARBOUR))],
  },
  {
    code: 'THING_OF_TWO_KINDS', name: 'one-name-for-a-customer-and-a-depot', base: 'credit', at: { file: 'facts/streets.yaml', path: 'things.lantern.kind' },
    changes: [
      write('facts/streets.yaml', 'id: streets\nthings:\n  lantern: { kind: depot, name: Lantern Street }\nfacts: []\n'),
      write('documents/streets.md', '---\nid: streets\ntitle: Streets\n---\n\n# Streets\n\nThe depot in Lantern Street opens in May.\n'), write(FACTS, depotFacts(LANTERN_AT_HARBOUR)), ...DEPOTS, DEPOT_PAGE,
    ],
    repair: [write('facts/streets.yaml', 'id: streets\nthings:\n  lantern-street: { kind: depot, name: Lantern Street }\nfacts: []\n')],
  },
  {
    code: 'TEST_FACT_NOT_SAID', name: 'a-fact-that-no-text-says', base: 'waiting-orders', at: { file: 'tests/order-behind-a-part.yaml', path: 'start.plant[0].facts[0].words' },
    changes: [swap('tests/order-behind-a-part.yaml', 'words: Part P-20 is built into unit U-1.', 'words: Part P-20 belongs to unit U-1.')],
  },
  {
    code: 'NO_FACTS', name: 'a-read-of-no-facts', base: 'credit', at: { file: FIND_LETTERS, path: 'call.facts' },
    changes: [swap(FIND_LETTERS, HTTP_LETTERS, 'connection: handbook\ncall: { facts: "${input.customerId}", steps: 2, limit: 20 }\n'), swap('connections.yaml', 'connections:\n', OWN_DOCUMENTS), swap(FIND_LETTERS, 'object: customer\n', '')],
    repair: [write(FACTS, depotFacts(LANTERN_AT_HARBOUR)), ...DEPOTS, DEPOT_PAGE],
  },
  {
    code: 'FACT_GONE', name: 'the-document-says-something-else-now', base: 'credit', at: { file: FACTS, path: 'facts[0]' },
    changes: [write(FACTS, depotFacts(LANTERN_AT_HARBOUR.replace('from Harbour Street', 'only from Harbour Street'))), ...DEPOTS, DEPOT_PAGE],
    repair: [write(FACTS, depotFacts(LANTERN_AT_HARBOUR))],
  },
  {
    code: 'FACT_NOT_APPROVED', name: 'a-fact-that-nobody-has-approved', base: 'credit', at: { file: FACTS, path: 'facts[0]' },
    changes: [write(FACTS, depotFacts(LANTERN_AT_HARBOUR.replace('state: approved', 'state: draft'))), ...DEPOTS, DEPOT_PAGE],
    repair: [write(FACTS, depotFacts(LANTERN_AT_HARBOUR))],
  },
  {
    code: 'FACTS_CONTRADICT', name: 'a-customer-with-two-depots', base: 'credit', at: { file: FACTS, path: 'facts[0]' },
    changes: [
      write(FACTS, depotFacts(`${LANTERN_AT_HARBOUR}  - id: lantern-mill
    from: lantern
    link: customer-depot
    to: mill
    words: The depot in Mill Lane is closed.
    state: approved
`, '  mill: { kind: depot, name: Mill Lane }\n')), ...DEPOTS, DEPOT_PAGE,
    ],
    repair: [write(FACTS, depotFacts(LANTERN_AT_HARBOUR))],
  },
  {
    code: 'DECISION_NOT_COMPARED', name: 'a-decision-in-free-words', base: 'credit', at: { file: LETTERS, path: 'output' },
    changes: [
      swap(LETTERS, `    complaints: { type: integer, minimum: 0, description: "How many letters are complaints." }
    summary: { type: string, maxLength: 1000 }
  required: [complaints, summary]`, `    summary: { type: string, maxLength: 1000 }
  required: [summary]`),
      swap(FIND_LETTERS, HTTP_LETTERS, SEARCHED_LETTERS), swap('connections.yaml', 'connections:\n', HANDBOOK), swap(FIND_LETTERS, 'object: customer\n', 'use: decide\n'),
    ],
  },
  {
    code: 'ACTS_ON_DOCUMENTS', name: 'an-agent-that-searches-and-writes', base: 'credit', at: { file: CLERK, path: 'tools[2]' },
    changes: [
      swap(CLERK, 'tools: [read:get-customer, action:write-note]', 'tools: [read:get-customer, read:find-letters, action:write-note]'),
      swap(FIND_LETTERS, HTTP_LETTERS, SEARCHED_LETTERS), swap('connections.yaml', 'connections:\n', HANDBOOK), swap(FIND_LETTERS, 'object: customer\n', ''),
      swap('policies/finance.cedar', 'permit (principal == Agent::"clerk", action in [', 'permit (principal == Agent::"clerk", action in [Action::"find-letters", '),
    ],
  },
  {
    code: 'DECISION_PASSED_ON', name: 'another-agent-writes-the-amount', base: 'refund', at: { file: REFUND, path: 'steps[1]' },
    changes: [
      swap(REFUND, `              amount: \${steps.read-letter.output.amount}
            on_failure:`, `              amount: \${steps.summary.output.amount}
            on_failure:`),
      swap(REFUND, '  - id: invoice\n', `  - id: summary
    title: Sum it up
    kind: agent
    agent: summary
    with: { invoiceId: "\${input.invoiceId}", letter: "\${steps.read-letter.output.reason}" }

  - id: invoice
`),
      copy(READER, 'agents/summary.yaml', ['id: letter-reader', 'id: summary'], ['title: Reads the letter of the customer', 'title: Sums the letter up']),
      swap(READER, 'tools:\n  - read:get-invoice\n', 'tools:\n  - read:get-invoice\n  - read:find-rules\n'),
      write('ontology/reads/find-rules.yaml', FIND_RULES), swap('connections.yaml', 'connections:\n', HANDBOOK),
      swap(REFUND_POLICY, READER_MAY, `permit (principal == Agent::"letter-reader", action in [Action::"get-invoice", Action::"find-rules"], resource);
permit (principal == Agent::"summary", action == Action::"get-invoice", resource);
`),
      // whoever searches a SharePoint does it for a person
      swap(REFUND, '  - id: from-mailbox\n    kind: api\n    limit: { at_once: 10 }\n', ''),
    ],
    repair: [swap(REFUND, `              amount: \${steps.summary.output.amount}
`, `              amount: \${steps.read-letter.output.amount}
`)],
  },
  {
    code: 'ACTS_ON_CALCULATION', name: 'the-agent-works-out-the-refund', base: 'refund', at: { file: REFUND, path: 'steps[3].branches[0].steps[0].with.amount' },
    changes: [swap(READER, 'output:\n', 'calculate: { seconds: 60 }\noutput:\n')],
  },
  {
    code: 'APPROVAL_BY_A_WORD', name: 'only-for-one-reason', base: 'parcels', at: { file: MOVE_DELIVERY, path: 'approval.when' },
    changes: [
      swap(MOVE_DELIVERY, 'approval: { when: always,', 'approval: { when: "${input.reason} == \'strike\'",'),
      swap(MOVE_DELIVERY, '  required: [number, day]\n', '    reason: { type: string, title: Why, maxLength: 200 }\n  required: [number, day, reason]\n'),
      swap(MOVE_DELIVERY, 'day: "${input.day}" }\n  asks_back', 'day: "${input.day}", reason: "${input.reason}" }\n  asks_back'),
    ],
    repair: [swap(MOVE_DELIVERY, '    reason: { type: string, title: Why, maxLength: 200 }\n', '    reason: { type: string, title: Why, enum: [strike, holiday, other] }\n')],
  },
  {
    code: 'APPROVAL_IN_PARTS', name: 'five-refunds-of-499', base: 'refund', at: { file: BOOK_REFUND, path: 'approval' },
    changes: [swap(BOOK_REFUND, 'key: ["${input.invoiceId}"]', 'key: ["${run.caseId}", "${input.invoiceId}"]')],
    repair: [swap(BOOK_REFUND, HEAD_OF_FINANCE, `${HEAD_OF_FINANCE}, ${IN_PARTS}`)],
  },
  {
    code: 'FIRST_OF_FOUND', name: 'the-first-invoice-of-a-customer', base: 'complaints', at: { file: COMPLAINT, path: 'steps[2].items' },
    changes: [
      swap(COMPLAINT, '    kind: each\n    items: ${steps.read-it.output.invoiceIds}\n    at_once: 1\n    max: 20\n    steps:\n      - id: mark\n', '    kind: each\n    items: first(${steps.invoices.output}, 1)\n    at_once: 1\n    max: 20\n    steps:\n      - id: mark\n'),
      swap(COMPLAINT, 'action: mark-invoice\n        with: { invoiceId: "${item}" }', 'action: mark-invoice\n        with: { invoiceId: "${item.invoiceId}" }'),
      swap(COMPLAINT, '  - id: mark-all\n', '  - id: invoices\n    title: Which invoices does the customer have?\n    kind: read\n    read: find-invoices\n    with: { customerId: "${input.customerId}" }\n\n  - id: mark-all\n'),
      swap('policies/service.cedar', 'action in [Action::"mark-invoice", Action::"unmark-invoice"]', 'action in [Action::"find-invoices", Action::"mark-invoice", Action::"unmark-invoice"]'),
    ],
    repair: [swap(COMPLAINT, '    kind: each\n    items: first(${steps.invoices.output}, 1)\n', '    kind: each\n    when: len(${steps.invoices.output}) == 1\n    items: first(${steps.invoices.output}, 1)\n')],
  },
  {
    code: 'PARTS_DO_NOT_MEET', name: 'a-voucher-for-each-order', base: 'refund', at: { file: VOUCHER, path: 'approval.in_parts.same' },
    changes: [
      swap(BOOK_REFUND, HEAD_OF_FINANCE, `${HEAD_OF_FINANCE}, ${IN_PARTS.replace(' }', ', name: money-back }')}`),
      copy(BOOK_REFUND, VOUCHER, ['id: book-refund', 'id: give-voucher'], ['title: Book a refund', 'title: Give a voucher'], ['same: ["${input.invoiceId}"]', 'same: ["${input.invoiceId}", "${run.caseId}"]']),
    ],
    repair: [swap(VOUCHER, ', "${run.caseId}"], name', '], name')],
  },
  {
    code: 'APPROVAL_ANY_ACCOUNT', name: 'the-customer-has-a-new-bank', base: 'refund', at: { file: BOOK_REFUND, path: 'approval' },
    changes: TO_AN_ACCOUNT,
    repair: [swap(BOOK_REFUND, HEAD_OF_FINANCE, `${HEAD_OF_FINANCE}, ${AS_BEFORE}`)],
  },
  {
    code: 'PLACES_DO_NOT_MEET', name: 'a-voucher-goes-to-the-same-account', base: 'refund', at: { file: VOUCHER, path: 'approval.as_before.for' },
    changes: [
      ...TO_AN_ACCOUNT,
      swap(BOOK_REFUND, HEAD_OF_FINANCE, `${HEAD_OF_FINANCE}, ${AS_BEFORE.replace(' }', ', name: accounts }')}`),
      copy(BOOK_REFUND, VOUCHER, ['id: book-refund', 'id: give-voucher'], ['title: Book a refund', 'title: Give a voucher'], ['for: ["${input.customerId}"]', 'for: ["${input.customerId}", "${input.invoiceId}"]']),
    ],
    repair: [swap(VOUCHER, ', "${input.invoiceId}"], within', '], within')],
  },
  {
    code: 'APPROVAL_OF_OWN', name: 'an-advance-for-the-head-of-finance', base: 'refund', at: { file: BOOK_REFUND, path: 'approval' },
    changes: [
      swap(BOOK_REFUND, '    invoiceId: {', '    employee: { type: string, format: email, title: Who gets it }\n    invoiceId: {'),
      swap(BOOK_REFUND, 'required: [invoiceId, ', 'required: [employee, invoiceId, '),
      swap(REFUND, '    invoiceId: {', '    employee: { type: string, format: email, title: Who gets it }\n    invoiceId: {'),
      swap(REFUND, 'required: [invoiceId, ', 'required: [employee, invoiceId, '),
      swap(REFUND, '            with:\n              invoiceId: ${input.invoiceId}\n              amount:', '            with:\n              employee: ${input.employee}\n              invoiceId: ${input.invoiceId}\n              amount:'),
      swap('tests/small-refund.yaml', '  invoiceId: INV-1\n', '  employee: mia@acme.test\n  invoiceId: INV-1\n'),
      swap('tests/large-refund-refused.yaml', '  invoiceId: INV-2\n', '  employee: mia@acme.test\n  invoiceId: INV-2\n'),
    ],
    repair: [swap(BOOK_REFUND, HEAD_OF_FINANCE, `${HEAD_OF_FINANCE}, never_by: ["\${input.employee}"]`)],
  },
  {
    code: 'BRANCH_BY_A_WORD', name: 'bad-in-other-letters', base: 'credit-check', at: { file: CHECK_CUSTOMER, path: 'steps[1].branches[0].when' },
    changes: [
      swap(CREDIT_EXPERT, 'enum: [good, unsure, bad] }', 'maxLength: 20 }'),
      swap(CHECK_CUSTOMER, "${steps.assess.output.reliable} != 'good'\n", "${steps.assess.output.reliable} == 'bad'\n"),
    ],
    repair: [swap(CREDIT_EXPERT, 'maxLength: 20 }', 'enum: [good, unsure, bad] }')],
  },
  {
    code: 'NO_SENTENCES_TO_HOLD', name: 'an-amount-and-one-of-four-words', base: 'refund', at: { file: READER, path: 'sources' },
    changes: [swap(READER, 'budget:\n', 'sources: { every_sentence: true }\nbudget:\n')],
  },
  {
    code: 'NO_SENTENCES_TO_HOLD', name: 'an-amount-that-says-nothing-of-the-work', base: 'refund', at: { file: READER, path: 'sources' },
    changes: [swap(READER, 'budget:\n', 'sources: { every_sentence: false, what_was_done: true }\nbudget:\n')],
  },
  {
    code: 'NO_SENTENCES_TO_HOLD', name: 'an-amount-that-answers-no-question', base: 'refund', at: { file: READER, path: 'sources' },
    changes: [swap(READER, 'budget:\n', 'sources: { every_sentence: false, every_question: true }\nbudget:\n')],
  },
  {
    code: 'LANGUAGE_IN_INSTRUCTIONS', name: 'always-in-german', base: 'lamp-help', at: { file: LAMPS, path: 'instructions' },
    changes: [swap(LAMPS, 'Answer in the language in which the visitor writes.', 'Always answer in polite German.')],
  },
  {
    code: 'NO_LIST_IN_ANSWER', name: 'an-amount-in-the-short-form', base: 'refund', at: { file: READER, path: 'lists.answer' },
    changes: [swap(READER, 'budget:\n', 'lists: { as: itself, answer: table }\nbudget:\n')],
    repair: [swap(READER, 'lists: { as: itself, answer: table }', 'lists: { as: itself }')],
  },
  {
    code: 'TEXT_IN_BOTH_LISTS', name: 'always-and-when-needed', base: 'refund', at: { file: READER, path: 'skills[0]' },
    changes: [swap(READER, 'skills:\n  - refund-letters\n', 'skills:\n  - refund-letters\nalways_read: [refund-letters]\n')],
    repair: [swap(READER, 'skills:\n  - refund-letters\nalways_read', 'always_read')],
  },
  {
    code: 'NO_TOOL_CALLS', name: 'a-skill-that-nobody-opens', base: 'refund', at: { file: READER, path: 'max_tool_calls' },
    changes: [swap(READER, 'max_tool_calls: 5\n', 'max_tool_calls: 0\n')],
    repair: [swap(READER, 'max_tool_calls: 0\n', 'max_tool_calls: 5\n')],
  },
  {
    code: 'ALWAYS_READ_TOO_LONG', name: 'a-handbook-at-every-call', base: 'refund', at: { file: READER, path: 'always_read' },
    changes: [swap(READER, 'skills:\n', 'always_read: [our-handbook]\nskills:\n'), handbook(61_000)],
    repair: [swap(READER, 'always_read: [our-handbook]\nskills:\n', 'skills:\n  - our-handbook\n')],
  },
  {
    code: 'ALWAYS_READ_LONG', name: 'half-a-handbook-at-every-call', base: 'refund', at: { file: READER, path: 'always_read' },
    changes: [swap(READER, 'skills:\n', 'always_read: [our-handbook]\nskills:\n'), handbook(31_000)],
    repair: [swap(READER, 'always_read: [our-handbook]\nskills:\n', 'skills:\n  - our-handbook\n')],
  },
  {
    code: 'PROMPT_DOES_NOT_FIT', name: 'a-value-that-is-missing', base: 'servers', at: { file: 'agents/answers.yaml', path: 'prompts[0]' },
    changes: [swap('agents/answers.yaml', '{ read: house-style, with: { language: "${input.language}" } }', '{ read: house-style }')],
  },
  {
    code: 'MAIL_VALUE', name: 'the-price-in-the-mailbox', base: 'offer', at: { file: OFFER, path: 'steps[1].mail.texts.en.text' },
    changes: [swap(OFFER, '            Is that all right for you?\n          page: |-\n            We', '            The price stays ${steps.offer.output.total}. Is that all right for you?\n          page: |-\n            We')],
  },
  {
    code: 'OUTSIDE_ALONE', name: 'the-auditor-alone', base: 'offer', at: { file: PUBLISH, path: 'approval.outside' },
    changes: [swap(PUBLISH, '  people: 2\n', '')],
  },
  {
    code: 'OUTSIDE_ADDRESS', name: 'a-name-in-place-of-an-address', base: 'offer', at: { file: PUBLISH, path: 'approval.outside.people[0].email' },
    changes: [swap(PUBLISH, 'email: audit@auditor.test,', 'email: Audit Office,')],
  },
  {
    code: 'OUTSIDE_LANGUAGE', name: 'a-customer-who-reads-german', base: 'offer', at: { file: PUBLISH, path: 'approval.outside.people[0].language' },
    changes: [swap(PUBLISH, '      de:\n        subject: Der Bericht für ${input.month} wartet bis ${deadline.day} auf Sie\n        text: |-\n          der Bericht für ${input.month} ist fertig: ${input.approvals} Freigaben, zusammen ${input.total}.\n          Bitte lesen Sie ihn und sagen Sie, ob er veröffentlicht werden darf.\n        page: Das ist der Bericht für ${input.month}, mit ${input.approvals} Freigaben und ${input.total}. Mit Ihrem Ja und dem unserer Finanzleitung wird er veröffentlicht.\n', '')],
    repair: [swap(PUBLISH, 'language: de', 'language: en')],
  },
  {
    code: 'OUTSIDE_NO_FILE', name: 'the-month-in-place-of-the-report', base: 'offer', at: { file: PUBLISH, path: 'approval.outside.files[0]' },
    changes: [swap(PUBLISH, 'files: ["${input.report}"]', 'files: ["${input.month}"]')],
  },
  {
    code: 'OUTSIDE_FILE_UNSEEN', name: 'a-report-that-the-auditor-does-not-get', base: 'offer', at: { file: PUBLISH, path: 'approval.mail.texts.en.page' },
    changes: [swap(PUBLISH, 'page: This is the report of ${input.month}, with', 'page: The report of ${input.month} is ${input.report}, with'), swap(PUBLISH, '    files: ["${input.report}"]\n', '')],
    repair: [swap(PUBLISH, 'name: Audit Office, language: de }\n', 'name: Audit Office, language: de }\n    files: ["${input.report}"]\n')],
  },

  // Questions about tables
  {
    code: 'TABLE_NOT_ASKED', name: 'a-number-over-an-object-nobody-asks', base: 'sales', at: { file: TURNOVER, path: 'object' },
    changes: [swap(ORDER, ORDER_QUESTIONS, ''), swap('ontology/numbers/orders-on-time.yaml', 'object: order\nformula: 100 * count(shipped_day <= promised_day) / count()\nwhere: state == "shipped"', 'object: customer\nformula: count(segment == "key")'), swap('ontology/numbers/orders-on-time.yaml', 'day: shipped_day', 'day: since')],
    repair: [swap(ORDER, 'state: approved\n', `${ORDER_QUESTIONS}state: approved\n`)],
  },
  {
    code: 'TABLE_ANSWERS_NOTHING', name: 'nobody-sees-a-row', base: 'sales', at: { file: ORDER, path: 'questions.rows' },
    changes: [swap(ORDER, ROWS, '  rows: []\n')],
    repair: [swap(ORDER, '  rows: []\n', ROWS)],
  },
  {
    code: 'SAME_WORD', name: 'sales-means-two-numbers', base: 'sales', at: { file: ORDER, path: 'fields.net_amount.also[0]' },
    changes: [swap(ORDER, 'column: net_amt, agents_may', 'column: net_amt, also: [sales], agents_may')],
  },
  {
    code: 'NUMBER_WITHOUT_ANSWER', name: 'nobody-said-a-right-answer', base: 'sales', at: { file: TURNOVER, path: '' },
    changes: [swap(TURNOVER, KNOWN, '')],
    repair: [swap(TURNOVER, 'also: [sales, revenue]\n', `also: [sales, revenue]\n${KNOWN}`)],
  },
  {
    code: 'TABLE_FILE_BROKEN', name: 'a-city-with-a-comma', base: 'targets', at: { file: OFFICES },
    changes: [swap(OFFICES, '"Linz, Vienna"', 'Linz, Vienna')],
  },
  {
    code: 'TEST_ROWS', name: 'an-amount-in-words', base: 'targets', at: { file: 'tests/target-of-each-country.yaml', path: 'start.our-files.target[2].amount' },
    changes: [swap('tests/target-of-each-country.yaml', 'amount: 50,', 'amount: fifty,')],
  },
  {
    code: 'TABLE_VALUE', name: 'a-target-in-words', base: 'targets', at: { file: TARGETS },
    changes: [swap(TARGETS, 'DE,2026-Q3,,', 'DE,2026-Q3,not yet agreed,')],
  },
  {
    code: 'TABLE_COLUMN', name: 'a-heading-that-was-changed-in-the-file', base: 'targets', at: { file: 'ontology/objects/target.yaml', path: 'fields.amount' },
    changes: [swap(TARGETS, 'Country,Quarter,Target (EUR),', 'Country,Quarter,Target 2026,')],
    repair: [swap('ontology/objects/target.yaml', 'column: Target (EUR)', 'column: Target 2026')],
  },
  {
    code: 'TABLE_FILE_NOT_USED', name: 'a-table-that-nobody-describes', base: 'targets', at: { file: 'tables/offices-of-last-year.csv' },
    changes: [copy(OFFICES, 'tables/offices-of-last-year.csv')],
  },
  {
    code: 'EXAMPLE_NOT_USED', name: 'nobody-may-group-by-the-region', base: 'sales', at: { file: BY_REGION, path: 'query' },
    changes: [swap(ORDER, 'agents_may: [show, group]\n    examples: [DE, AT, CH, FR]', 'agents_may: [show]\n    examples: [DE, AT, CH, FR]')],
  },
  {
    code: 'SAME_EXAMPLE', name: 'one-question-with-two-queries', base: 'sales', at: { file: BY_REGION, path: 'question' },
    changes: [copy(BY_REGION, 'ontology/examples/turnover-by-region-2.yaml', ['id: turnover-by-region', 'id: turnover-by-region-2'], ["GROUP BY region ORDER BY turnover DESC", 'GROUP BY region'])],
  },
  {
    code: 'LINK_NOT_JOINED', name: 'the-customer-may-only-be-shown', base: 'sales', at: { file: 'ontology/links/order-customer.yaml', path: 'from.fields[0]' },
    changes: [swap(ORDER, 'column: cust_id, agents_may: [show, join]', 'column: cust_id, agents_may: [show]')],
  },
  {
    code: 'INSIDE_TWICE', name: 'a-customer-lies-in-two-others', base: 'sales', at: { file: 'ontology/links/customer-pays-for.yaml', path: 'inside' },
    changes: [customerIn('pays-for', 'paid_by', true), ...IN_ANOTHER],
    repair: [customerIn('pays-for', 'paid_by', false)],
  },
  {
    code: 'SCRIPT_UNREADABLE', name: 'a-bracket-is-not-closed', base: 'deliveries', at: { file: DAYS_LATE },
    changes: [swap(DAYS_LATE, 'max((came - due).days, 0)', 'max((came - due.days, 0)')],
  },
  {
    code: 'SCRIPT_UNREADABLE', name: 'a-line-is-indented-differently', base: 'deliveries', at: { file: DAYS_LATE },
    changes: [swap(DAYS_LATE, '    days = max(', '   days = max(')],
  },
  {
    code: 'SCRIPT_UNREADABLE', name: 'a-word-too-much', base: 'deliveries', at: { file: RECORD },
    changes: [swap(RECORD, 'const late = input', 'const late be input')],
  },
  {
    code: 'SCRIPT_WITHOUT_RUN', name: 'the-function-has-another-name', base: 'deliveries', at: { file: DAYS_LATE },
    changes: [swap(DAYS_LATE, 'def run(input):', 'def days_late(input):')],
  },
  {
    code: 'SCRIPT_WITHOUT_RUN', name: 'the-result-is-printed', base: 'deliveries', at: { file: DAYS_LATE },
    changes: [swap(DAYS_LATE, 'return {"days": days, "claim": claim.quantize(Decimal("0.01"), ROUND_HALF_UP)}', 'print(days, claim.quantize(Decimal("0.01"), ROUND_HALF_UP))')],
  },
  {
    code: 'SCRIPT_WITHOUT_RUN', name: 'a-judge-calls-another-function', base: 'deliveries', at: { file: SUMS },
    changes: [write('judges/sums.yaml', SUMS_JUDGE), write(SUMS, SUMS_PROGRAM.replace('def judge(', 'def run('))],
    repair: [write(SUMS, SUMS_PROGRAM)],
  },
  {
    code: 'SCRIPT_WRONG_RESULT', name: 'a-judge-gives-seven', base: 'deliveries', at: { file: SUMS },
    changes: [write('judges/sums.yaml', SUMS_JUDGE), write(SUMS, SUMS_PROGRAM.replace('"mark": "right"', '"mark": 7'))],
    repair: [write(SUMS, SUMS_PROGRAM)],
  },
  {
    code: 'SCRIPT_UNKNOWN_FIELD', name: 'a-judge-sees-no-calls', base: 'deliveries', at: { file: SUMS },
    changes: [write('judges/sums.yaml', SUMS_JUDGE), write(SUMS, SUMS_PROGRAM.replace('seen["output"]', 'seen["calls"]'))],
    repair: [write(SUMS, SUMS_PROGRAM)],
  },
  {
    code: 'SCRIPT_WRONG_RESULT', name: 'a-field-is-forgotten', base: 'deliveries', at: { file: DAYS_LATE },
    changes: [swap(DAYS_LATE, 'return {"days": days, "claim": claim.quantize(Decimal("0.01"), ROUND_HALF_UP)}', 'return {"days": days}')],
  },
  {
    code: 'SCRIPT_WRONG_RESULT', name: 'an-amount-is-a-number', base: 'deliveries', at: { file: DAYS_LATE },
    changes: [swap(DAYS_LATE, '    # Half a percent', '    if days == 0:\n        return {"days": 0, "claim": 0.0}\n    # Half a percent')],
    repair: [swap(DAYS_LATE, '"claim": 0.0}', '"claim": "0.00"}')],
  },
  {
    code: 'SCRIPT_RESULT_LEFT_OUT', name: 'nobody-sees-the-reason', base: 'deliveries', at: { file: DAYS_LATE },
    changes: [swap(DAYS_LATE, 'return {"days": days,', 'return {"days": days, "reason": "late",')],
  },
  {
    code: 'SCRIPT_UNKNOWN_FIELD', name: 'the-day-has-another-name', base: 'deliveries', at: { file: DAYS_LATE },
    changes: [swap(DAYS_LATE, 'input["due"]', 'input["due_date"]')],
  },
  {
    code: 'SCRIPT_NOT_IN_BOX', name: 'a-package-that-nobody-installs', base: 'deliveries', at: { file: DAYS_LATE },
    changes: [swap(DAYS_LATE, 'from decimal import Decimal, ROUND_HALF_UP\n', 'from decimal import Decimal, ROUND_HALF_UP\nimport workalendar\n')],
  },
  {
    code: 'SCRIPT_NEEDS_NETWORK', name: 'it-wants-to-ask-a-web-page', base: 'deliveries', at: { file: RECORD },
    changes: [swap(RECORD, 'const DAY =', "import { get } from 'node:https'\n\nconst DAY =")],
  },
  {
    code: 'SCRIPT_UNUSED', name: 'an-old-script', base: 'deliveries', at: { file: 'scripts/old.py' },
    changes: [copy(DAYS_LATE, 'scripts/old.py')],
  },

  // Steps that work with scores
  {
    code: 'IMPROVES_AN_ACTION', name: 'six-letters-and-six-marks', base: 'complaints', at: { file: COMPLAINT, path: 'steps[3].agent' },
    changes: [...again(), write('judges/polite.yaml', POLITE_POINTS)],
    repair: ONLY_READS,
  },
  {
    code: 'PLANS_WITH_HELPERS', name: 'a-plan-of-one-with-a-helper', base: 'parts-offer', at: { file: OFFER, path: 'steps[0].agent' },
    changes: [
      swap(OFFER_WRITER, 'max_model_calls: 12\n', `max_model_calls: 12\n${WITH_CLERK}`),
      write('agents/clerk.yaml', 'id: clerk\ntitle: Clerk\ndescription: Reads the stock.\nrole: You work in the warehouse.\ninstructions: Read the stock with read:get-stock.\nmodel: small\nmode: read\ntools: [read:get-stock]\ninput: { type: object, properties: { number: { type: string } }, required: [number] }\noutput: { type: object, properties: { pieces: { type: integer } }, required: [pieces] }\nbudget: { money: { amount: "0.05", currency: EUR } }\nmax_model_calls: 3\n'),
      swap('policies/sales.cedar', 'permit (\n  principal == Agent::"offer-writer"', 'permit (principal == Agent::"clerk", action == Action::"get-stock", resource);\npermit (\n  principal == Agent::"offer-writer"'),
    ],
    repair: [swap(OFFER_WRITER, WITH_CLERK, '')],
  },
  {
    code: 'PLAN_TOOL_UNKNOWN', name: 'workers-that-may-do-more', base: 'parts-offer', at: { file: OFFER, path: 'steps[0].tools[1]' },
    changes: [swap(OFFER_WRITER, 'tools: [read:get-part, read:get-stock]', 'tools: [read:get-part]'), swap(OFFER_WRITER, ' and the stock with read:get-stock', '')],
    repair: [swap(OFFER, 'tools: [read:get-part, read:get-stock]', 'tools: [read:get-part]')],
  },
  {
    code: 'PLAN_DECIDES_BY_DOCUMENTS', name: 'workers-that-read-the-price-list', base: 'parts-offer', at: { file: OFFER, path: 'steps[0].tools[2]' },
    changes: [
      swap(OFFER_WRITER, 'tools: [read:get-part, read:get-stock]', 'tools: [read:get-part, read:get-stock, read:find-terms]'),
      swap(OFFER_WRITER, '  required: [lines]\n', '    paid_in: { type: integer, title: Days until it is paid }\n  required: [lines, paid_in]\n'),
      swap(OFFER, 'tools: [read:get-part, read:get-stock]', 'tools: [read:get-part, read:get-stock, read:find-terms]'),
      write('ontology/reads/find-terms.yaml', TERMS),
      swap('connections.yaml', 'connections:\n', 'connections:\n  terms: { kind: sharepoint, title: The terms of sale, access: itself }\n'),
      swap('policies/sales.cedar', 'Action::"get-stock"', 'Action::"get-stock", Action::"find-terms"'),
    ],
    repair: [swap('ontology/reads/find-terms.yaml', 'use: decide\n', '')],
  },
  {
    code: 'COMPUTER_SITE_UNKNOWN', name: 'a-site-that-the-connection-does-not-allow', base: 'supplier-portal', at: { file: PRICES, path: 'steps[0].browser.sites[1]' },
    changes: [swap(PRICES, 'sites: [portal.example.test]', 'sites: [portal.example.test, pictures.example.test]')],
    repair: [swap('connections.yaml', 'sites: [portal.example.test]', 'sites: [portal.example.test, pictures.example.test]')],
  },
  {
    code: 'COMPUTER_STARTS_ELSEWHERE', name: 'a-start-on-another-site', base: 'supplier-portal', at: { file: PRICES, path: 'steps[0].browser.start' },
    changes: [swap(PRICES, 'https://portal.example.test/prices', 'https://www.portal.example.test/prices')],
  },
  {
    code: 'COMPUTER_ALWAYS_ASKS', name: 'orders-without-a-question', base: 'supplier-portal', at: { file: PRICES, path: 'steps[0].browser.without_asking[1]' },
    changes: [swap(PRICES, 'without_asking: [Search]', 'without_asking: [Search, Order now]')],
  },
  {
    code: 'COMPUTER_WITH_HELPERS', name: 'two-agents-on-one-computer', base: 'supplier-portal', at: { file: PRICES, path: 'steps[0].agent' },
    changes: [
      swap(BUYER, 'max_model_calls: 60\n', `max_model_calls: 60\n${WITH_CLERK}`),
      write('agents/clerk.yaml', 'id: clerk\ntitle: Clerk\ndescription: Adds up.\nrole: You work in purchasing.\ninstructions: Add up.\nmodel: main\nmode: read\ntools: []\ninput: { type: object, properties: { text: { type: string } }, required: [text] }\noutput: { type: object, properties: { sum: { type: string } } }\nbudget: { money: { amount: "0.10", currency: USD } }\nmax_model_calls: 3\n'),
    ],
    repair: [swap(BUYER, WITH_CLERK, '')],
  },
  {
    code: 'COMPUTER_ONLY_READS', name: 'a-question-that-never-comes', base: 'supplier-portal', at: { file: PRICES, path: 'steps[0].ask' },
    changes: [swap(BUYER, 'mode: act', 'mode: read')],
  },
  {
    code: 'WORKBENCH_SITE_UNKNOWN', name: 'a-workbench-that-reaches-too-far', base: 'data-delivery', at: { file: CHECK_DELIVERY, path: 'steps[0].workbench.network.sites[1]' },
    changes: [swap(CHECK_DELIVERY, 'connection: computers\n', 'connection: computers\n        sites: [files.example.test, numbers.example.test]\n')],
    repair: [swap('connections.yaml', 'sites: [files.example.test]', 'sites: [files.example.test, numbers.example.test]')],
  },
  {
    code: 'WORKBENCH_CAN_SEND', name: 'reads-and-could-send', base: 'data-delivery', at: { file: COUNTER, path: 'workbench.network.sites' },
    changes: [swap(COUNTER, 'image: general, ', 'image: general, network: { connection: computers, sites: [files.example.test] }, ')],
  },
  {
    code: 'WORKBENCH_WITH_HELPERS', name: 'two-agents-on-one-workbench', base: 'data-delivery', at: { file: CHECK_DELIVERY, path: 'steps[0].agent' },
    changes: [swap(DATA_CLERK, 'max_model_calls: 80\n', `max_model_calls: 80\n${WITH_COUNTER}`)],
    repair: [swap(DATA_CLERK, WITH_COUNTER, '')],
  },
  {
    code: 'WORKBENCH_TWICE', name: 'two-workbenches-for-one-step', base: 'data-delivery', at: { file: CHECK_DELIVERY, path: 'steps[0].workbench' },
    changes: [swap(DATA_CLERK, 'max_model_calls: 80\n', 'max_model_calls: 80\nworkbench: { image: python, keep: 14d }\n')],
    repair: [swap(DATA_CLERK, 'workbench: { image: python, keep: 14d }\n', '')],
  },
  {
    code: 'WORKBENCH_NOT_THERE', name: 'a-workbench-for-several-workers', base: 'data-delivery', at: { file: CHECK_DELIVERY, path: 'steps[1].agent' },
    changes: [swap(CHECK_DELIVERY, 'kind: agent\n    agent: counter\n', 'kind: plan\n    agent: counter\n    goal: Count the files.\n    at_once: 2\n    max: 4\n    budget: { money: { amount: "0.50", currency: USD } }\n'), swap(CHECK_DELIVERY, '${steps.count.output.files} !=', '${steps.count.output.result.files} !='), swap(CHECK_DELIVERY, 'other one ${steps.count.output.files}', 'other one ${steps.count.output.result.files}')],
  },
  {
    code: 'PUSH_WITHOUT_REPOSITORY', name: 'a-pull-request-of-nothing', base: 'small-repair', at: { file: REPAIR_ISSUE, path: 'steps[1].agent' },
    changes: [swap(REPAIR_ISSUE, REPOSITORIES, ''), swap(REPAIR_ISSUE, '  repositories: ${steps.repair.output.repositories}', ''), swap('tests/one-line.yaml', '    - len(${output.repositories}) == 1', ''), swap(REPAIRER, ', action:push-repair, action:answer-review', '')],
    repair: [swap(REPAIR_ISSUE, '      image: node\n', `      image: node\n${REPOSITORIES}`)],
  },
  {
    code: 'PUSH_WITHOUT_REQUEST', name: 'more-for-what-nobody-opens', base: 'small-repair', at: { file: REPAIRER, path: 'tools[0]' },
    changes: [swap(REPAIRER, 'action:open-pull-request, ', '')],
    repair: [swap(REPAIRER, 'tools: [action:push-repair', 'tools: [action:open-pull-request, action:push-repair')],
  },
  {
    code: 'IMPROVES_WITH_FILES', name: 'six-letters-in-word', base: 'complaints', at: { file: COMPLAINT, path: 'steps[3].agent' },
    changes: [...again(), write('judges/polite.yaml', POLITE_POINTS), ...ONLY_READS, swap(CLERK, 'mode: read\n', 'mode: read\nwrite_files: { kinds: [docx] }\n')],
    repair: [swap(CLERK, 'write_files: { kinds: [docx] }\n', '')],
  },
  {
    code: 'SCORE_IMPOSSIBLE', name: 'nine-of-five-points', base: 'complaints', at: { file: COMPLAINT, path: 'steps[3].good_from' },
    changes: [...again(['"4.5"', '"9"']), write('judges/polite.yaml', POLITE_POINTS), ...ONLY_READS],
    repair: [swap(COMPLAINT, 'good_from: "9"', 'good_from: "4.5"')],
  },
  {
    code: 'SCORE_WITHOUT_NUMBER', name: 'a-rule-that-says-who-answers', base: 'complaints', at: { file: COMPLAINT, path: 'steps[3].score.field' },
    changes: [...again(['score: { judges: [polite] }', 'score: { rule: how-to-answer, with: { wish: "${steps.read-it.output.wish}", invoices: 1 }, field: way }']), ...ONLY_READS],
    repair: [swap(COMPLAINT, 'score: { rule: how-to-answer, with: { wish: "${steps.read-it.output.wish}", invoices: 1 }, field: way }', 'score: { judges: [polite] }'), write('judges/polite.yaml', POLITE_POINTS)],
  },
  {
    code: 'JUDGE_NOT_FOR_ANSWERS', name: 'it-compares-with-the-known-answer', base: 'complaints', at: { file: COMPLAINT, path: 'steps[3].score.judges[0]' },
    changes: [...again(['[polite]', '[same-meaning]']), write('judges/same-meaning.yaml', SAME_MEANING), ...ONLY_READS],
    repair: [write('judges/same-meaning.yaml', POLITE_POINTS.replace('id: polite', 'id: same-meaning'))],
  },
  {
    code: 'SCORES_OF_OTHER_CLASSES', name: 'a-third-class-came-later', base: 'complaints', at: { file: COMPLAINT, path: 'steps[1].set_right.of' },
    changes: [swap(COMPLAINT, '  - id: mark-all\n', `  - id: how-angry
    title: How angry is the customer?
    kind: classify
    of: \${input.complaint}
    classes:
      - { id: calm, title: Calm, description: The customer writes in a friendly or neutral way. }
      - { id: angry, title: Angry, description: The customer writes that they are angry or disappointed. }
      - { id: leaves, title: Leaves, description: The customer wants to end the contract. }
    model: main
    set_right:
      cases: 200
      of: sha256:${'5'.repeat(64)}
      points: [{ said: 60, right: 52 }, { said: 95, right: 88 }]
    budget: { money: { amount: "0.05", currency: EUR } }

  - id: mark-all\n`)],
    repair: [swap(COMPLAINT, `    set_right:
      cases: 200
      of: sha256:${'5'.repeat(64)}
      points: [{ said: 60, right: 52 }, { said: 95, right: 88 }]
`, '')],
  },

  // What a workflow keeps for its next run
  {
    code: 'KEPT_DOES_NOT_FIT', name: 'which-letter-is-forgotten', base: 'letters', at: { file: LETTERS_OF_A_DAY, path: 'steps[1].steps[0].forget' },
    changes: [swap(LETTERS_OF_A_DAY, 'name: seen, forget: "${item}"', 'name: seen, forget: true')],
  },
  {
    code: 'KEPT_WRITTEN_OVER', name: 'nobody-asks-whether-another-run-was-faster', base: 'letters', at: { file: LETTERS_OF_A_DAY, path: 'steps[7].set' },
    changes: [swap(LETTERS_OF_A_DAY, '    only_if: ${steps.now.output.value}\n', '')],
  },
  {
    code: 'KEPT_NEVER_CHANGED', name: 'nobody-writes-down-who-wrote', base: 'letters', at: { file: ONE_LETTER, path: 'kept.customers' },
    changes: [swap(ONE_LETTER, 'name: customers, put: "${input.customer}"', 'name: customers, look: "${input.customer}"')],
  },

  // Files that a step writes
  {
    code: 'TEMPLATE_BROKEN', name: 'a-part-has-no-end', base: 'supplier-claims', at: { file: CLAIM_DELIVERY, path: 'steps[5].content' },
    changes: [swap(CLAIM_DELIVERY, '{{#note}}: {{note}}{{/note}}', '{{#note}}: {{note}}')],
  },
  {
    code: 'PLACE_NOT_FILLED', name: 'the-letter-asks-for-another-name', base: 'supplier-claims', at: { file: CLAIM_DELIVERY, path: 'steps[3].steps[1].template' },
    changes: [swap(CLAIM_DELIVERY, '          answer_by: ${steps.compare.output.answer_by}\n', '')],
  },
  {
    code: 'PLACE_NOT_FILLED', name: 'a-reference-in-the-text', base: 'supplier-claims', at: { file: CLAIM_DELIVERY, path: 'steps[5].content' },
    changes: [swap(CLAIM_DELIVERY, '# Claim for order {{order}}', '# Claim for order {{order}} of ${input.delivered}')],
    repair: [swap(CLAIM_DELIVERY, '{{order}} of ${input.delivered}', '{{order}} of {{delivered}}'), swap(CLAIM_DELIVERY, 'supplier: "${input.supplier.name}", total:', 'supplier: "${input.supplier.name}", delivered: "${input.delivered}", total:')],
  },
  {
    code: 'PLACE_MAY_BE_EMPTY', name: 'not-every-line-has-a-note', base: 'supplier-claims', at: { file: CLAIM_DELIVERY, path: 'steps[5].content' },
    changes: [swap(CLAIM_DELIVERY, '{{#note}}: {{note}}{{/note}}', ': {{note}}')],
  },
  {
    code: 'VALUE_NOT_PLACED', name: 'the-day-is-in-no-place', base: 'supplier-claims', at: { file: CLAIM_DELIVERY, path: 'steps[5].with.answer_by' },
    changes: [swap(CLAIM_DELIVERY, ' euros until {{answer_by}}.', ' euros.')],
  },
  {
    code: 'WRONG_COLUMNS', name: 'the-column-has-another-name', base: 'supplier-claims', at: { file: CLAIMS_OF_A_WEEK, path: 'steps[2].columns[2].field' },
    changes: [swap(CLAIMS_OF_A_WEEK, '{ field: value, heading: Amount in euros }', '{ field: amount, heading: Amount in euros }')],
  },
  {
    code: 'WRONG_COLUMNS', name: 'a-list-of-numbers', base: 'supplier-claims', at: { file: CLAIMS_OF_A_WEEK, path: 'steps[2].rows' },
    changes: [swap(CLAIMS_OF_A_WEEK, 'rows: ${input.claims}\n', 'rows: pick(${input.claims}, "value")\n')],
  },
  {
    code: 'GOES_ALONG', name: 'a-field-of-the-last-mail-merge', base: 'supplier-claims', at: { file: 'templates/claim.docx' },
    changes: [inOffice('templates/claim.docx', 'word/document.xml', '<w:r><w:t>{{supplier.name}}</w:t></w:r>', '<w:r><w:t>{{supplier.name}}</w:t></w:r><w:fldSimple w:instr=" MERGEFIELD Contact "><w:r><w:t>«Contact»</w:t></w:r></w:fldSimple>')],
  },
  {
    code: 'TAKEN_OUT_OF_PAGE', name: 'the-page-counts-its-visitors', base: 'product-pages', at: { file: 'templates/product.html' },
    changes: [swap('templates/product.html', '</head>', '<script>count("{{sku}}")</script>\n</head>')],
  },
  {
    code: 'PICTURE_WITHOUT_WORDS', name: 'nobody-hears-of-the-sole', base: 'product-pages', at: { file: 'templates/product.html' },
    changes: [swap('templates/product.html', ' alt="The sole of {{name}}"', '')],
  },
  {
    code: 'TEMPLATE_UNUSED', name: 'the-slides-are-a-text-now', base: 'supplier-claims', at: { file: 'templates/week.pptx' },
    changes: [swap(CLAIMS_OF_A_WEEK, '    template: week.pptx\n', `    as: pptx
    content: |
      # Claims from {{from}} to {{until}}

      {{count}} claims, together {{total}}

      {{#claims}}
      - {{order}}: {{missing}} parts of {{supplier}}, {{value}}
      {{/claims}}

      # What we do next

      {{free plan}}
`)],
  },
  {
    code: 'FILE_NAME_CHANGED', name: 'the-ending-of-another-kind', base: 'supplier-claims', at: { file: CLAIM_DELIVERY, path: 'steps[2].name' },
    changes: [swap(CLAIM_DELIVERY, 'name: Differences ${input.order}\n', 'name: Differences ${input.order}.csv\n')],
  },
]
