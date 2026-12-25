/** Wrong on purpose. The input has "invoiceId", not "invoiceID". */
import { workflow } from '@nexgile/adk'
import { getInvoice } from '../../../../examples/refund/src/index.ts'

export const wrong = workflow('wrong', { timeZone: 'UTC', case: { key: ({ input }) => input.invoiceId }, triggers: [{ id: 'by-hand', kind: 'manual' }], input: { invoiceId: 'text' }, deadline: '1d' }, (w) => {
  // tsc: TS2551 Property 'invoiceID' does not exist on type 'ObjectExpr<{ readonly invoiceId: "text"; }>'. Did you mean 'invoiceId'?
  w.read('invoice', getInvoice, { invoiceId: w.input.invoiceID })
})
