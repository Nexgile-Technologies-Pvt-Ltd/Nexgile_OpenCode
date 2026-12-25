/** Wrong on purpose. The rule gets yes or no in "paid", and the row compares it with a word. */
import { role, rule } from '@nexgile/adk'

export const wrong = rule('wrong', {
  input: { amount: 'decimal', paid: 'boolean' },
  output: { allowed: 'boolean' },
  table: {
    fits: 'first',
    rows: [
      // tsc: TS2322 Type 'string' is not assignable to type 'Cell<{ readonly amount: "decimal"; readonly paid: "boolean"; }, "boolean"> | undefined'.
      { id: 'paid', when: { paid: 'yes' }, then: { allowed: true } },
    ],
    otherwise: { allowed: false },
  },
  state: 'approved',
  owner: role('finance-head'),
  valid: { from: '2027-01-01', until: null },
  source: { kind: 'person', ref: 'The head of finance' },
})
