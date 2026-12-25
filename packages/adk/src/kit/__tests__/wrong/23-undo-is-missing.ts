/** Wrong on purpose. An action that can be taken back names the action that takes it back. */
import { action, role } from '@nexgile/adk'
import { getRefund, invoice } from '../../../../examples/refund/src/index.ts'

// tsc: TS2345 Property 'undo' is missing in type
export const wrong = action('wrong', {
  effect: 'reversible',
  object: invoice,
  connection: 'ledgerly',
  call: { method: 'POST', path: '/refunds' },
  input: { invoiceId: 'text' },
  key: ({ input }) => [input.invoiceId],
  keySentAs: 'none',
  check: { read: getRefund, expect: ({ output }) => output.status.is('booked') },
  limit: { max: 'none', reason: 'It is a test.' },
  state: 'approved',
  owner: role('finance-head'),
  valid: { from: '2027-01-01', until: null },
  source: { kind: 'service', ref: 'ledgerly' },
  approval: { when: 'never', reason: 'It is a test.' },
})
