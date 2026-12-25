/** Wrong on purpose. An action says who approves it, also when nobody has to: { when: 'never', reason: '…' }. */
import { action, role } from '@nexgile/adk'
import { getRefund, invoice } from '../../../../examples/refund/src/index.ts'

// tsc: TS2345 Property 'approval' is missing in type
export const wrong = action('wrong', {
  effect: 'final',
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
})
