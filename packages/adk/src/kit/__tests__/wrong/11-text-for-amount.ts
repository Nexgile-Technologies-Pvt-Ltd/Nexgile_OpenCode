/** Wrong on purpose. The action takes an amount, and gets the status, which is a text. */
import { workflow } from '@nexgile/adk'
import { bookRefund, getInvoice } from '../../../../examples/refund/src/index.ts'

export const wrong = workflow('wrong', { timeZone: 'UTC', case: { key: ({ input }) => input.invoiceId }, triggers: [{ id: 'by-hand', kind: 'manual' }], input: { invoiceId: 'text' }, deadline: '1d' }, (w) => {
  const found = w.read('invoice', getInvoice, { invoiceId: w.input.invoiceId })
  // tsc: TS2322 Type 'TextExpr<"open" | "paid" | "refunded">' is not assignable to type 'IntegerExpr | DecimalExpr'.
  w.action('book', bookRefund, { invoiceId: w.input.invoiceId, amount: found.output.status })
})
