/** WIS-4, CTL-3: whom an administrator can let ask one database. */
import { expect, test } from 'bun:test'
import { ORG_ROLES } from '@nexgile/platform-client'
import { canAsk } from '../PeopleChoice'

test('whoever may ask a database is in the list: by their role, or through a role of the organisation that opens it', () => {
  expect(ORG_ROLES.filter((role) => canAsk({ role }))).toEqual(['owner', 'admin', 'editor'])
  expect(canAsk({ role: 'viewer', worksIn: ['data'] })).toBe(true)
  // a role of the organisation that opens something else does not
  expect(canAsk({ role: 'viewer', worksIn: ['cowork', 'specs'] })).toBe(false)
  expect(canAsk({ role: 'editor', accountDeleted: true })).toBe(false)
})
