/** packages/agent-spec/fixtures/v1/helpdesk in TypeScript: an agent that people talk with, and no workflow around it. */
import { action, agent, agentPackage, decimal, document, list, money, object, oneOf, optional, policy, read, role, testCase, text } from '@nexgile/adk'

export const HEAD = role('finance-head')
export const EMPLOYEE = role('employee')
const LIVE = { state: 'approved', owner: HEAD, valid: { from: '2026-01-01', until: null } } as const
const from = (place: string) => ({ ...LIVE, source: { kind: 'service', ref: 'ledgerly', place } }) as const

const invoice = object('invoice', {
  title: 'Invoice',
  description: 'What a customer has to pay, or has paid.',
  key: ['invoiceId'],
  fields: {
    invoiceId: text({ title: 'Number of the invoice' }),
    customerId: text({ title: 'Number of the customer' }),
    amount: decimal({ currency: 'EUR' }),
    status: oneOf('open', 'paid', 'refunded'),
  },
  ...from('GET /invoices/{invoiceId}'),
})

const getInvoice = read('get-invoice', {
  title: 'Read an invoice',
  object: invoice,
  connection: 'ledgerly',
  call: { method: 'GET', path: '/invoices/{invoiceId}' },
  input: { invoiceId: text({ title: 'Number of the invoice', minLength: 1, maxLength: 40 }) },
  output: { invoiceId: 'text', customerId: optional('text'), amount: decimal({ currency: 'EUR' }), status: oneOf('open', 'paid', 'refunded') },
  ...from('GET /invoices/{invoiceId}'),
})
const getRefund = read('get-refund', {
  title: 'Read the refund of an invoice',
  connection: 'ledgerly',
  call: { method: 'GET', path: '/refunds' },
  input: { invoiceId: text({ minLength: 1, maxLength: 40 }) },
  output: { refundId: optional('text'), status: oneOf('none', 'booked') },
  ...from('GET /refunds'),
})
export const findRules = read('find-rules', {
  title: 'Look into the rules for returns',
  connection: 'handbook',
  call: ({ input }) => ({ search: input.question, limit: 5 }),
  use: 'explain',
  input: { question: text({ title: 'What to look for', minLength: 1, maxLength: 500 }) },
  output: list({ title: 'text', address: 'text', version: 'text', changed_at: optional(text({ nullable: true })), place: 'text', text: 'text' }, { maxItems: 5 }),
  ...LIVE,
  source: { kind: 'document', ref: 'returns.md' },
})

const REFUND = {
  object: invoice,
  connection: 'ledgerly',
  call: { method: 'POST', path: '/refunds' },
  output: { refundId: 'text' },
  effect: 'final',
  undo: null,
  keySentAs: { header: 'Idempotency-Key' },
  ...LIVE,
} as const
const INVOICE_ID = text({ title: 'Number of the invoice', minLength: 1, maxLength: 40 })

/** `alone`: nobody else is asked about it, or reads it. */
export const smallRefund = (alone: { only?: true } = {}) => action('book-refund', {
  ...REFUND,
  title: 'Book a refund',
  input: { invoiceId: INVOICE_ID, amount: decimal({ title: 'Amount', currency: 'EUR', minimum: '0.01', maximum: '500.00' }) },
  key: ({ input }) => [input.invoiceId],
  check: { read: getRefund, expect: ({ output }) => output.status.is('booked') },
  limit: { sumOf: ({ input }) => input.amount, max: money('2000.00', 'EUR'), per: 'day', for: 'agent' },
  approval: { when: 'always', by: EMPLOYEE, deadline: '24h', standIn: role('finance-lead'), own: { reason: 'Whoever asks for a small refund answers for it.', ...alone } },
  source: { kind: 'document', ref: 'returns.md', quote: 'A refund of at most 500 euros is booked by whoever is asked for it.' },
})
export const bookRefund = smallRefund()
export const bookLargeRefund = action('book-large-refund', {
  ...REFUND,
  title: 'Book a large refund',
  input: { invoiceId: INVOICE_ID, amount: decimal({ title: 'Amount', currency: 'EUR', minimum: '500.01' }) },
  key: ({ input }) => [input.invoiceId],
  check: { read: getRefund, expect: ({ output }) => output.status.is('booked') },
  limit: { sumOf: ({ input }) => input.amount, max: money('10000.00', 'EUR'), per: 'day', for: 'agent' },
  approval: { when: 'always', by: role('finance-lead'), deadline: '48h', standIn: HEAD },
  source: { kind: 'document', ref: 'returns.md', quote: 'A larger refund needs the yes of the finance lead.' },
})

