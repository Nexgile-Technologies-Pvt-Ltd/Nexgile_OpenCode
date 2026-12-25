/** Wrong on purpose. The read gives no field "total". */
import { workflow } from '@nexgile/adk'
import { getInvoice } from '../../../../examples/refund/src/index.ts'

export const wrong = workflow('wrong', { timeZone: 'UTC', case: { key: ({ input }) => input.invoiceId }, triggers: [{ id: 'by-hand', kind: 'manual' }], input: { invoiceId: 'text' }, deadline: '1d' }, (w) => {
  const found = w.read('invoice', getInvoice, { invoiceId: w.input.invoiceId })
  // tsc: TS2339 Property 'total' does not exist on type 'ObjectExpr<
  w.end('done', { message: `The total is ${found.output.total}.` })
})
