/** Wrong on purpose. A rule has no outside that can fail, so it is not tried again. */
import { workflow } from '@nexgile/adk'
import { refundAllowed } from '../../../../examples/refund/src/index.ts'

export const wrong = workflow('wrong', { timeZone: 'UTC', case: { key: ({ input }) => input.invoiceId }, triggers: [{ id: 'by-hand', kind: 'manual' }], input: { invoiceId: 'text' }, deadline: '1d' }, (w) => {
  // tsc: TS2353 Object literal may only specify known properties, and 'retry' does not exist in type 'StepOptions<
  w.rule('decide', refundAllowed, { amount: '1.00', status: 'paid' }, { retry: { attempts: 2, wait: '1s' } })
})
