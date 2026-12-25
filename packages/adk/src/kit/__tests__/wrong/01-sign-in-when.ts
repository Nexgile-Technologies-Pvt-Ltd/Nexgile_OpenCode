/** Wrong on purpose. A sign of JavaScript compares two values while the program is built, not in a run. The kit has "above" for it. */
import { workflow } from '@nexgile/adk'
import { getInvoice } from '../../../../examples/refund/src/index.ts'

export const wrong = workflow('wrong', { timeZone: 'UTC', case: { key: ({ input }) => input.invoiceId }, triggers: [{ id: 'by-hand', kind: 'manual' }], input: { invoiceId: 'text' }, deadline: '1d' }, (w) => {
  const found = w.read('invoice', getInvoice, { invoiceId: w.input.invoiceId })
  // tsc: TS2365 Operator '>' cannot be applied to types 'DecimalExpr' and 'number'.
  w.end('large', { when: found.output.amount > 500 })
})
