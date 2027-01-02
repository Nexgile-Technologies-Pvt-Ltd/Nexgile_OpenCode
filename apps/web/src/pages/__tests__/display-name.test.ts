/**
 * A person's own name (ADR 0013) on the real client with a mocked `fetch`: what the form refuses before any request,
 * what it sends, and what each answer means.
 */
import { describe, expect, test } from 'bun:test'
import { DISPLAY_NAME_MAX_LENGTH } from '@nexgile/platform-client'
import en from '../../../../../packages/shared/src/i18n/locales/en.json'
import { createWebPlatformClient } from '../../shell/platform'
import { errorAnswer, fakeFetch, meBody, type Answer } from '../../shell/__tests__/fake-fetch'
import { NAME_PROBLEM_KEYS, nameProblem, saveDisplayName } from '../display-name'

/** `me.get` gives the CSRF token the client sends with the PATCH. */
function client(answer: Answer) {
  const { fetch, requests } = fakeFetch(r => (r.method === 'GET' ? { status: 200, body: meBody() } : answer))
  return { c: createWebPlatformClient({ onUnauthorized: () => {}, fetch }), requests }
}

describe('nameProblem', () => {
  test('a name is 1 to 80 characters after trimming, without control characters', () => {
    expect(DISPLAY_NAME_MAX_LENGTH).toBe(80)
    expect([nameProblem('Ada Lovelace'), nameProblem('  Ada  '), nameProblem('x'.repeat(80)), nameProblem(`  ${'x'.repeat(80)}  `), nameProblem('Ада Лавлейс'), nameProblem("O'Neil-Smith, Jr.")]).toEqual([null, null, null, null, null, null])
    expect([nameProblem(''), nameProblem('   ')]).toEqual(['empty', 'empty'])
    expect(nameProblem('x'.repeat(81))).toBe('tooLong')
    expect([nameProblem('Ada\nLovelace'), nameProblem('Ada\u0000'), nameProblem('Ada\tLovelace')]).toEqual(['characters', 'characters', 'characters'])
  })

  test('every problem has its message', () => {
    const strings = en as Record<string, string>
    for (const key of Object.values(NAME_PROBLEM_KEYS)) expect([key, typeof strings[key]]).toEqual([key, 'string'])
    expect(strings[NAME_PROBLEM_KEYS.tooLong]).toContain('{{max}}')
    for (const key of ['web.account.name.error.rateLimited_one', 'web.account.name.error.rateLimited_other', 'web.account.name.label', 'web.account.name.save', 'web.welcome.name.label']) expect([key, typeof strings[key]]).toEqual([key, 'string'])
  })
})

describe('saveDisplayName', () => {
  test('one PATCH /api/v1/me with the trimmed name, and the name the server kept', async () => {
    const { c, requests } = client({ status: 200, body: { displayName: 'Ada Lovelace' } })
    expect(await saveDisplayName(c, '  Ada Lovelace ')).toEqual({ kind: 'saved', displayName: 'Ada Lovelace' })
    const patches = requests.filter(r => r.method === 'PATCH')
    expect(patches.map(r => [r.path, r.body])).toEqual([['/api/v1/me', { displayName: 'Ada Lovelace' }]])
  })

  test('a name the form refuses is not sent', async () => {
    for (const [value, problem] of [['', 'empty'], ['x'.repeat(81), 'tooLong'], ['a\nb', 'characters']] as const) {
      const { c, requests } = client({ status: 200, body: { displayName: 'x' } })
      expect(await saveDisplayName(c, value)).toEqual({ kind: 'invalid', problem })
      expect(requests).toEqual([])
    }
  })

  test('what each refusal means for the form', async () => {
    const out = async (answer: Answer) => saveDisplayName(client(answer).c, 'Ada')
    expect(await out(errorAnswer(400, 'validation_failed', [{ path: 'body.displayName', message: 'must not contain control characters' }]))).toEqual({ kind: 'invalid', problem: 'characters' })
    expect(await out(errorAnswer(429, 'rate_limited', { retryAfterSeconds: 45 }, { 'retry-after': '45' }))).toEqual({ kind: 'rateLimited', seconds: 45 })
    expect(await out(errorAnswer(401, 'unauthenticated'))).toEqual({ kind: 'session' })
    expect(await out(errorAnswer(403, 'legal_not_accepted'))).toEqual({ kind: 'session' })
    expect(await out(errorAnswer(500, 'internal'))).toEqual({ kind: 'unexpected', words: { key: 'web.common.unexpectedWithId', values: { requestId: 'req_test_1' } } })
  })
})
