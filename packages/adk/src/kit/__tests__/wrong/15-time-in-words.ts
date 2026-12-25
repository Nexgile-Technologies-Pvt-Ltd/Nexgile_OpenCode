/** Wrong on purpose. A time is a number and one letter: "2d". */
import { workflow } from '@nexgile/adk'

export const wrong = workflow('wrong', { timeZone: 'UTC', case: { key: ({ input }) => input.invoiceId }, triggers: [{ id: 'by-hand', kind: 'manual' }], input: { invoiceId: 'text' }, deadline: '1d' }, (w) => {
  // tsc: TS2322 Type '"2 days"' is not assignable to type '`${number}s` | `${number}m` | `${number}h` | `${number}d`'.
  w.wait('rest', { for: '2 days' })
})
