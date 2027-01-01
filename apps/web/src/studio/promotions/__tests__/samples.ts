/**
 * Places that two branches changed at the same time, as they happen: 60 of them over every kind of file of a package. Each is a text that stands in the example "refund", what
 * the branch says into which it goes, and what the one says that comes. Null: this branch took the file away.
 */
export type Sample = readonly [file: string, was: string, theirs: string, mine: string] | readonly [file: string, was: string, theirs: string | null, mine: string | null, whole: true]

const FLOW = 'workflows/refund.yaml'
const AGENT = 'agents/letter-reader.yaml'
const ACTION = 'ontology/actions/book-refund.yaml'
const RULE = 'ontology/rules/refund-allowed.yaml'
const TEST = 'tests/small-refund.yaml'
const ROW = '      when: { status: [open, cancelled] }\n      then: { allowed: false, reason: The invoice is not paid. }'
const row = (status: string, reason: string): string => `      when: { status: [${status}] }\n      then: { allowed: false, reason: ${reason} }`

export const SAMPLES: readonly Sample[] = [
  // a decision table: the row is the piece
  [RULE, ROW, row('open', 'The invoice is not paid.'), row('open, cancelled', 'The invoice is still open.')],
  [RULE, ROW, row('open, cancelled', 'It is not paid yet.'), row('open, cancelled', 'Nobody paid this invoice.')],
  [RULE, '{ amount: { expr: "${input.currency} != \'EUR\' or ${input.amount} > ${input.total}" } }', '{ amount: { expr: "${input.amount} > ${input.total}" } }', '{ amount: { expr: "${input.amount} > 2000" } }'],
  [RULE, 'when: { status: paid }', 'when: { status: paid, amount: "<= 1000" }', 'when: { status: paid, amount: "<= 2000" }'],
  [RULE, '      then: { allowed: true, reason: The invoice is paid. }', '      then: { allowed: true, reason: Paid. }', '      then: { allowed: false, reason: Ask finance. }'],
  [RULE, 'fits: first', 'fits: one', 'fits: all'],
  [RULE, 'title: When a refund is allowed', 'title: When we pay back', 'title: Who gets money back'],
  [RULE, 'description: A paid invoice in euros can be paid back once, whole or in part, to the customer who paid it. Everything else goes to a person in finance.', 'description: A paid invoice can be paid back once.', 'description: A paid invoice in euros can be paid back twice, to the customer who paid it.'],
  [RULE, 'place: page 2', 'place: page 3', 'place: page 4'],
  [RULE, 'owner: role:finance-head', 'owner: role:finance-lead', 'owner: role:legal'],
  [RULE, 'until: null', 'until: 2027-12-31', 'until: 2028-06-30'],
  [RULE, 'enum: [EUR, USD, GBP]', 'enum: [EUR, USD]', 'enum: [EUR, CHF]'],
  // a workflow
  [FLOW, 'title: Read the letter', 'title: Read what the customer wrote', 'title: Understand the letter'],
  [FLOW, 'title: Refund a customer', 'title: Pay a customer back', 'title: Refunds'],
  [FLOW, 'retry: { attempts: 2, wait: 10s, errors: any_error }', 'retry: { attempts: 3, wait: 10s, errors: any_error }', 'retry: { attempts: 2, wait: 60s, errors: any_error }'],
  [FLOW, "when: ${steps.read-letter.output.invoiceId} == 'none' or ${steps.read-letter.output.amount} == 0", "when: ${steps.read-letter.output.invoiceId} == 'none'", 'when: ${steps.read-letter.output.amount} == 0'],
  [FLOW, 'message: You do not get money back now. We found no paid invoice of yours that fits your letter.', 'message: We found no invoice that fits your letter.', 'message: You do not get money back. Please tell us the number of the invoice.'],
  [FLOW, 'to: role:finance-lead', 'to: role:finance-head', 'to: role:accounting'],
  [FLOW, 'question: The refund for the invoice ${steps.read-letter.output.invoiceId} was not booked. What happens now?', 'question: The refund was not booked. What do we do?', 'question: Please book the refund for ${steps.read-letter.output.invoiceId} by hand.'],
  [FLOW, 'label: What happens now?, kind: text, required: true, max_length: 1000', 'label: What do you do?, kind: text, required: true, max_length: 1000', 'label: Your decision, kind: text, required: true, max_length: 1000'],
  [FLOW, 'deadline: 48h', 'deadline: 24h', 'deadline: 72h'],
  [FLOW, 'stand_in: role:finance-head', 'stand_in: role:legal', 'stand_in: role:finance-lead'],
  [FLOW, 'deadline: 10d', 'deadline: 5d', 'deadline: 20d'],
  [FLOW, '    limit: { at_once: 10 }', '    limit: { at_once: 5 }', '    limit: { at_once: 50 }'],
  [FLOW, 'result: no-invoice', 'result: not-found', 'result: nothing-found'],
  [FLOW, 'time_zone: Europe/Berlin', 'time_zone: Europe/London', 'time_zone: Europe/Paris'],
  [FLOW, '  key: ${input.letterId}', '  key: ${input.customerId}', '  key: ${input.letter}'],
  [FLOW, '    how: Write to the finance department of the shop within 30 days. Say why you think that the decision is wrong.', '    how: Write to us within 14 days.', '    how: Call the finance department.'],
  [FLOW, 'letterId: { type: string, minLength: 1, maxLength: 80 }', 'letterId: { type: string, minLength: 1, maxLength: 40 }', 'letterId: { type: string, minLength: 3, maxLength: 80 }'],
  [FLOW, '      reason: ${steps.read-letter.output.reason}\n', '      reason: broken\n', '      reason: late\n'],
  // an agent
  [AGENT, 'title: Reads the letter of the customer', 'title: Letter reader', 'title: Reads what customers write'],
  [AGENT, 'role: You work in the finance team of a shop. You prepare refunds, and you never decide about them.', 'role: You work in finance. You prepare refunds.', 'role: You are a careful clerk who prepares refunds and never decides about them.'],
  [AGENT, '  4. Write down the reason in one word.', '  4. Write down the reason in a short sentence.', '  4. Write down the reason as one of the four words.'],
  [AGENT, 'model: main', 'model: small', 'model: reserve'],
  [AGENT, 'amount: "0.20"', 'amount: "0.10"', 'amount: "0.50"'],
  [AGENT, 'max_model_calls: 8', 'max_model_calls: 4', 'max_model_calls: 12'],
  [AGENT, 'timeout: 5m', 'timeout: 2m', 'timeout: 15m'],
  [AGENT, 'max_answer_tokens: 1000', 'max_answer_tokens: 500', 'max_answer_tokens: 4000'],
  [AGENT, '  - read:list-invoices', '  - read:get-invoice', '  - read:list-refunds'],
  [AGENT, 'enum: [broken, late, wrong-item, other]', 'enum: [broken, late, other]', 'enum: [broken, late, wrong-item, too-dear, other]'],
  // an action with its limit and its approval
  [ACTION, 'max: "5000.00"', 'max: "2000.00"', 'max: "8000.00"'],
  [ACTION, '${input.amount} > 500', '${input.amount} > 100', '${input.amount} > 1000'],
  [ACTION, 'by: role:finance-lead', 'by: role:finance-head', 'by: role:accounting'],
  [ACTION, 'effect: final            # money that is gone does not come back by itself', 'effect: can_be_undone', 'effect: none'],
  [ACTION, 'path: /refunds', 'path: /v2/refunds', 'path: /credit-notes'],
  [ACTION, '{ header: Idempotency-Key }', '{ header: X-Request-Id }', '{ header: X-Key }'],
  [ACTION, 'quote: Refunds above 500 euros need a second person.', 'quote: Refunds above 100 euros need a second person.', 'quote: Large refunds need a second person.'],
  [ACTION, '# One refund for one invoice, however many letters come and whoever reads them. A second one is made by a person in Ledgerly.', '# One refund for one invoice.', '# Two letters about one invoice are one refund.'],
  // what an agent and a map are made of
  ['ontology/objects/invoice.yaml', 'title: Id of the invoice', 'title: Number of the invoice', 'title: Invoice number'],
  ['ontology/objects/invoice.yaml', 'description: What a customer has to pay, or has paid.', 'description: A bill.', 'description: What a customer owes us.'],
  ['connections.yaml', 'title: Ledgerly, the finance system', 'title: Finance system', 'title: Ledgerly'],
  ['connections.yaml', 'access: itself', 'access: person', 'access: both'],
  ['models.yaml', 'description: Reads letters and fills in a form.', 'description: Reads letters.', 'description: The model for every agent.'],
  ['agent-package.yaml', 'version: "1.0.0"', 'version: "1.1.0"', 'version: "2.0.0"'],
  // texts, programs and tests
  ['skills/refund-letters/SKILL.md', '- "I want my money back" means the whole total of the invoice.', '- "I want my money back" means everything.', '- "I want my money back" means the total without the delivery.'],
  ['skills/refund-letters/SKILL.md', 'description: How customers write about refunds. Read it before you decide what a letter asks for.', 'description: How customers write.', 'description: Words that customers use for refunds.'],
  ['policies/refund.cedar', '  action == Action::"list-invoices",', '  action == Action::"list-refunds",', '  action in [Action::"list-invoices", Action::"list-refunds"],'],
  [TEST, 'result: booked', 'result: refused', 'result: no-invoice'],
  [TEST, 'amount: "120.00", reason: broken', 'amount: "100.00", reason: broken', 'amount: "120.00", reason: late'],
  ['tests/late-answer.yaml', '', null, '# still wanted\n', true],
]
