/**
 * The next step of the guide docs/agents/kit-typescript.md: version 1.1.0 of the first agent. A second workflow looks the order up
 * itself, and decides in the run whether the agent is asked at all.
 */
import { agentPackage, policy, role, testCase, text, workflow } from '@nexgile/adk'
import { getOrder, orderHelper, sentOrder, support, whereIsMyOrder } from './index.ts'

// A read as a step of its own, and a decision that is made in the run.
export const whereIsItNow = workflow(
  'where-is-it-now',
  {
    timeZone: 'Europe/Berlin',
    case: { key: ({ input }) => input.orderId },
    triggers: [{ id: 'by-hand', kind: 'manual' }],
    input: { orderId: text({ maxLength: 40 }), question: text({ maxLength: 2000 }) },
    deadline: '1h',
  },
  (w) => {
    const found = w.read('look-up', getOrder, { orderId: w.input.orderId })
    w.choose('delivered', found.output.status.is('delivered'), {
      yes: (b) => b.end('already-there', { message: `The order ${found.output.orderId} was delivered in ${found.output.city}.` }),
      no: (b) => {
        const reply = b.agent('answer', orderHelper, { orderId: w.input.orderId, question: w.input.question })
        b.end('answered', { message: reply.output.answer })
      },
    })
  },
)

// The workflow reads by itself now, so a policy allows that to the workflow.
export const supportSteps = policy('support-steps', 'permit (principal == Workflow::"where-is-it-now", action == Action::"get-order", resource);\n')

// A test for each way through it.
export const deliveredOrder = testCase('delivered-order', {
  workflow: whereIsItNow,
  start: { shop: { orders: [{ orderId: 'A-18', status: 'delivered', city: 'Bonn' }] } },
  input: { orderId: 'A-18', question: 'Where is my order?' },
  expect: { result: 'already-there' },
})

export const packedOrder = testCase('packed-order', {
  workflow: whereIsItNow,
  start: { shop: { orders: [{ orderId: 'A-19', status: 'packed', city: 'Bonn' }] } },
  input: { orderId: 'A-19', question: 'Where is my order?' },
  expect: { result: 'answered' },
})

export default agentPackage({
  name: 'first-agent',
  version: '1.1.0',
  title: 'Where is my order?',
  description: 'An agent looks an order up and tells the customer where it is. An order that has arrived needs no agent.',
  owner: role('support-lead'),
  connections: { shop: { kind: 'http', access: 'itself' } },
  models: { main: {} },
  contents: [whereIsMyOrder, sentOrder, support, whereIsItNow, supportSteps, deliveredOrder, packedOrder],
})
