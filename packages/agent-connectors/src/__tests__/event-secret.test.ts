/** Which connections need a secret that is only for the events of their system (CNX-1, #2009). */
import { expect, test } from 'bun:test'
import { APPS, needsEventSecret } from '../all/index.ts'

const needs = (settings: Record<string, unknown>) => needsEventSecret(settings)

test('one that signs in with a key, and none whose program signs the events with its own secret', () => {
  expect(needs({ app: 'todoist', sign_in: 'key' })).toBe(true)
  // a certificate or the key of a service account is no secret that the program knows too
  for (const signIn of [{ certificate: { client_id: 'agents' } }, { service_account: { acts_for: ['mia@acme.test'] } }]) expect(needs({ app: 'todoist', sign_in: signIn })).toBe(true)
  for (const way of ['program', 'area', 'person']) expect(needs({ app: 'todoist', sign_in: { [way]: { client_id: 'agents' } } })).toBe(false)
})

test('a system that has a secret only for its events needs it whatever the way to sign in', () => {
  const own = Object.values(APPS).filter(({ starts = {} }) => Object.values(starts).some(({ event }) => event?.signature?.secret === 'own'))
  expect(own.length).toBeGreaterThan(0)
  for (const { id } of own) for (const way of ['key', { area: { client_id: 'agents' } }]) expect([id, needs({ app: id, sign_in: way })]).toEqual([id, true])
})

test('none for a system that sends a signed token', () => {
  expect(needs({ app: 'google-workspace', sign_in: { person: { client_id: 'agents' } } })).toBe(false)
})

test('none where the settings let nothing start work, and none of what is no system', () => {
  expect(needs({ app: 'todoist', sign_in: 'key', actions: ['find-tasks'] })).toBe(false)
  expect(needs({ app: 'todoist', sign_in: 'key', starts: [] })).toBe(false)
  expect(needs({ app: 'todoist', sign_in: 'key', actions: ['find-tasks'], starts: ['task-finished'] })).toBe(true)
  for (const settings of [{}, { app: 'nobody-has-it', sign_in: 'key' }, { app: 'constructor', sign_in: 'key' }, { app: 7 }]) expect(needs(settings)).toBe(false)
})
