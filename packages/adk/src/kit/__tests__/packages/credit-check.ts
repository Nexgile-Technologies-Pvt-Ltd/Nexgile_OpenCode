/** packages/agent-spec/fixtures/v1/credit-check in TypeScript: a flow and an agent that another package may use, and a helper that has one too. */
import { action, agent, agentPackage, decimal, isMissing, list, money, object, oneOf, policy, read, role, testCase, text, workflow, type ActionEntry } from '@nexgile/adk'

const LEAD = role('finance-lead')
const LIVE = { state: 'approved', owner: LEAD, valid: { from: '2026-01-01', until: null } } as const
const from = (place: string) => ({ ...LIVE, source: { kind: 'service', ref: 'ledgerly', place } }) as const
const ID = { customerId: text({ minLength: 1, maxLength: 40 }) } as const
const OPEN_TO = ['new-offer'] as const

const customer = object('customer', {
  title: 'Customer',
  description: 'Who buys from the shop.',
  key: ['customerId'],
  fields: { customerId: text({ title: 'Number of the customer' }), name: 'text', note: text({ title: 'What the finance team noted' }) },
  personal: { name: true },
  ...from('GET /customers/{customerId}'),
})
const findPayments = read('find-payments', { title: 'Find the payments of a customer', object: customer, connection: 'ledgerly', call: { method: 'GET', path: '/customers/{customerId}/payments' }, input: ID, output: list({ number: 'text', late: 'boolean' }), ...from('GET /customers/{customerId}/payments') })
const getCustomer = read('get-customer', { title: 'Read a customer', object: customer, connection: 'ledgerly', call: { method: 'GET', path: '/customers/{customerId}' }, input: ID, output: { customerId: 'text', name: 'text', note: 'text' }, ...from('GET /customers/{customerId}') })

const FREE = {
  object: customer,
  connection: 'ledgerly',
  effect: 'reversible',
  keySentAs: { header: 'Idempotency-Key' },
  limit: { countOf: 'actions', max: 100, per: 'day', for: 'area' },
  approval: { when: 'never', reason: 'A note costs nothing, and can be taken away.' },
} as const
const writeNote = action('write-note', {
  ...FREE,
  title: 'Write a note into the file of a customer',
  call: ({ input }) => ({ method: 'PUT', path: '/customers/{customerId}/note', body: { note: input.note } }),
  input: { ...ID, note: text({ minLength: 1, maxLength: 1000 }) },
  undo: () => removeNote,
  key: ({ run, input }) => [run.caseId, input.customerId],
  check: { read: getCustomer, expect: ({ input, output }) => output.note.is(input.note) },
  ...from('PUT /customers/{customerId}/note'),
})
const removeNote: ActionEntry<typeof ID> = action('remove-note', {
  ...FREE,
  title: 'Take the note away',
  call: { method: 'DELETE', path: '/customers/{customerId}/note' },
  input: ID,
  undo: writeNote,
  key: ({ run, input }) => [run.caseId, input.customerId],
  check: { read: getCustomer, expect: ({ output }) => output.note.is('') },
  ...from('DELETE /customers/{customerId}/note'),
})

const paymentReader = agent('payment-reader', {
  title: 'Reads the payments of a customer',
  description: 'Says whether the customer pays on time.',
  role: 'You read lists of payments. You are exact.',
  instructions: 'Look at the payments of the customer. Count those that came late, and say it in one sentence.',
  model: 'main',
  mode: 'read',
  tools: [findPayments],
  input: ID,
  output: { summary: text({ maxLength: 500 }) },
  budget: { money: money('0.10', 'USD') },
  maxModelCalls: 4,
  maxToolCalls: 3,
})
const creditExpert = agent('credit-expert', {
  title: 'Knows how a customer pays',
  description: 'Says how reliable a customer is, and why. It does not decide about a limit.',
  role: 'You work in the finance team of a shop. You say how reliable a customer is, and you never decide about a limit.',
  instructions: `Ask your helper how the customer has paid until now, and look at the customer.
Answer the question in a few sentences that somebody outside the finance team may read: name no other customer and no note.
When you found nothing, write "unsure".
`,
  model: 'main',
  mode: 'read',
  tools: [getCustomer],
  team: { helpers: [paymentReader], tools: [findPayments] },
  openTo: OPEN_TO,
  input: { customerId: text({ title: 'Number of the customer', minLength: 1, maxLength: 40 }), question: text({ title: 'What do you want to know?', minLength: 1, maxLength: 1000 }) },
  output: { reliable: oneOf('good', 'unsure', 'bad'), why: text({ maxLength: 1000 }) },
  budget: { money: money('0.30', 'USD') },
  maxModelCalls: 6,
  maxToolCalls: 6,
})

