/** The table of people of a check, as the business map of a package describes a table: everybody sees only the rows that have their own address. */
import { type BusinessObject, ObjectSchema } from '@nexgile/agent-spec/schema'

export function peopleAsObject(id: string, table: string): BusinessObject {
  return ObjectSchema.parse({
    id, title: 'People of the check', description: 'Made by the check of the connection.', table, key: ['owner', 'n'],
    fields: {
      owner: { type: 'string', title: 'Owner', column: 'owner', agents_may: ['show', 'group'] },
      n: { type: 'integer', title: 'Number', column: 'n', agents_may: ['show', 'add_up'] },
    },
    questions: { connection: 'checked', rows: [{ who: 'role:member', where: 'owner == ${person.email}' }] },
    state: 'approved', source: { kind: 'database', ref: 'checked', place: table }, owner: 'role:member', valid: { from: '2026-01-01', until: null },
  })
}
