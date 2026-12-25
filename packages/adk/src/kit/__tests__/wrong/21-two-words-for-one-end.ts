/** Wrong on purpose. A range has one word for each end: "more" or "atLeast", not both. */
import { role, rule } from '@nexgile/adk'

export const wrong = rule('wrong', {
  input: { amount: 'decimal', paid: 'boolean' },
  output: { allowed: 'boolean' },
  table: {
    fits: 'first',
    rows: [
      // tsc: TS2322 Types of property 'atLeast' are incompatible.
      { id: 'some', when: { amount: { more: '1.00', atLeast: '2.00' } }, then: { allowed: true } },
    ],
    otherwise: { allowed: false },
  },
  state: 'approved',
  owner: role('finance-head'),
  valid: { from: '2027-01-01', until: null },
  source: { kind: 'person', ref: 'The head of finance' },
})
