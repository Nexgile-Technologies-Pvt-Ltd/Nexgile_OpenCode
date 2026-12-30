import { expect, test } from 'bun:test'
import { namesOfRequests } from '../../api/names-of-requests.ts'
import { refusalText } from '../refusal.ts'

test('each reason of the Runtime has its sentence, and another one when nothing stands at a field', () => {
  const text = (reason: string | null, hasPlace = false, code = 'bad_request') => refusalText({ code, reason }, hasPlace)
  expect([text('input_wrong', true), text('input_wrong')]).toEqual(['starts.refused.fields', 'starts.refused.changed'])
  expect([text('no_case_key', true), text('no_case_key')]).toEqual(['starts.refused.key', 'starts.refused.noKey'])
  expect(['content_refused', 'case_key_hidden', 'no_such_workflow', 'not_started_this_way', 'not_open', 'case_taken', 'release_revoked', 'release_unusable', 'runtime_full'].map((reason) => text(reason))).toEqual([
    'starts.refused.content', 'starts.refused.keyHidden', 'starts.refused.gone', 'starts.refused.gone', 'starts.refused.notOpen', 'starts.refused.taken', 'starts.refused.release', 'starts.refused.release', 'starts.refused.runtimeFull',
  ])
  expect(text(null, false, 'too_large')).toBe('starts.refused.tooLarge')
  // the page has the general words for these
  for (const reason of [null, 'other_input', 'constructor']) expect(text(reason, false, 'forbidden')).toBeNull()
})

test('the same request keeps its name, and other values get a new one', () => {
  const nameOf = namesOfRequests()
  const first = nameOf({ input: { order: 'A-1' } })
  expect(first).toMatch(/^[0-9a-f]{32}$/)
  expect(nameOf({ input: { order: 'A-1' } })).toBe(first)
  expect(nameOf({ input: { order: 'A-2' } })).not.toBe(first)
  // somebody who goes back to the first values means the first request
  expect(nameOf({ input: { order: 'A-1' } })).toBe(first)
  expect(namesOfRequests()({ input: { order: 'A-1' } })).not.toBe(first)
})
