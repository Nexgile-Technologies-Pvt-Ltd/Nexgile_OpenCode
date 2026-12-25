/** Wrong on purpose. The read has no field "customer", so the value would be lost. */
import { workflow } from '@nexgile/adk'
import { getInvoice } from '../../../../examples/refund/src/index.ts'

export const wrong = workflow('wrong', { timeZone: 'UTC', case: { key: ({ input }) => input.invoiceId }, triggers: [{ id: 'by-hand', kind: 'manual' }], input: { invoiceId: 'text' }, deadline: '1d' }, (w) => {
  // tsc: TS2353 Object literal may only specify known properties, and 'customer' does not exist in type
  w.read('invoice', getInvoice, { invoiceId: w.input.invoiceId, customer: 'C-1' })
})
