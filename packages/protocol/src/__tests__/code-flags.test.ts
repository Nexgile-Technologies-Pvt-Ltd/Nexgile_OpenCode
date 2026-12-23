import { describe, expect, test } from 'bun:test'
import { checkCodeFlagsRequest, CODE_FLAGS_LIMITS, CodeIndexRequestError } from '../index'

describe('codeGraph:flagReads', () => {
  const repositories = ['acme/app', 'acme/billing']
  test('takes a connected repository and names, each once', () => {
    expect(checkCodeFlagsRequest({ repository: 'acme/app', names: ['new-pricing', ' beta ', 'new-pricing'], hidden: [1] }, repositories)).toStrictEqual({ repository: 'acme/app', names: ['new-pricing', 'beta'] })
  })
  test('refuses anything else', () => {
    const long = 'x'.repeat(CODE_FLAGS_LIMITS.nameChars)
    for (const raw of [
      { repository: 'acme/other', names: ['a'] },
      { repository: 'acme/app' },
      { repository: 'acme/app', names: [] },
      { repository: 'acme/app', names: 'a' },
      { repository: 'acme/app', names: ['a', undefined] },
      { repository: 'acme/app', names: ['a', null] },
      { repository: 'acme/app', names: ['a', ''] },
      { repository: 'acme/app', names: ['a\nb'] },
      { repository: 'acme/app', names: [`${long}y`] },
      { repository: 'acme/app', names: Array.from({ length: CODE_FLAGS_LIMITS.names + 1 }, (_, i) => `f${i}`) },
      { repository: 'acme/app', names: Array.from({ length: CODE_FLAGS_LIMITS.names }, (_, i) => `${i}`.padEnd(CODE_FLAGS_LIMITS.nameChars, 'x')) },
      null,
      'acme/app',
    ]) {
      expect(() => checkCodeFlagsRequest(raw, repositories)).toThrow(CodeIndexRequestError)
    }
  })
})