const finance = policy(
  'finance',
  `// The agent that others may ask reads, and its helper reads less.
permit (principal == Agent::"credit-expert", action in [Action::"get-customer", Action::"find-payments"], resource);
permit (principal == Agent::"payment-reader", action == Action::"find-payments", resource);
// Only the workflow writes into the file of the customer.
permit (principal == Workflow::"check-customer", action == Action::"write-note", resource);
`,
)

const checkCustomer = workflow('check-customer', {
  title: 'Check the customer',
  description: 'Looks at how the customer has paid until now. Above 5,000 euros a person of the finance team decides.',
  timeZone: 'Europe/Berlin',
  case: { key: ({ input }) => input.customerId, keep: '90d' },
  openTo: OPEN_TO,
  triggers: [{ id: 'by-hand', kind: 'manual' }],
  input: { customerId: text({ title: 'Number of the customer', minLength: 1, maxLength: 40 }), amount: decimal({ title: 'What the customer wants to buy', currency: 'EUR', minimum: '0.01' }) },
  deadline: '5d',
  budget: { money: money('0.50', 'USD') },
}, (w) => {
  const assess = w.agent('assess', creditExpert, { customerId: w.input.customerId, question: `How reliable is this customer for ${w.input.amount} EUR?` }, { title: 'How has the customer paid?' })
  const large = w.choose('large', {
    title: 'Does a person decide?',
    branches: {
      'by-person': {
        title: 'Above 5,000 euros, or not sure',
        when: w.input.amount.above('5000').or(assess.output.reliable.isNot('good')),
        steps: (person) =>
          person.ask('ask-finance', {
            title: 'May the customer buy on account?',
            to: LEAD,
            question: `The customer ${w.input.customerId} wants to buy for ${w.input.amount} EUR. May this be on account?\n\n${assess.output.why}\n`,
            form: [{ id: 'may', label: 'May the customer buy on account?', kind: 'choice', required: true, options: [{ value: 'yes', label: 'Yes' }, { value: 'no', label: 'No, only against payment' }] }],
            deadline: '2d',
          }),
      },
    },
    otherwise: { steps: () => {} },
  })
  const said = large.branches['by-person'].output
  const answer = w.data('answer', () => ({ onAccount: isMissing(said).or(said.may.is('yes')) }), { title: 'What the others may know' })
  w.action('keep-note', writeNote, { customerId: w.input.customerId, note: `Credit check for ${w.input.amount} EUR: ${assess.output.reliable}.` }, { title: 'Note it in the file of the customer', onFailure: 'stop' })
  return { rating: assess.output.reliable, onAccount: answer.output.onAccount, why: assess.output.why }
})

const large = testCase('large', {
  title: 'Above 5,000 euros a person decides',
  workflow: checkCustomer,
  start: { ledgerly: { customers: [{ customerId: 'C-1', name: 'Ada Lind', note: '' }], payments: [{ number: 'P-1', customerId: 'C-1', late: false }] } },
  input: { customerId: 'C-1', amount: '7200.00' },
  answers: [{ step: 'ask-finance', by: LEAD, value: { may: 'yes' } }],
  expect: { state: 'done', actions: [{ action: writeNote, times: 1 }] },
})

export default agentPackage({
  name: 'credit-check',
  version: '3.2.0',
  title: 'Credit check',
  description: 'Says how much a customer may buy before the first bill is paid. It belongs to the finance team, and other packages call it instead of copying its rules.',
  owner: LEAD,
  connections: { ledgerly: { kind: 'http', title: 'Ledgerly, the finance system', access: 'itself' } },
  models: { main: { description: 'Reads lists and writes short summaries.' } },
  contents: [checkCustomer, creditExpert, finance, large],
})
