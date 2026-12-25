/** Wrong on purpose. The word is "timeout". */
import { agent, money } from '@nexgile/adk'
import { getInvoice } from '../../../../examples/refund/src/index.ts'

export const wrong = agent('wrong', {
  role: 'You read invoices.',
  instructions: 'Read the invoice.',
  model: 'main',
  mode: 'read',
  tools: [getInvoice],
  input: { invoiceId: 'text' },
  output: { amount: 'decimal' },
  budget: { money: money('0.10', 'EUR') },
  maxModelCalls: 5,
  // tsc: TS2561 Object literal may only specify known properties, but 'timeOut' does not exist in type
  timeOut: '5m',
})
