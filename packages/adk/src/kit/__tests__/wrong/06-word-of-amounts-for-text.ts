/** Wrong on purpose. "above" compares amounts. The number of an invoice is a text. */
import { workflow } from '@nexgile/adk'

export const wrong = workflow('wrong', { timeZone: 'UTC', case: { key: ({ input }) => input.invoiceId }, triggers: [{ id: 'by-hand', kind: 'manual' }], input: { invoiceId: 'text' }, deadline: '1d' }, (w) => {
  // tsc: TS2339 Property 'above' does not exist on type 'TextExpr<string>'.
  w.end('high', { when: w.input.invoiceId.above('500') })
})
