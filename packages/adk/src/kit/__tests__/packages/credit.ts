/** packages/agent-spec/fixtures/v1/credit in TypeScript: an agent that asks four helpers, and a budget for the whole case. */
import { action, agent, agentPackage, boolean, decimal, integer, list, money, object, oneOf, policy, read, role, rule, testCase, text, workflow, type ActionEntry } from '@nexgile/adk'

const HEAD = role('finance-head')
const LIVE = { state: 'approved', owner: HEAD, valid: { from: '2027-01-01', until: null } } as const
const from = (place: string) => ({ ...LIVE, source: { kind: 'service', ref: 'ledgerly', place } }) as const

// --- The business map ------------------------------------------------------------------------------------------------------------------------

const customer = object('customer', {
  title: 'Customer',
  description: 'Who buys from the shop.',
  key: ['customerId'],
  fields: { customerId: text({ title: 'Number of the customer' }), name: 'text', note: text({ title: 'What the finance team noted' }) },
  personal: { name: true },
  ...from('GET /customers/{customerId}'),
})

const ID = { customerId: text({ minLength: 1, maxLength: 40 }) } as const
const NOTE = { ...ID, note: text({ minLength: 1, maxLength: 1000 }) } as const
const LIMIT = decimal({ currency: 'EUR', minimum: '0.01' })

const findPayments = read('find-payments', { title: 'Find the payments of a customer', object: customer, connection: 'ledgerly', call: { method: 'GET', path: '/customers/{customerId}/payments' }, input: ID, output: list({ number: 'text', late: 'boolean' }), ...from('GET /customers/{customerId}/payments') })
const findOrders = read('find-orders', { title: 'Find the orders of a customer', object: customer, connection: 'ledgerly', call: { method: 'GET', path: '/customers/{customerId}/orders' }, input: ID, output: list({ number: 'text', state: oneOf('open', 'done') }), ...from('GET /customers/{customerId}/orders') })
const findLetters = read('find-letters', { title: 'Find the letters of a customer', object: customer, connection: 'ledgerly', call: { method: 'GET', path: '/customers/{customerId}/letters' }, input: ID, output: list({ number: 'text', text: text({ maxLength: 5000 }) }), ...from('GET /customers/{customerId}/letters') })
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
  input: NOTE,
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

const whoDecides = rule('who-decides', {
  title: 'Who decides about a credit limit',
  input: { limit: LIMIT, reliable: oneOf('good', 'unsure', 'bad') },
  output: { by: oneOf('rule', 'person') },
  table: { fits: 'first', rows: [{ id: 'small', when: { limit: { atMost: '1000.00' }, reliable: 'good' }, then: { by: 'rule' } }], otherwise: { by: 'person' } },
  ...LIVE,
  source: { kind: 'document', ref: 'finance-handbook.pdf', place: 'page 7' },
})

// --- The team --------------------------------------------------------------------------------------------------------------------------------

const HELPER = { role: 'You work in the finance team of a shop.', model: 'main', budget: { money: money('0.40', 'USD') }, maxModelCalls: 6, maxToolCalls: 5 } as const
const SUMMARY = text({ maxLength: 1000 })

const payments = agent('payments', {
  ...HELPER,
  title: 'Looks at the payments',
  description: 'Says how often a customer paid late.',
  instructions: 'Read the payments of the customer with the tool read:find-payments. Count the late ones.\n',
  mode: 'read',
  tools: [findPayments],
  input: ID,
  output: { late: integer({ minimum: 0, description: 'How many payments were late.' }), summary: SUMMARY },
})

const orders = agent('orders', {
  ...HELPER,
  title: 'Looks at the orders',
  description: 'Says how much a customer orders.',
  instructions: 'Read the orders of the customer with the tool read:find-orders. Count those that are open.\n',
  mode: 'read',
  tools: [findOrders],
  input: ID,
  output: { open: integer({ minimum: 0, description: 'How many orders are open.' }), summary: SUMMARY },
})

const letters = agent('letters', {
  ...HELPER,
  title: 'Looks at the letters',
  description: 'Says what a customer wrote to us.',
  instructions: 'Read the letters of the customer with the tool read:find-letters. Count the complaints.\n',
  mode: 'read',
  tools: [findLetters],
  input: ID,
  output: { complaints: integer({ minimum: 0, description: 'How many letters are complaints.' }), summary: SUMMARY },
})

const clerk = agent('clerk', {
  ...HELPER,
  title: 'Keeps the file of the customer',
  description: 'Writes one note into the file of a customer.',
  role: 'You work in the finance team of a shop. You are exact.',
  instructions: 'Look at the customer with the tool read:get-customer. Write the note with the tool action:write-note, once, and change nothing in its words.\n',
  mode: 'act',
  tools: [getCustomer, writeNote],
  input: NOTE,
  output: { written: boolean() },
})

