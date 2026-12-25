/** Wrong on purpose. The read needs the number of the invoice. */
import { workflow } from '@nexgile/adk'
import { getInvoice } from '../../../../examples/refund/src/index.ts'

export const wrong = workflow('wrong', { timeZone: 'UTC', case: { key: ({ input }) => input.invoiceId }, triggers: [{ id: 'by-hand', kind: 'manual' }], input: { invoiceId: 'text' }, deadline: '1d' }, (w) => {
  // tsc: TS2345 Property 'invoiceId' is missing in type '{}'
  w.read('invoice', getInvoice, {})
})
