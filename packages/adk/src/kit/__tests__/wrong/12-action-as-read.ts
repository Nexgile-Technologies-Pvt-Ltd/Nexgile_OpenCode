/** Wrong on purpose. An action changes something. A step that reads takes a read. */
import { workflow } from '@nexgile/adk'
import { bookRefund } from '../../../../examples/refund/src/index.ts'

export const wrong = workflow('wrong', { timeZone: 'UTC', case: { key: ({ input }) => input.invoiceId }, triggers: [{ id: 'by-hand', kind: 'manual' }], input: { invoiceId: 'text' }, deadline: '1d' }, (w) => {
  // tsc: TS2345 Type '"actions"' is not assignable to type '"reads"'.
  w.read('book', bookRefund, { invoiceId: w.input.invoiceId, amount: '1.00' })
})