const lead = agent('lead', {
  title: 'Finds out how reliable a customer is',
  description: 'Asks four helpers and puts together what they found. It does not decide about the limit.',
  role: 'You work in the finance team of a shop. You find out how reliable a customer is, and you never decide about a credit limit.',
  instructions: `A customer wants a higher credit limit. Ask your helpers about the payments, the orders and the letters of this customer.
Then let the clerk write a note with what you found into the file of the customer.
Say at the end how reliable the customer is, and why. When a helper found nothing or failed, write "unsure".
`,
  model: 'main',
  mode: 'act',
  tools: [],
  team: { helpers: [payments, orders, letters, { agent: clerk, handsOver: [customer] }], tools: [findPayments, findOrders, findLetters, getCustomer, writeNote], atOnce: 3 },
  input: ID,
  output: { reliable: oneOf('good', 'unsure', 'bad'), why: text({ maxLength: 2000 }) },
  budget: { money: money('2.00', 'USD') },
  maxModelCalls: 10,
  maxToolCalls: 20,
})

const finance = policy(
  'finance',
  `// Each helper reads what it is there for, and the agent that asks it needs the same right.
permit (principal == Agent::"payments", action == Action::"find-payments", resource);
permit (principal == Agent::"orders", action == Action::"find-orders", resource);
permit (principal == Agent::"letters", action == Action::"find-letters", resource);
permit (principal == Agent::"clerk", action in [Action::"get-customer", Action::"write-note"], resource);
permit (principal == Agent::"lead", action in [Action::"find-payments", Action::"find-orders", Action::"find-letters", Action::"get-customer", Action::"write-note"], resource);
`,
)

// --- The workflow ----------------------------------------------------------------------------------------------------------------------------

const credit = workflow(
  'credit',
  {
    title: 'Raise a credit limit',
    timeZone: 'Europe/Berlin',
    case: { key: ({ input }) => input.requestId, keep: '90d' },
    triggers: [{ id: 'by-hand', kind: 'manual' }],
    input: { requestId: text({ minLength: 1, maxLength: 40 }), ...ID, limit: LIMIT },
    deadline: '10d',
    budget: { money: money('3.00', 'USD'), tokens: 5_000_000 },
  },
  (w) => {
    const assess = w.agent('assess', lead, { customerId: w.input.customerId }, { title: 'How reliable is the customer?' })
    const who = w.rule('who', whoDecides, { limit: w.input.limit, reliable: assess.output.reliable }, { title: 'Who decides?' })
    w.choose('decide', {
      title: 'Decide',
      branches: {
        'by-person': {
          title: 'A person decides',
          when: who.output.by.is('person'),
          steps: (person) => {
            const ask = person.ask('ask', {
              title: 'Raise the limit?',
              to: role('finance-lead'),
              question: `The customer ${w.input.customerId} wants a credit limit of ${w.input.limit} EUR. What do you decide?\n\n${assess.output.why}\n`,
              form: [{ id: 'limit', label: 'What happens with it?', kind: 'choice', required: true, options: [{ value: 'raise', label: 'Raise it' }, { value: 'leave', label: 'Leave it' }] }],
              deadline: '24h',
              standIn: HEAD,
            })
            person.choose('answered', {
              title: 'What did the person say?',
              branches: { leave: { title: 'Leave it', when: ask.output.limit.is('leave'), steps: (leave) => leave.end('refused', { title: 'Refused' }) } },
              otherwise: { steps: (raise) => raise.end('allowed', { title: 'Allowed' }) },
            })
          },
        },
      },
      otherwise: { steps: (small) => small.end('allowed', { id: 'small', title: 'Allowed' }) },
    })
  },
)

const small = testCase('small', {
  title: 'A reliable customer and a small limit need no person',
  workflow: credit,
  start: { ledgerly: { customers: [{ customerId: 'C-1', name: 'Ada Lind', note: '' }] } },
  input: { requestId: 'L-1', customerId: 'C-1', limit: '800.00' },
  expect: {
    result: 'allowed',
    actions: [{ action: writeNote, times: 1 }],
    systems: [{ read: getCustomer, with: { customerId: 'C-1' }, expect: ({ output }) => output.note.isNot('') }],
  },
})

export default agentPackage({
  name: 'credit',
  version: '1.0.0',
  title: 'Raise the credit limit of a customer',
  description: 'Looks at the payments, the orders and the letters of a customer side by side, notes what it found, and lets a rule or a person decide.',
  owner: HEAD,
  connections: { ledgerly: { kind: 'http', title: 'Ledgerly, the finance system', access: 'itself' } },
  models: { main: { description: 'Reads lists and writes short summaries.' } },
  contents: [credit, finance, small],
})
