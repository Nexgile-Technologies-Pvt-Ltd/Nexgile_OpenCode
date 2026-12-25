/** Wrong on purpose. An agent thinks, and an action changes something. A step that acts takes an action. */
import { workflow } from '@nexgile/adk'
import { letterReader } from '../../../../examples/refund/src/index.ts'

export const wrong = workflow('wrong', { timeZone: 'UTC', case: { key: ({ input }) => input.invoiceId }, triggers: [{ id: 'by-hand', kind: 'manual' }], input: { invoiceId: 'text' }, deadline: '1d' }, (w) => {
  // tsc: TS2345 Type '"agents"' is not assignable to type '"actions"'.
  w.action('think', letterReader, { invoiceId: w.input.invoiceId, letter: 'I want my money back.' })
})
