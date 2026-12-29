/** packages/agent-spec/fixtures/v1/waiting-orders in TypeScript: questions over the facts of a knowledge base. */
import { agent, agentPackage, integer, list, money, optional, policy, read, role, testCase, text, workflow } from '@nexgile/adk'

const LEAD = role('planning-lead')
const EMPLOYEE = role('employee')
const QUESTION = text({ title: 'What somebody asks', minLength: 1, maxLength: 500 })

const askPlant = read('ask-plant', {
  title: 'Ask the facts of the plant',
  description: 'Which parts, units and orders belong together, over several documents. Each fact comes with its document and its words.',
  connection: 'plant',
  call: ({ input }) => ({ askFacts: input.question, limit: 50 }),
  input: { question: text({ title: 'The question', description: 'Name one part, unit or order as people write it, and say what you want to know of it.', minLength: 1, maxLength: 500 }) },
  output: list({
    from: 'text', from_kind: optional('text'), relation: 'text', to: 'text', to_kind: optional('text'), words: 'text', title: 'text', address: 'text', version: optional('text'), place: 'text', contradicts: 'boolean',
    step: optional(integer({ nullable: true })), answer: text({ nullable: true, description: 'A thing that answers the question, when this fact leads to one.' }),
  }),
  state: 'approved',
  source: { kind: 'person', ref: 'Mia Berg' },
  owner: LEAD,
  valid: { from: '2026-01-01', until: null },
})

const whoWaits = agent('who-waits', {
  title: 'Who waits',
  description: 'Finds the orders that wait because of a part.',
  role: 'You work in the planning of a plant. You are exact, and you name the document for everything that you say.',
  instructions: `Somebody asks about a part, a unit or an order. Ask with read:ask-plant, with the name as the person has written it. What answers the question
stands in "answer", and the other facts lead there.

Give the orders and the titles of the documents. When facts contradict each other, name both. When nothing is found, say that you do not know, and
give no order.
`,
  model: 'main',
  mode: 'read',
  tools: [askPlant],
  input: { question: QUESTION },
  output: { answer: text({ maxLength: 2000 }), orders: list('text', { title: 'The orders', maxItems: 50 }) },
  budget: { money: money('0.10', 'EUR') },
  maxModelCalls: 5,
})

const rights = policy(
  'facts',
  `permit (
  principal == Agent::"who-waits",
  action == Action::"ask-plant",
  resource
);

permit (
  principal in Role::"employee",
  action == Action::"ask-plant",
  resource
);
`,
)

const partQuestion = workflow(
  'part-question',
  {
    title: 'A question about a part',
    timeZone: 'Europe/Berlin',
    case: { key: ({ input }) => input.question, keep: '30d' },
    triggers: [{ id: 'by-hand', kind: 'manual' }],
    input: { question: QUESTION },
    deadline: '1h',
  },
  (w) => {
    const look = w.agent('look', whoWaits, { question: w.input.question }, { title: 'Look it up and answer' })
    w.end('answered', { title: 'Answered' })
    return { answer: look.output.answer, orders: look.output.orders }
  },
)

const waits = (order: string, unit: string) => ({ from: order, from_kind: 'Order', relation: 'waits for', to: unit, to_kind: 'Unit', words: `Order ${order} waits for unit ${unit}.` })
const orderBehindAPart = testCase('order-behind-a-part', {
  title: 'An order waits because of a part, over two documents',
  workflow: partQuestion,
  at: '2027-02-01T09:00:00Z',
  person: { account: 'mia', roles: [EMPLOYEE] },
  // what stands in the knowledge base of this test, with the facts that a person has approved
  start: {
    plant: [
      {
        title: 'Parts list of unit U-1', text: '# Page 3\n\nPart P-20 is built into unit U-1.\n',
        facts: [{ from: 'P-20', from_kind: 'Part', relation: 'is built into', to: 'U-1', to_kind: 'Unit', words: 'Part P-20 is built into unit U-1.' }],
      },
      { title: 'Order book', text: '# June\n\nOrder 4711 waits for unit U-1. Order 4712 waits for unit U-2.\n', facts: [waits('4711', 'U-1'), waits('4712', 'U-2')] },
    ],
  },
  input: { question: 'Which orders wait because of part P-20?' },
  expect: { result: 'answered', output: [({ output }) => output.orders.contains('4711'), ({ output }) => output.orders.contains('4712').not()] },
})

export default agentPackage({
  name: 'waiting-orders',
  version: '1.0.0',
  title: 'Questions about parts and orders',
  description: 'Says which orders wait because of a part, and which document says so.',
  owner: LEAD,
  connections: { plant: { kind: 'knowledge', base: 'plant-documents', title: 'The documents of the plant', access: 'person' } },
  models: { main: { description: 'Asks the facts and answers.' } },
  contents: [partQuestion, rights, orderBehindAPart],
})
