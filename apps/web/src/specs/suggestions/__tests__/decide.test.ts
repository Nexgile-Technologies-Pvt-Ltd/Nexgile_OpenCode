/** Who is offered Accept and Reject on a document: the right to decide, and on an approved one the right to reopen it. */
import { describe, expect, test } from 'bun:test'
import { PlatformApiError, type SpecApprovals } from '@nexgile/platform-client'
import { LOCALE_REGISTRY } from '@nexgile/shared/i18n'
import { decideRight, lockedFileOf } from '../decide'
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
    // by the name on its tab, on the new screens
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
