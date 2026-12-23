import { describe, expect, test } from 'bun:test'
import { checkCodeHistoryRequest, CODE_HISTORY_REQUEST_LIMITS } from '../code-history'
import { CodeIndexRequestError } from '../code-request'

const ok = {
  repository: 'acme-dev/shop',
  repositoryId: '0190a000-0000-7000-8000-000000000001',
  session: 'job:0190a000-0000-7000-8000-0000000000c1',
  commit: 'a'.repeat(40),
  file: 'src/billing/terms.ts',
  from: 3,
  to: 5,
}

describe('codeHistory:lines (DBR-3.2)', () => {
  test('takes the lines of a file at a commit, and nothing more', () => {
    expect(checkCodeHistoryRequest({ ...ok, more: 1 })).toEqual(ok)
    expect(checkCodeHistoryRequest({ ...ok, commit: 'b'.repeat(64), repository: 'group/below/shop', file: 'src/Überweisung (neu)/[id].ts' })).toMatchObject({ repository: 'group/below/shop', file: 'src/Überweisung (neu)/[id].ts' })
    expect(checkCodeHistoryRequest({ ...ok, from: 1, to: CODE_HISTORY_REQUEST_LIMITS.lines }).to).toBe(CODE_HISTORY_REQUEST_LIMITS.lines)
  })

  test('refuses anything else before a command runs', () => {
    const bad = [
      null, 'x', [], {},
      { ...ok, repository: 'shop' }, { ...ok, repository: 'a b/c' }, { ...ok, repository: '/shop' }, { ...ok, repository: `a/${'b'.repeat(512)}` },
      { ...ok, repositoryId: '../x' }, { ...ok, repositoryId: 7 }, { ...ok, session: 'person:1' },
      // a branch, an option, a short id and one in capitals are no commit
      { ...ok, commit: 'main' }, { ...ok, commit: '--all' }, { ...ok, commit: 'a'.repeat(39) }, { ...ok, commit: 'A'.repeat(40) }, { ...ok, commit: `${'a'.repeat(40)}\n` },
      { ...ok, file: '' }, { ...ok, file: '/etc/passwd' }, { ...ok, file: '../secrets' }, { ...ok, file: 'a/./b' }, { ...ok, file: 'a//b' }, { ...ok, file: 'a\\b' }, { ...ok, file: 'a\nb' }, { ...ok, file: 'x'.repeat(1_025) },
      { ...ok, from: 0 }, { ...ok, from: undefined }, { ...ok, to: undefined }, { ...ok, from: 1.5 }, { ...ok, from: '3' }, { ...ok, to: 2 }, { ...ok, to: 3 + CODE_HISTORY_REQUEST_LIMITS.lines }, { ...ok, from: CODE_HISTORY_REQUEST_LIMITS.maxLine + 1, to: CODE_HISTORY_REQUEST_LIMITS.maxLine + 1 },
    ]
    for (const request of bad) expect(() => checkCodeHistoryRequest(request), JSON.stringify(request)).toThrow(CodeIndexRequestError)
  })
})
