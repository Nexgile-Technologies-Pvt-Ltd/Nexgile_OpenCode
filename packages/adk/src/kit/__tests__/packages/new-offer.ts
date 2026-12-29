/** packages/agent-spec/fixtures/v1/new-offer in TypeScript: a package that uses a flow and an agent of ./credit-check.ts, by what it expects of them. */
import { action, agent, agentPackage, boolean, decimal, money, object, oneOf, otherAgent, otherWorkflow, policy, read, role, testCase, text, workflow, type ActionEntry } from '@nexgile/adk'

const SALES = role('sales-lead')
const LIVE = { state: 'approved', owner: SALES, valid: { from: '2026-01-01', until: null } } as const
const from = (place: string) => ({ ...LIVE, source: { kind: 'service', ref: 'offerly', place } }) as const
const ID = { enquiryId: text({ minLength: 1, maxLength: 40 }) } as const
const CUSTOMER = text({ minLength: 1, maxLength: 40 })

// --- What this package uses of the finance team ----------------------------------------------------------------------------------------------

const checkCustomer = otherWorkflow('credit-check', 'check-customer', {
  release: '^3.2',
  input: { customerId: CUSTOMER, amount: decimal({ currency: 'EUR', minimum: '0.01' }) },
  output: { onAccount: boolean({ title: 'May the customer buy on account?' }) },
  // it writes a note into the file of the customer
  changes: true,
})
const creditExpert = otherAgent('credit-check', 'credit-expert', {
  release: '^3.2',
  input: { customerId: CUSTOMER, question: text({ minLength: 1, maxLength: 500 }) },
  output: { why: 'text' },
})

// --- Its own part ----------------------------------------------------------------------------------------------------------------------------

const offer = object('offer', {
  title: 'Offer',
  description: 'What the shop offers to a customer who has asked.',
  key: ['enquiryId'],
  fields: { enquiryId: text({ title: 'Number of the enquiry' }), text: 'text', state: oneOf('none', 'draft', 'sent') },
  ...from('GET /offers/{enquiryId}'),
})
const getOffer = read('get-offer', { title: 'Read an offer', object: offer, connection: 'offerly', call: { method: 'GET', path: '/offers/{enquiryId}' }, input: ID, output: { enquiryId: 'text', text: 'text', state: oneOf('none', 'draft', 'sent') }, ...from('GET /offers/{enquiryId}') })

const DRAFT = {
  object: offer,
  connection: 'offerly',
  effect: 'reversible',
  keySentAs: { header: 'Idempotency-Key' },
  limit: { countOf: 'actions', max: 200, per: 'day', for: 'area' },
} as const
const saveOffer = action('save-offer', {
  ...DRAFT,
  title: 'Save an offer as a draft',
  call: ({ input }) => ({ method: 'PUT', path: '/offers/{enquiryId}', body: { text: input.text, state: 'draft' } }),
  input: { ...ID, text: text({ minLength: 1, maxLength: 4000 }) },
  undo: () => removeOffer,
  key: ({ run, input }) => [run.caseId, input.enquiryId],
  check: { read: getOffer, expect: ({ input, output }) => output.state.is('draft').and(output.text.is(input.text)) },
  approval: { when: 'never', reason: 'A draft reaches nobody. A person of the sales team sends it.' },
  ...from('PUT /offers/{enquiryId}'),
})
const removeOffer: ActionEntry<typeof ID> = action('remove-offer', {
  ...DRAFT,
  title: 'Take a draft away',
  call: { method: 'DELETE', path: '/offers/{enquiryId}' },
  input: ID,
  undo: saveOffer,
  key: ({ run, input }) => [run.caseId, input.enquiryId],
  check: { read: getOffer, expect: ({ output }) => output.state.is('none') },
  approval: { when: 'never', reason: 'A draft reaches nobody.' },
  ...from('DELETE /offers/{enquiryId}'),
})

