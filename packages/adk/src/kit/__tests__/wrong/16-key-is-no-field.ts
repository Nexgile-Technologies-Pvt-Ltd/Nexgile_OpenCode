/** Wrong on purpose. The key of an object names its own fields. */
import { object, role } from '@nexgile/adk'

export const wrong = object('wrong', {
  // tsc: TS2322 Type '"number"' is not assignable to type '"amount" | "invoiceId"'.
  key: ['number'],
  fields: { invoiceId: 'text', amount: 'decimal' },
  state: 'approved',
  owner: role('finance-head'),
  valid: { from: '2027-01-01', until: null },
  source: { kind: 'service', ref: 'ledgerly' },
})
