import { expect, test } from 'bun:test'
import { calledTo } from '../sign-in.ts'

test('people read the name of the system, and behind it which connection it is', () => {
  expect(calledTo('team-mail', { app: 'google-workspace' })).toBe('Google Workspace (team-mail)')
  expect(calledTo('google-workspace', { app: 'google-workspace' })).toBe('Google Workspace')
  // what this version does not know, and what is no ready connection, has only its own name
  expect(calledTo('team-mail', { app: 'made-up' })).toBe('team-mail')
  expect(calledTo('desk', {})).toBe('desk')
})
