import { describe, expect, it } from 'bun:test'
import type { ArtifactVersion } from '@nexgile/core/types'
import { noChecksReason } from '../ArtifactChecks'

const version = (author: 'agent' | 'user') => ({ n: 1, author } as unknown as ArtifactVersion)

describe('noChecksReason (the Checks tab with nothing to show)', () => {
  it('says a document or code is never drawn, so never checked', () => {
    expect(noChecksReason('doc', version('agent'))).toBe('notDrawn')
    expect(noChecksReason('code', version('user'))).toBe('notDrawn')
  })
  it("says a version the person wrote is not looked at, and otherwise that the check has not come in", () => {
    expect(noChecksReason('html', version('user'))).toBe('byYou')
    expect(noChecksReason('slides', version('agent'))).toBe('pending')
    expect(noChecksReason(undefined, undefined)).toBe('pending')
  })
})
