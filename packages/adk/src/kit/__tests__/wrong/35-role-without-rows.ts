/** Wrong on purpose. Nothing says which rows the role sees. */
import { object, role } from '@nexgile/adk'

export const wrong = object('wrong', {
  key: ['id'],
  fields: { id: 'text', region: 'text' },
  questions: {
    connection: 'warehouse',
    columns: { region: { agentsMay: ['show', 'group'] } },
    // tsc: TS2322 Type '{ who: "role:sales-de"; }' is not assignable to type 'RoleRows<
    rows: [{ who: role('sales-de') }],
  },
  state: 'draft', owner: role('sales-head'), valid: { from: '2027-01-01', until: null }, source: { kind: 'database', ref: 'warehouse' },
})
