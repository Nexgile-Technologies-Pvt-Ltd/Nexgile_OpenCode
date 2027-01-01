/** AUT-2: what stands in the form of a trigger waits for the same person and the same task, and only what a form can hold is taken back. */
import { expect, test } from 'bun:test'
import { TASK_TRIGGER_TYPES } from '@nexgile/platform-client'
import { KEPT_TYPING_PREFIX } from '../../../../security/clear-browser-data'
import { forgetForm, keepForm, readForm, type KeptForm } from '../kept-form'
import { draftOf, withTyped } from '../trigger-form'
import { FULL } from './examples'

const memory = () => {
  const held = new Map<string, string>()
  return { held, getItem: (key: string) => held.get(key) ?? null, setItem: (key: string, value: string) => void held.set(key, value), removeItem: (key: string) => void held.delete(key) }
}
const PLACE = { orgId: 'o1', workspaceId: 'w1', taskId: 't1' }

test('every kind of trigger comes back as it was, with what was typed', () => {
  const storage = memory()
  for (const type of TASK_TRIGGER_TYPES) {
    const form: KeptForm = { of: { id: 's1', version: 3 }, draft: withTyped(draftOf(FULL[type]), 'words', 'half a w'), names: { p1: 'Größe <b>' } }
    keepForm('u1', PLACE, form, storage)
    expect(readForm('u1', PLACE, storage)).toEqual(form)
  }
  // one for each task and person, under the name that a sign-out takes away
  expect([...storage.held.keys()]).toEqual([`${KEPT_TYPING_PREFIX}u1.trigger.w1.t1`])
  expect(readForm('u2', PLACE, storage)).toBeNull()
  expect(readForm('u1', { ...PLACE, taskId: 't2' }, storage)).toBeNull()
  forgetForm('u1', PLACE, storage)
  expect(readForm('u1', PLACE, storage)).toBeNull()
})

test('what is no form is none: another version of the app may have written it', () => {
  const good = { of: null, draft: { type: 'alarm', values: { projectId: 'p1' } }, names: {} }
  const read = (value: unknown) => readForm('u1', PLACE, { ...memory(), getItem: () => (typeof value === 'string' ? value : JSON.stringify(value)) })
  expect(read(good)).toEqual(good as KeptForm)
  for (const bad of [
    '{', 'null', [], { ...good, names: { a: 1 } }, { ...good, of: {} }, { ...good, of: { id: 's1' } }, { ...good, draft: { type: 'of tomorrow', values: {} } }, { ...good, draft: { type: 'alarm' } },
    { ...good, draft: { type: 'alarm', values: { words: [{}] } } }, { ...good, draft: { type: 'alarm', values: { words: null } } }, { ...good, draft: { type: 'alarm', values: {}, typed: { words: 1 } } },
  ]) expect([bad, read(bad)]).toEqual([bad, null])
})
