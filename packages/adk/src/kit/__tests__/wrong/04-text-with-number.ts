/** Wrong on purpose. A text is compared with a number. */
import { workflow } from '@nexgile/adk'
import { getInvoice } from '../../../../examples/refund/src/index.ts'

export const wrong = workflow('wrong', { timeZone: 'UTC', case: { key: ({ input }) => input.invoiceId }, triggers: [{ id: 'by-hand', kind: 'manual' }], input: { invoiceId: 'text' }, deadline: '1d' }, (w) => {
  const found = w.read('invoice', getInvoice, { invoiceId: w.input.invoiceId })
  // tsc: TS2345 Argument of type '5' is not assignable to parameter of type 'TextExpr<string> | "open" | "paid" | "refunded"'.
  w.end('five', { when: found.output.status.is(5) })
})
