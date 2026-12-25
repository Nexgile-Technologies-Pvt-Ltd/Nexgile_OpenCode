/** Wrong on purpose. A run ends as "done" or "failed". */
import { workflow } from '@nexgile/adk'

export const wrong = workflow('wrong', { timeZone: 'UTC', case: { key: ({ input }) => input.invoiceId }, triggers: [{ id: 'by-hand', kind: 'manual' }], input: { invoiceId: 'text' }, deadline: '1d' }, (w) => {
  // tsc: TS2322 Type '"finished"' is not assignable to type '"done" | "failed" | undefined'.
  w.end('over', { state: 'finished' })
})
