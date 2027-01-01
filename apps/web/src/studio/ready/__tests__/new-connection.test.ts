import { expect, test } from 'bun:test'
import { entryOf } from '../NewConnection'

test('an entry says what was chosen, and nothing where the form asks for all of it', () => {
  const none = { app: '', base: '', access: 'person' } as const
  expect(entryOf('Shop', none)).toBeUndefined()
  expect(entryOf('Tasks', { ...none, app: 'todoist' })).toEqual({ title: 'Tasks', kind: 'app', app: 'todoist', access: 'person' })
  // a base belongs to the area, so nobody signs in to it
  for (const chosen of [{ app: ':knowledge' }, { kind: 'knowledge' }]) expect(entryOf('Solutions', { ...none, base: 'solutions', ...chosen })).toEqual({ title: 'Solutions', kind: 'knowledge', base: 'solutions', access: 'itself' })
  // where one kind alone fits, nobody has to find it again in the form
  expect(entryOf('Portal', { ...none, kind: 'web' })).toEqual({ title: 'Portal', kind: 'web' })
  expect(entryOf('Tasks', { ...none, app: 'todoist', kind: 'app' })).toEqual({ title: 'Tasks', kind: 'app', app: 'todoist', access: 'person' })
})
