/** Wrong on purpose. The status is "open", "paid" or "refunded". It is never "closed". */
import { workflow } from '@nexgile/adk'
import { getInvoice } from '../../../../examples/refund/src/index.ts'

export const wrong = workflow('wrong', { timeZone: 'UTC', case: { key: ({ input }) => input.invoiceId }, triggers: [{ id: 'by-hand', kind: 'manual' }], input: { invoiceId: 'text' }, deadline: '1d' }, (w) => {
  const found = w.read('invoice', getInvoice, { invoiceId: w.input.invoiceId })
  // tsc: TS2345 Argument of type '"closed"' is not assignable to parameter of type 'TextExpr<string> | "open" | "paid" | "refunded"'.
  w.end('closed', { when: found.output.status.is('closed') })
})
