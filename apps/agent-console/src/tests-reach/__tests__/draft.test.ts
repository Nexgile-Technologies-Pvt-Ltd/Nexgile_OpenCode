import { describe, expect, test } from 'bun:test'
import { NOBODY_OUTSIDE, TestsReachSchema } from '@nexgile/agent-spec/tests-reach'
import { connectionsToTick, draftOf, isSameDraft, problemOfDraft, valueOfDraft } from '../draft.ts'

describe('who knows that it is a test', () => {
  test('nobody is named before an administrator names somebody', () => {
    for (const nothing of [{}, null, undefined, NOBODY_OUTSIDE]) {
      expect(draftOf(nothing)).toEqual({ people: '', connections: [] })
      expect(valueOfDraft(draftOf(nothing))).toEqual({ people: [], connections: [] })
    }
  })

  test('what is saved is read again as the same, and the Runtime takes it', () => {
    const said = { people: ['tester@agency.com', '+49 170 1234567', 'agency.com'], connections: ['crm', 'sandbox'] }
    const draft = draftOf(said)
    expect(valueOfDraft(draft)).toEqual(said)
    expect(TestsReachSchema.safeParse(valueOfDraft(draft)).success).toBe(true)
    expect(isSameDraft(draft, { people: `\n ${draft.people} \n\n`, connections: ['sandbox', 'crm'] })).toBe(true)
    expect(isSameDraft(draft, { ...draft, connections: ['crm'] })).toBe(false)
  })

  test('what cannot be saved says which line it is, and the Runtime takes neither', () => {
    const wrong = (people: string) => problemOfDraft({ people, connections: [] })
    for (const fine of ['', 'tester@agency.com', 'Agency.com\ntester@agency.org', '+49 170 1234567\n+41 44 1234567']) expect(wrong(fine)).toBeNull()
    for (const [people, text, line] of [
      ['tester@agency.com\n0170 1234567', 'wrong', '0170 1234567'], ['Anna', 'wrong', 'Anna'], ['Agency.com\ngmail.com', 'public', 'gmail.com'], ['@agency.com', 'wrong', '@agency.com'], ['tester@agency.com\nTESTER@agency.com', 'twice', 'TESTER@agency.com'],
    ] as const) {
      expect(wrong(people)).toEqual({ text: `testsReach.people.${text}`, line })
      expect(TestsReachSchema.safeParse(valueOfDraft({ people, connections: [] })).success).toBe(false)
    }
  })
})

test('a connection through which something can go out can be ticked, and one that is gone can be taken away again', () => {
  const all = [{ name: 'sandbox', kind: 'http', test: true }, { name: 'crm', kind: 'mcp' }, { name: 'files', kind: 's3' }, { name: 'models', kind: 'model' }] as unknown as Parameters<typeof connectionsToTick>[0]
  expect(connectionsToTick(all, ['crm', 'old-mail'])).toEqual([
    { name: 'crm', isForTests: false, isGone: false }, { name: 'old-mail', isForTests: false, isGone: true }, { name: 'sandbox', isForTests: true, isGone: false },
  ])
  expect(connectionsToTick([], [])).toEqual([])
})
