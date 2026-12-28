/** Wrong on purpose. The formula adds up a text. */
import { number, object, role } from '@nexgile/adk'

const FROM = { state: 'draft', owner: role('sales-head'), valid: { from: '2027-01-01', until: null }, source: { kind: 'database', ref: 'warehouse' } } as const
const order = object('order', { key: ['id'], fields: { id: 'text', region: 'text' }, questions: { connection: 'warehouse', columns: { region: { agentsMay: ['show'] } }, rows: [] }, ...FROM })

export const wrong = number('wrong', {
  object: order,
  // tsc: TS2345 Argument of type 'TextExpr<string>' is not assignable to parameter of type 'Amount'.
  formula: ({ row, sum }) => sum(row.region),
  ...FROM,
})
