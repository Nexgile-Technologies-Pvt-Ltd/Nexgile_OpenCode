/** Wrong on purpose. A row of the table asks about "status", and the rule gets no such field. */
import { role, rule } from '@nexgile/adk'

export const wrong = rule('wrong', {
  input: { amount: 'decimal', paid: 'boolean' },
  output: { allowed: 'boolean' },
  table: {
    fits: 'first',
    rows: [
      // tsc: TS2353 Object literal may only specify known properties, and 'status' does not exist in type
      { id: 'paid', when: { status: 'paid' }, then: { allowed: true } },
    ],
    otherwise: { allowed: false },
  },
  state: 'approved',
  owner: role('finance-head'),
  valid: { from: '2027-01-01', until: null },
  source: { kind: 'person', ref: 'The head of finance' },
})
