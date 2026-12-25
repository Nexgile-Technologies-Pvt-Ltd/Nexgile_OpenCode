/** Wrong on purpose. Yes and no have no order, so a range says nothing about them. */
import { role, rule } from '@nexgile/adk'

export const wrong = rule('wrong', {
  input: { amount: 'decimal', paid: 'boolean' },
  output: { allowed: 'boolean' },
  table: {
    fits: 'first',
    rows: [
      // tsc: TS2353 Object literal may only specify known properties, and 'more' does not exist in type 'readonly boolean[] | { expr:
      { id: 'paid', when: { paid: { more: 0 } }, then: { allowed: true } },
    ],
    otherwise: { allowed: false },
  },
  state: 'approved',
  owner: role('finance-head'),
  valid: { from: '2027-01-01', until: null },
  source: { kind: 'person', ref: 'The head of finance' },
})