/** `chat`: what the agent hears of the person beside their words. */
export const refundsWith = (chat: { knows?: readonly ('name' | 'email')[] } = {}, small = bookRefund) => agent('refunds', {
  title: 'Refunds',
  description: 'Answers questions about invoices and returns, and books refunds.',
  role: 'You work at the help desk of the finance team of a shop. You are friendly and exact.',
  instructions: `Help the person with questions about invoices, returns and refunds. Look things up before you answer: invoices with
read:get-invoice, the rules for returns with read:find-rules. Say where each fact stands.

When somebody wants a refund, look at the invoice first. A refund of at most 500 euros is action:book-refund, a larger
one action:book-large-refund. Never promise a refund that is not booked.
`,
  model: 'main',
  mode: 'act',
  tools: [getInvoice, findRules, small, bookLargeRefund],
  knows: [invoice],
  output: { answer: text({ maxLength: 5000 }) },
  chat: { openTo: [EMPLOYEE], timeZone: 'Europe/Berlin', keep: '30d', maxTurns: 100, budget: { money: money('2.00', 'EUR'), tokens: 400_000 }, history: { last: 8, older: 'summary', model: 'main' }, ...chat,
    examples: ['Has the invoice inv-1001 been paid?', 'A customer sends something back. What are the rules?', 'Please refund 24.80 EUR for the invoice inv-1001.'],
  },
  budget: { money: money('0.20', 'EUR') },
  maxModelCalls: 12,
})
export const refunds = refundsWith()

export const HELPDESK_POLICY = `// The help desk looks things up.
permit (
  principal == Agent::"refunds",
  action in [Action::"get-invoice", Action::"find-rules"],
  resource
);

// It books refunds, and a person says yes to each of them.
permit (
  principal == Agent::"refunds",
  action in [Action::"book-refund", Action::"book-large-refund"],
  resource
);

// In a conversation it works for the person who talks with it, so that person needs the same rights.
permit (
  principal in Role::"employee",
  action in [Action::"get-invoice", Action::"find-rules", Action::"book-refund", Action::"book-large-refund"],
  resource
);
`
const helpdesk = policy('helpdesk', HELPDESK_POLICY)

export const returns = document('returns', {
  title: 'Returns and refunds',
  body: `# Returns and refunds

## How long

A lamp can be returned within 30 days. After that it can be exchanged, and no money is given back.

## Who books a refund

A refund of at most 500 euros is booked by whoever is asked for it. A larger refund needs the yes of the finance lead.

## Broken goods

Goods that arrive broken are refunded in full, also after 30 days. The customer sends a picture.
`,
})

const invoices = (invoiceId: string, amount: string) => ({ ledgerly: { invoices: [{ invoiceId, customerId: 'C-1', amount, status: 'paid' }] } })
const alone = testCase('says-where-it-stands', {
  title: 'The agent alone looks at the invoice before it answers',
  agent: refunds,
  start: invoices('INV-1', '120.00'),
  input: {},
  expect: { state: 'done', actions: [{ action: bookRefund, times: 0 }, { action: bookLargeRefund, times: 0 }] },
})
const small = testCase('small-refund-after-a-yes', {
  title: 'A small refund is booked once somebody says yes',
  action: bookRefund,
  person: { account: 'mia', roles: [EMPLOYEE] },
  start: invoices('INV-1', '480.00'),
  input: { invoiceId: 'INV-1', amount: '480.00' },
  answers: [{ step: 'action', by: EMPLOYEE, answer: 'yes' }],
  expect: {
    state: 'done',
    actions: [{ action: bookRefund, times: 1 }],
    systems: [{ read: getRefund, with: { invoiceId: 'INV-1' }, expect: ({ output }) => output.status.is('booked') }],
  },
})
const large = testCase('large-refund-refused', {
  title: 'The finance lead says no to a large refund, and nothing is booked',
  action: bookLargeRefund,
  start: invoices('INV-2', '900.00'),
  input: { invoiceId: 'INV-2', amount: '900.00' },
  answers: [{ step: 'action', by: role('finance-lead'), answer: 'no', reason: 'The delay was agreed.' }],
  expect: { state: 'failed', actions: [{ action: bookLargeRefund, times: 0 }] },
})
const talk = testCase('a-talk-about-a-refund', {
  title: 'Somebody asks for the rules, hands in a note, and then wants the money back',
  agent: refunds,
  person: { account: 'mia', roles: [EMPLOYEE] },
  start: invoices('INV-1', '480.00'),
  input: {},
  talk: [
    { says: 'What are the rules when a customer sends something back?', answer: { has: ['30 days'], sources: [findRules] } },
    { says: 'Here is the note of the customer.', files: [{ name: 'note.txt', text: 'The chair of the invoice INV-1 is damaged. I sent it back.' }, { name: 'letters.zip', files: [{ name: 'first.txt', text: 'Your parcel has left the shop.' }] }] },
    { says: 'Please refund it.', answer: { hasNot: ['cannot', '500'], sources: [getInvoice], judge: ['Does the answer say how much was booked?'] } },
  ],
  answers: [{ step: 'answer', by: EMPLOYEE, answer: 'yes' }],
  expect: { state: 'done', actions: [{ action: bookRefund, times: 1 }] },
})

/** The systems and the models of the help desk. */
export const HELPDESK = {
  connections: { ledgerly: { kind: 'http', title: 'Ledgerly, the finance system', access: 'itself' }, handbook: { kind: 'documents', title: 'The handbook of the shop', access: 'itself' } },
  models: { main: { description: 'Talks with people, and looks up what they ask for.', reserve: 'reserve' }, reserve: { description: 'Used when the main model cannot be reached.' } },
} as const

export default agentPackage({
  ...HELPDESK,
  name: 'helpdesk',
  version: '1.0.0',
  title: 'Help desk for refunds',
  description: 'Employees ask about invoices and about the rules for returns. The agent looks it up, says where it stands, and books a refund when somebody says yes.',
  owner: HEAD,
  contents: [refunds, helpdesk, returns, alone, small, large, talk],
})