const writer = agent('writer', {
  title: 'Writes offers',
  role: 'You work in the sales team of a shop, and write offers that people like to read.',
  instructions: `Write an offer for what the customer wants. With "onAccount" the customer pays within 30 days, and without it before we deliver.
When you are not sure how to say why somebody has to pay first, ask the credit expert of the finance team, and never name a reason that it did not give.
`,
  model: 'main',
  mode: 'read',
  tools: [],
  team: { helpers: [creditExpert] },
  input: { customerId: CUSTOMER, wishes: text({ maxLength: 4000 }), onAccount: boolean({ title: 'May the customer buy on account?' }) },
  output: { text: text({ maxLength: 4000 }) },
  budget: { money: money('0.60', 'USD') },
  maxModelCalls: 8,
  maxToolCalls: 4,
})

const sales = policy('sales', `// The workflow saves the draft. No agent writes into the system of the sales team.
permit (principal == Workflow::"new-offer", action == Action::"save-offer", resource);
`)

const newOffer = workflow('new-offer', {
  title: 'Write an offer',
  timeZone: 'Europe/Berlin',
  case: { key: ({ input }) => input.enquiryId, keep: '90d' },
  triggers: [{ id: 'by-hand', kind: 'manual' }],
  input: {
    enquiryId: text({ title: 'Number of the enquiry', minLength: 1, maxLength: 40 }),
    customerId: text({ title: 'Number of the customer', minLength: 1, maxLength: 40 }),
    total: decimal({ title: 'Sum of the lines', currency: 'EUR', minimum: '0.01' }),
    wishes: text({ title: 'What the customer wants', maxLength: 4000 }),
  },
  deadline: '10d',
  budget: { money: money('2.00', 'USD') },
}, (w) => {
  const check = w.workflow('check-customer', checkCustomer, { customerId: w.input.customerId, amount: w.input.total }, { title: 'Check the customer', onFailure: 'stop' })
  const written = w.agent('write', writer, { customerId: w.input.customerId, wishes: w.input.wishes, onAccount: check.output.onAccount }, { title: 'Write the offer' })
  w.action('save', saveOffer, { enquiryId: w.input.enquiryId, text: written.output.text }, { title: 'Save it as a draft', onFailure: 'stop' })
  return { onAccount: check.output.onAccount }
})

const paysFirst = testCase('pays-first', {
  title: 'Finance says no, so the customer pays before we deliver',
  workflow: newOffer,
  start: { offerly: { offers: [] } },
  input: { enquiryId: 'E-1042', customerId: 'C-1', total: '7200.00', wishes: 'Twelve oak tables, 160 by 80, before the end of March.' },
  // What the finance team answers, without asking it. It takes two hours, because a person decides there.
  others: [
    { of: checkCustomer, with: { customerId: 'C-1' }, gave: { onAccount: false }, takes: '2h' },
    { of: creditExpert, gave: { why: 'Two of the last ten payments came late.' } },
  ],
  expect: { state: 'done', actions: [{ action: saveOffer, times: 1 }] },
})
const financeAway = testCase('finance-away', {
  title: 'Without the check of the finance team there is no offer',
  workflow: newOffer,
  start: { offerly: { offers: [] } },
  input: { enquiryId: 'E-1043', customerId: 'C-2', total: '90.00', wishes: 'One lamp.' },
  others: [{ of: checkCustomer, refused: { code: 'budget_used_up', message: 'The budget of this case is used up.' } }],
  expect: { state: 'failed', actions: [{ action: saveOffer, times: 0 }] },
})

export default agentPackage({
  name: 'new-offer',
  version: '1.0.0',
  title: 'An offer for an enquiry',
  description: 'Checks the customer with the finance team, writes the offer, and lets a person send it.',
  owner: SALES,
  connections: { offerly: { kind: 'http', title: 'Offerly, the system of the sales team', access: 'itself' } },
  models: { main: { description: 'Writes short letters to customers.' } },
  contents: [newOffer, sales, paysFirst, financeAway],
})
