/**
 * A customer asks for money back: an agent reads the letter, a rule decides, and the refund is booked.
 *
 * The same package as packages/agent-spec/fixtures/v1/refund, in TypeScript. A test compares both
 * (packages/adk/src/kit/__tests__/refund.test.ts). What this file exports by default is the package: `build()` makes its files.
 */
import { readFileSync } from 'node:fs'
import { action, agent, agentPackage, decimal, money, object, oneOf, optional, policy, read, role, rule, skill, testCase, text, workflow } from '@nexgile/adk'

const FINANCE = role('finance-head')
/** What every entry of the business map says at its end: who approved it for use, who is responsible, and from when it holds. */
const APPROVED = { state: 'approved', owner: FINANCE, valid: { from: '2027-01-01', until: null } } as const
const file = (name: string) => readFileSync(new URL(name, import.meta.url), 'utf8')

// --- The business map ------------------------------------------------------------------------------------------------------------------------

const STATUS = oneOf('open', 'paid', 'refunded')

export const invoice = object('invoice', {
  description: 'What a customer has to pay, or has paid.',
  key: ['invoiceId'],
  fields: {
    invoiceId: text({ title: 'Number of the invoice' }),
    customerId: text({ title: 'Number of the customer' }),
    amount: decimal({ currency: 'EUR' }),
    status: STATUS,
  },
  ...APPROVED,
  source: { kind: 'service', ref: 'ledgerly', place: 'GET /invoices/{invoiceId}' },
})

export const getInvoice = read('get-invoice', {
  title: 'Read an invoice',
  object: invoice,
  connection: 'ledgerly',
  call: { method: 'GET', path: '/invoices/{invoiceId}' },
  input: { invoiceId: text({ minLength: 1, maxLength: 40 }) },
  output: { invoiceId: 'text', customerId: optional('text'), amount: decimal({ currency: 'EUR' }), status: STATUS },
  ...APPROVED,
  source: { kind: 'service', ref: 'ledgerly', place: 'GET /invoices/{invoiceId}' },
})

export const getRefund = read('get-refund', {
  title: 'Read the refund of an invoice',
  connection: 'ledgerly',
  call: { method: 'GET', path: '/refunds' },
  input: { invoiceId: text({ minLength: 1, maxLength: 40 }) },
  output: { refundId: optional('text'), status: oneOf('none', 'booked') },
  ...APPROVED,
  source: { kind: 'service', ref: 'ledgerly', place: 'GET /refunds' },
})

export const refundAllowed = rule('refund-allowed', {
  title: 'When a refund is allowed',
  description: 'Only a paid invoice can be refunded, and at most 5,000 euros. Everything else goes to a person in finance.',
  input: { amount: decimal({ currency: 'EUR' }), status: STATUS },
  output: { allowed: 'boolean', reason: 'text' },
  table: {
    fits: 'one',
    rows: [
      { id: 'paid', when: { status: 'paid', amount: { atMost: '5000.00' } }, then: { allowed: true, reason: 'The invoice is paid.' } },
      { id: 'too-much', when: { status: 'paid', amount: { more: '5000.00' } }, then: { allowed: false, reason: 'Finance decides about more than 5000 euros.' } },
      { id: 'not-paid', when: { status: ['open', 'refunded'] }, then: { allowed: false, reason: 'There is nothing to give back.' } },
    ],
  },
  ...APPROVED,
  source: { kind: 'document', ref: 'refund-policy.pdf', place: 'page 2', quote: 'Only paid invoices can be refunded.' },
  valid: { from: '2027-01-01', until: '2027-12-31' },
})

export const bookRefund = action('book-refund', {
  title: 'Book a refund',
  object: invoice,
  connection: 'ledgerly',
  call: { method: 'POST', path: '/refunds' },
  input: { invoiceId: text({ minLength: 1, maxLength: 40 }), amount: decimal({ currency: 'EUR', minimum: '0.01' }) },
  output: { refundId: 'text' },
  // money that is gone does not come back by itself
  effect: 'final',
  key: ({ run, input }) => [run.caseId, input.invoiceId],
  keySentAs: { header: 'Idempotency-Key' },
  check: { read: getRefund, expect: ({ output }) => output.status.is('booked') },
  limit: { sumOf: 'amount', max: money('5000.00', 'EUR'), per: 'day', for: 'agent' },
  approval: { when: ({ input }) => input.amount.asDecimal().above('500'), by: role('finance-lead'), deadline: '48h', standIn: FINANCE },
  ...APPROVED,
  source: { kind: 'document', ref: 'refund-policy.pdf', quote: 'Refunds above 500 euros need a second person.' },
})

// --- The agent -------------------------------------------------------------------------------------------------------------------------------

export const refundLetters = skill('refund-letters', {
  description: 'How customers write about refunds. Read it before you decide what a letter asks for.',
  body: file('./refund-letters.md'),
})

