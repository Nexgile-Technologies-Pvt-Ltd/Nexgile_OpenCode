/**
 * A first agent: a customer asks where an order is, and an agent looks it up and answers.
 *
 * The guide docs/agents/kit-typescript.md walks through this file, and then through next-step.ts beside it. A test builds both
 * and runs the checks of the format on them (packages/adk/src/kit/__tests__/guide.test.ts).
 */
import { agent, agentPackage, money, object, oneOf, policy, read, role, testCase, text, workflow } from '@nexgile/adk'

const SUPPORT = role('support-lead')
/** What every entry of the business map says: who approved it for use, who is responsible, and from when it holds. */
const APPROVED = { state: 'approved', owner: SUPPORT, valid: { from: '2026-01-01', until: null }, source: { kind: 'service', ref: 'shop' } } as const

// 1. The business map: what an order is, and how to read one.
export const order = object('order', {
  key: ['orderId'],
  fields: { orderId: 'text', status: oneOf('packed', 'sent', 'delivered'), city: 'text' },
  ...APPROVED,
})

export const getOrder = read('get-order', {
  object: order,
  connection: 'shop',
  call: { method: 'GET', path: '/orders/{orderId}' },
  input: { orderId: text({ maxLength: 40 }) },
  output: { orderId: 'text', status: oneOf('packed', 'sent', 'delivered'), city: 'text' },
  ...APPROVED,
})

// 2. The agent: what it is, what it may use, and what one step may cost.
export const orderHelper = agent('order-helper', {
  role: 'You answer customers of a shop who ask where their order is.',
  instructions: 'Look the order up with the tool read:get-order. Say in one friendly sentence where it is. Promise nothing.',
  model: 'main',
  mode: 'read',
  tools: [getOrder],
  input: { orderId: text({ maxLength: 40 }), question: text({ maxLength: 2000 }) },
  output: { answer: text({ maxLength: 500 }) },
  budget: { money: money('0.05', 'EUR') },
  maxModelCalls: 4,
})

// 3. The workflow: one question is one case, and the agent answers it.
export const whereIsMyOrder = workflow(
  'where-is-my-order',
  {
    timeZone: 'Europe/Berlin',
    case: { key: ({ input }) => input.orderId },
    triggers: [{ id: 'by-hand', kind: 'manual' }],
    input: { orderId: text({ maxLength: 40 }), question: text({ maxLength: 2000 }) },
    deadline: '1h',
  },
  (w) => {
    const reply = w.agent('answer', orderHelper, { orderId: w.input.orderId, question: w.input.question })
    w.end('answered', { message: reply.output.answer })
    return { answer: reply.output.answer }
  },
)

// 4. A test: with this order in the shop, the run ends as "answered".
export const sentOrder = testCase('sent-order', {
  workflow: whereIsMyOrder,
  start: { shop: { orders: [{ orderId: 'A-17', status: 'sent', city: 'Hamburg' }] } },
  input: { orderId: 'A-17', question: 'Where is my order?' },
  expect: { result: 'answered', output: [({ output }) => output.answer.contains('Hamburg')] },
})

// 5. The policy and the package: who may use what, the name, the systems and models by name, and what belongs to it.
export const support = policy('support', 'permit (principal == Agent::"order-helper", action == Action::"get-order", resource);\n')

export default agentPackage({
  name: 'first-agent',
  version: '1.0.0',
  title: 'Where is my order?',
  description: 'An agent looks an order up and tells the customer where it is.',
  owner: SUPPORT,
  connections: { shop: { kind: 'http', access: 'itself' } },
  models: { main: {} },
  contents: [whereIsMyOrder, sentOrder, support],
})
