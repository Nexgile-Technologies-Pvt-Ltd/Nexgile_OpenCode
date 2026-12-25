/** Wrong on purpose. The word is "keySentAs". The message names the word that is not known, although the action has functions in it. */
import { action, role } from '@nexgile/adk'
import { getRefund, invoice } from '../../../../examples/refund/src/index.ts'

export const wrong = action('wrong', {
  effect: 'final',
  object: invoice,
  connection: 'ledgerly',
  call: { method: 'POST', path: '/refunds' },
  input: { invoiceId: 'text' },
  key: ({ input }) => [input.invoiceId],
  // tsc: TS2561 Object literal may only specify known properties, but 'keySendAs' does not exist in type
  keySendAs: 'none',
  check: { read: getRefund, expect: ({ output }) => output.status.is('booked') },
  limit: { max: 'none', reason: 'It is a test.' },
  state: 'approved',
  owner: role('finance-head'),
  valid: { from: '2027-01-01', until: null },
  source: { kind: 'service', ref: 'ledgerly' },
  approval: { when: 'never', reason: 'It is a test.' },
})