export const letterReader = agent('letter-reader', {
  title: 'Reads the letter of the customer',
  role: 'You work in the finance team of a shop. You prepare refunds, and you never decide about them.',
  instructions: `Read the letter of the customer.

1. Find the invoice with the tool read:get-invoice. Use the number from the letter.
2. Write down the amount that the customer wants back, and the reason in one word.
3. When the letter names no amount, take the whole amount of the invoice.

Do not promise anything to the customer.
`,
  model: 'main',
  mode: 'read',
  tools: [getInvoice],
  knows: [invoice],
  skills: [refundLetters],
  input: { invoiceId: text({ maxLength: 40 }), letter: text({ maxLength: 20_000 }) },
  output: { amount: decimal({ currency: 'EUR', minimum: '0.01' }), reason: oneOf('broken', 'late', 'wrong-item', 'other') },
  budget: { money: money('0.20', 'EUR') },
  maxModelCalls: 8,
  maxToolCalls: 5,
  timeout: '5m',
})

// --- The workflow ----------------------------------------------------------------------------------------------------------------------------

export const refund = workflow(
  'refund',
  {
    title: 'Refund a customer',
    timeZone: 'Europe/Berlin',
    // Two letters about one invoice are one case.
    case: { key: ({ input }) => input.invoiceId, keep: '30d' },
    triggers: [
      { id: 'by-hand', kind: 'manual' },
      { id: 'from-mailbox', kind: 'api', limit: { atOnce: 10 } },
    ],
    input: { invoiceId: text({ minLength: 1, maxLength: 40 }), letter: text({ maxLength: 20_000 }) },
    deadline: '10d',
    decidesAbout: {
      person: 'the customer who wrote the letter',
      review: { by: FINANCE, how: 'Write to the finance department of the shop within 30 days. Say why you think that the decision is wrong.' },
    },
  },
  (w) => {
    const letter = w.agent('read-letter', letterReader, { invoiceId: w.input.invoiceId, letter: w.input.letter }, { title: 'Read the letter', retry: { attempts: 2, wait: '10s', errors: 'any_error' } })
    const found = w.read('invoice', getInvoice, { invoiceId: w.input.invoiceId }, { title: 'Look at the invoice' })
    const verdict = w.rule('decide', refundAllowed, { amount: letter.output.amount, status: found.output.status }, { title: 'Is the refund allowed?' })
    const allowed = w.choose('allowed', {
      title: 'Allowed or not',
      branches: {
        'yes-book': {
          title: 'The refund is allowed',
          when: verdict.output.allowed,
          steps: (b) => {
            const booked = b.action('book', bookRefund, { invoiceId: b.input.invoiceId, amount: letter.output.amount }, {
              title: 'Book the refund',
              onFailure: {
                steps: (f) => {
                  f.ask('ask-finance', {
                    title: 'Ask finance what to do',
                    to: role('finance-lead'),
                    question: `The refund for invoice ${f.input.invoiceId} was not booked. What happens now?`,
                    form: [{ id: 'note', label: 'What happens now?', kind: 'text', required: true, maxLength: 1000 }],
                    deadline: '48h',
                    standIn: FINANCE,
                  })
                },
                then: 'stop',
              },
            })
            b.end('booked', { title: 'The refund is booked', message: `You get ${letter.output.amount} euros back.` })
            // the code after "choose" needs this step
            return booked
          },
        },
      },
      otherwise: (b) => b.end('refused', { title: 'No refund', message: `You do not get the money back. ${verdict.output.reason}` }),
    })
    return { refundId: allowed.branches['yes-book'].output.refundId }
  },
)

// --- The tests -------------------------------------------------------------------------------------------------------------------------------

const oneInvoice = (invoiceId: string, amount: string) => ({ ledgerly: { invoices: [{ invoiceId, customerId: 'C-1', amount, status: 'paid' }] } })

export const smallRefund = testCase('small-refund', {
  title: 'A small refund is booked without a person',
  workflow: refund,
  start: oneInvoice('INV-1', '120.00'),
  input: { invoiceId: 'INV-1', letter: 'The lamp arrived broken. I want my money back.' },
  expect: {
    result: 'booked',
    actions: [{ action: bookRefund, times: 1 }],
    systems: [{ read: getRefund, with: { invoiceId: 'INV-1' }, expect: ({ output }) => output.status.is('booked') }],
  },
})

export const largeRefundRefused = testCase('large-refund-refused', {
  title: 'Above 500 euros a person decides, and a no is a no',
  workflow: refund,
  start: oneInvoice('INV-2', '900.00'),
  input: { invoiceId: 'INV-2', letter: 'The sofa arrived three weeks late. I want my money back.' },
  answers: [
    { step: 'book', by: role('finance-lead'), answer: 'no', reason: 'The delay was agreed.' },
    { step: 'ask-finance', by: role('finance-lead'), value: { note: 'We told the customer why.' } },
  ],
  expect: { state: 'failed', actions: [{ action: bookRefund, times: 0 }] },
})

export default agentPackage({
  name: 'refund',
  version: '1.0.0',
  title: 'Refund a customer',
  description: 'A customer asks for money back. An agent reads the letter, a rule decides, and the refund is booked.',
  owner: FINANCE,
  // Names only. Where each system is, and with which account it is called, stands in the settings of the area.
  connections: { ledgerly: { kind: 'http', title: 'Ledgerly, the finance system', access: 'itself' } },
  models: {
    main: { description: 'Reads letters and fills in a form.', reserve: 'reserve' },
    reserve: { description: 'Used when the main model cannot be reached.' },
  },
  contents: [refund, policy('refund', file('./refund.cedar')), smallRefund, largeRefundRefused],
})
