/** Wrong on purpose. An agent that only reads has no action among its tools. */
import { agent, money } from '@nexgile/adk'
import { bookRefund } from '../../../../examples/refund/src/index.ts'

// tsc: TS2345 Type '"actions"' is not assignable to type '"rules"'.
export const wrong = agent('wrong', {
  role: 'You book refunds.',
  instructions: 'Book the refund.',
  model: 'main',
  mode: 'read',
  tools: [bookRefund],
  input: { invoiceId: 'text' },
  output: { refundId: 'text' },
  budget: { money: money('0.10', 'EUR') },
  maxModelCalls: 5,
})
