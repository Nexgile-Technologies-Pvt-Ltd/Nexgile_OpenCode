/** Wrong on purpose. The rule answers yes or no, and the row answers with a word. */
import { role, rule } from '@nexgile/adk'

export const wrong = rule('wrong', {
  input: { amount: 'decimal', paid: 'boolean' },
  output: { allowed: 'boolean' },
  table: {
    fits: 'first',
    rows: [
      // tsc: TS2322 Type '"yes"' is not assignable to type 'Answer<"boolean"> | undefined'.
      { id: 'paid', when: { paid: true }, then: { allowed: 'yes' } },
    ],
    otherwise: { allowed: false },
  },
  state: 'approved',
  owner: role('finance-head'),
  valid: { from: '2027-01-01', until: null },
  source: { kind: 'person', ref: 'The head of finance' },
})
