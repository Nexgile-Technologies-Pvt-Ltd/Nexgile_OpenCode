/** Who is offered Accept and Reject on a document: the right to decide, and on an approved one the right to reopen it. */
import { describe, expect, test } from 'bun:test'
import { PlatformApiError, type SpecApprovals } from '@nexgile/platform-client'
import { LOCALE_REGISTRY } from '@nexgile/shared/i18n'
import { decideRight, decideSuggestion, lockedFileOf } from '../decide'
import { decisionErrorKey } from '../errors'

const approvals = (mayReopen: boolean, state: 'current' | 'approved' = 'approved') =>
  ({ phases: [{ phase: 'requirements', documentId: 'doc-1', state, mayReopen }] }) as unknown as SpecApprovals
const at = (over: Partial<Parameters<typeof decideRight>[0]> = {}) =>
  ({ allowed: ['suggestion.decide'], locked: true, specId: 'spec-1', kind: 'requirements', documentId: 'doc-1', ...over }) as Parameters<typeof decideRight>[0]

describe('decideRight', () => {
  test('on an approved document only somebody who may reopen its phase decides', () => {
    expect(decideRight(at(), approvals(true))).toBe('yes')
    expect(decideRight(at(), approvals(false))).toBe('needs_reopen')
  })

  test('nothing changes for a document that is not approved, or for somebody who never decides', () => {
    expect(decideRight(at({ locked: false }), approvals(false, 'current'))).toBe('yes')
    expect(decideRight(at({ specId: null, kind: 'steering' }), null)).toBe('yes')
    expect(decideRight(at({ allowed: ['suggestion.create'] }), approvals(true))).toBe('no')
  })

  test('somebody with a part of the project never reopens an approval, so an approved document offers them no decision', () => {
    expect(decideRight(at({ part: true }), null)).toBe('needs_reopen')
    expect(decideRight(at({ part: true, locked: false }), null)).toBe('yes')
    expect(decideRight(at({ part: true, kind: 'feature', specId: null }), null)).toBe('yes')
  })

  test('while the approvals are not known, or still from before the approval, the server decides', () => {
    expect(decideRight(at(), null)).toBe('yes')
    expect(decideRight(at(), approvals(false, 'current'))).toBe('yes')
    expect(decideRight(at({ documentId: 'doc-2' }), approvals(false))).toBe('yes')
  })

  test('the file an accepted suggestion reopens', () => {
    expect(lockedFileOf(at())).toBe('requirements.md')
    // by the name on its tab
    expect(lockedFileOf(at(), (kind) => kind.toUpperCase())).toBe('REQUIREMENTS')
    expect(lockedFileOf(at({ locked: false }))).toBeNull()
    expect(lockedFileOf(at({ kind: 'feature', specId: null }))).toBeNull()
  })
})

test('a refused decision speaks of deciding, not of suggesting', () => {
  const refused = decisionErrorKey(new PlatformApiError({ status: 403, code: 'forbidden', message: 'x' }))
  expect((LOCALE_REGISTRY.en.messages as Record<string, string>)[refused]).toBe("You can't accept or reject suggestions on this document. On an approved document, only people who may reopen it can.")
  expect(decisionErrorKey(new PlatformApiError({ status: 409, code: 'already_decided', message: 'x' }))).toBe('specs.suggestions.errors.alreadyDecided')
})

describe('decideSuggestion', () => {
  const ME = 'user-1'
  const cut = () => new PlatformApiError({ status: 0, code: 'network', message: 'x' })
  const decided = (status: string, decidedBy: string | null) => new PlatformApiError({ status: 409, code: 'already_decided', message: 'x', details: { status, decidedBy, decidedByName: 'Ana', decidedAt: null } })
  /** The server's answers one after the other; whatever comes after them is a decision made. */
  function server(...answers: unknown[]) {
    const asked: unknown[][] = []
    const call = async (...request: unknown[]) => {
      asked.push(request)
      const answer = answers[asked.length - 1]
      if (answer) throw answer
    }
    return { client: { call } as unknown as Parameters<typeof decideSuggestion>[0], asked }
  }
  const of = { orgId: 'org-1', id: 's-1', me: ME }
  const decide = (s: ReturnType<typeof server>, decision: 'accept' | 'reject' = 'accept', over: Partial<Parameters<typeof decideSuggestion>[1]> = {}) => decideSuggestion(s.client, { ...of, ...over }, decision, [0, 0])
  const problemOf = (deciding: Promise<void>) => deciding.then(() => null, (error: unknown) => decisionErrorKey(error))

  test('asks once, and sends why with a rejection', async () => {
    const s = server()
    await decide(s)
    await decide(s, 'reject', { note: 'Too long' })
    await decide(s, 'reject', { note: '' })
    const params = { orgId: 'org-1', suggestionId: 's-1' }
    expect(s.asked).toEqual([['specs.suggestions.accept', { params }], ['specs.suggestions.reject', { params, body: { note: 'Too long' } }], ['specs.suggestions.reject', { params }]])
  })

  test('is sent again when the network cut the request short, with the same words, and three times at most', async () => {
    const once = server(cut())
    await decide(once, 'reject', { note: 'Too long' })
    expect(once.asked).toHaveLength(2)
    expect(once.asked[1]).toEqual(once.asked[0]!)
    const twice = server(cut(), cut())
    await decide(twice)
    expect(twice.asked).toHaveLength(3)
    const away = server(cut(), cut(), cut(), cut())
    expect(await problemOf(decide(away))).toBe('specs.suggestions.errors.notApplied')
    expect(away.asked).toHaveLength(3)
  })

  test('is done when only the answer was lost, or when the person had already decided the same', async () => {
    expect(await problemOf(decide(server(cut(), decided('accepted', ME))))).toBeNull()
    expect(await problemOf(decide(server(cut(), decided('rejected', ME)), 'reject'))).toBeNull()
    expect(await problemOf(decide(server(decided('accepted', ME))))).toBeNull()
  })

  test('says so when somebody else decided it, or the person the other way', async () => {
    const said = 'specs.suggestions.errors.alreadyDecided'
    expect(await problemOf(decide(server(cut(), decided('accepted', 'user-2'))))).toBe(said)
    expect(await problemOf(decide(server(cut(), decided('rejected', ME))))).toBe(said)
    expect(await problemOf(decide(server(decided('accepted', ME)), 'reject'))).toBe(said)
    expect(await problemOf(decide(server(decided('accepted', null)), 'accept', { me: null }))).toBe(said)
    // another refusal stays one, whatever it says beside
    const outdated = new PlatformApiError({ status: 409, code: 'suggestion_outdated', message: 'x', details: { status: 'accepted', decidedBy: ME } })
    expect(await problemOf(decide(server(outdated)))).toBe('specs.suggestions.errors.outdated')
  })

  test('is not sent again when the server answered, or said nothing for long', async () => {
    for (const error of [{ status: 503, code: 'unavailable' }, { status: 403, code: 'forbidden' }, { status: 409, code: 'suggestion_outdated' }, { status: 0, code: 'timeout' }] as const) {
      const s = server(new PlatformApiError({ ...error, message: 'x' }))
      expect(await problemOf(decide(s))).not.toBeNull()
      expect(s.asked).toHaveLength(1)
    }
  })
})
