import { describe, expect, test } from 'bun:test'
import { checkCodeUsesRequest, CODE_USES_LIMITS, CodeIndexRequestError } from '../index'

const REPOSITORIES = ['acme/app', 'acme/billing']
const refusal = (raw: unknown): string => {
  try {
    checkCodeUsesRequest(raw, REPOSITORIES)
    return 'taken'
  } catch (error) {
    if (!(error instanceof CodeIndexRequestError)) throw error
    return error.code
  }
}

describe('codeGraph:uses', () => {
  test('fills in what is left out, and keeps what is given', () => {
    expect(checkCodeUsesRequest({ repository: 'acme/app', symbol: ' employees ' }, REPOSITORIES)).toEqual({ repository: 'acme/app', symbol: 'employees', tests: true, steps: 3, offset: 0, limit: 200 })
    const whole = { repository: 'acme/app', symbol: 'Größe', match: 'db/größe.sql:3', column: 'salary', kind: 'writes', tests: false, steps: 1, offset: 200, limit: 50 }
    expect(checkCodeUsesRequest(whole, REPOSITORIES)).toEqual(whole as never)
  })

  test('refuses a repository that is not connected, and any value out of its range', () => {
    expect(refusal({ repository: 'acme/other', symbol: 'x' })).toBe('unknown_repository')
    expect(refusal({ repository: 'ACME/app', symbol: 'x' })).toBe('unknown_repository')
    for (const raw of [
      null, [], 'employees',
      { repository: 'acme/app' }, { repository: 'acme/app', symbol: '' }, { repository: 'acme/app', symbol: '   ' }, { repository: 'acme/app', symbol: 7 },
      ...[{ symbol: 'x'.repeat(CODE_USES_LIMITS.symbolChars + 1) }, { symbol: 'a\nb' }, { symbol: 'a\u0000' }, { match: '' }, { match: 'x'.repeat(CODE_USES_LIMITS.matchChars + 1) }, { column: 'x'.repeat(CODE_USES_LIMITS.columnChars + 1) }, { column: null },
        { steps: 0 }, { steps: 6 }, { steps: 1.5 }, { steps: '2' }, { offset: -1 }, { offset: 5_001 }, { limit: 0 }, { limit: 201 }, { tests: 'no' }, { kind: 'toString' }, { kind: 'deletes' }].map(more => ({ repository: 'acme/app', symbol: 'x', ...more })),
    ]) expect({ raw, code: refusal(raw) }).toEqual({ raw, code: 'invalid_argument' })
  })
})
