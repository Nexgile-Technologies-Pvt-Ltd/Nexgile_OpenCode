/** Wrong on purpose. A link holds when a field of its first object has a value. The invoice has no field "kind". */
import { link, role } from '@nexgile/adk'
import { invoice } from '../../../../examples/refund/src/index.ts'

export const wrong = link('wrong', {
  from: { object: invoice, fields: ['customerId'] },
  to: { object: invoice, fields: ['customerId'] },
  many: 'both',
  // tsc: TS2322 Type '"kind"' is not assignable to type '"amount" | "invoiceId" | "customerId" | "status"'.
  when: { field: 'kind', equals: 1 },
  state: 'approved',
  owner: role('finance-head'),
  valid: { from: '2027-01-01', until: null },
  source: { kind: 'service', ref: 'ledgerly' },
})
