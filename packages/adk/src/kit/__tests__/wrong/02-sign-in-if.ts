/** Wrong on purpose. An "if" of JavaScript about a value of the case: the value is not known while the program is built. */
import { workflow } from '@nexgile/adk'
import { getInvoice } from '../../../../examples/refund/src/index.ts'

export const wrong = workflow('wrong', { timeZone: 'UTC', case: { key: ({ input }) => input.invoiceId }, triggers: [{ id: 'by-hand', kind: 'manual' }], input: { invoiceId: 'text' }, deadline: '1d' }, (w) => {
  const found = w.read('invoice', getInvoice, { invoiceId: w.input.invoiceId })
  // tsc: TS2365 Operator '>' cannot be applied to types 'DecimalExpr' and 'number'.
  if (found.output.amount > 500) w.end('large')
})
