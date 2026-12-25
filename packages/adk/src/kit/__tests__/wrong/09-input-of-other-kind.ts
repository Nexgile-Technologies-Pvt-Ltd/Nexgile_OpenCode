/** Wrong on purpose. The number of the invoice is a text, not a number. */
import { workflow } from '@nexgile/adk'
import { getInvoice } from '../../../../examples/refund/src/index.ts'

export const wrong = workflow('wrong', { timeZone: 'UTC', case: { key: ({ input }) => input.invoiceId }, triggers: [{ id: 'by-hand', kind: 'manual' }], input: { invoiceId: 'text' }, deadline: '1d' }, (w) => {
  // tsc: TS2322 Type 'number' is not assignable to type 'ValueFor<Field<{ kind: "text"; of: string; }, false>>'.
  w.read('invoice', getInvoice, { invoiceId: 5 })
})
