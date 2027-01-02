/**
 * WEB-15 step 9: each refusal of "Create token" has its words (`tokenProblem`), on the real platform client against
 * PLT-14's answers: 409 `token_limit` and `name_taken` (under Name), 400 `validation_failed` on `scopes`, any other
 * 403, `reauth_required`, 429 and an unexpected failure with its request id. The dialog keeps what was typed: the
 * form's values are the dialog's own state and a refusal changes none of them.
 */
import { describe, expect, test } from 'bun:test'
import { wasMaybeDone } from '../../shell/errors'
import { createWebPlatformClient } from '../../shell/platform'
import { errorAnswer, fakeFetch, IDS, type Answer } from '../../shell/__tests__/fake-fetch'
import { createTokenBody, tokenProblem, unseenToken, type TokenFormValues } from '../tokens/token-form'

const NOW = new Date(2026, 11, 1, 12, 0)

async function refusal(answer: Answer) {
  const reauths: Array<string | null> = []
  const { fetch, requests } = fakeFetch(() => answer)
  const c = createWebPlatformClient({ onUnauthorized: url => reauths.push(url), fetch })
  c.setCsrfToken('csrf-token-1')
  const values: TokenFormValues = { name: 'CI', scopes: ['org:read'], expiry: { kind: 'days', days: 30 } }
  const before = structuredClone(values)
  let problem
  try {
    await c.call('me.apiTokens.create', { params: { orgId: IDS.acme }, body: createTokenBody(values, { role: 'owner' }, NOW)! })
  } catch (error) {
    problem = tokenProblem(error)
  }
  expect(values).toEqual(before)
  expect(requests).toHaveLength(1)
  return { problem, reauths }
}

describe('tokenProblem', () => {
  test('409 token_limit: "You have 20 active tokens in this organisation"', async () => {
    const { problem } = await refusal(errorAnswer(409, 'conflict', { reason: 'token_limit' }))
    expect(problem).toEqual({ key: 'web.apiTokens.error.tokenLimit', values: { max: 20 } })
  })

  test('409 name_taken: under the Name field', async () => {
    const { problem } = await refusal(errorAnswer(409, 'conflict', { reason: 'name_taken' }))
    expect(problem).toEqual({ key: 'web.apiTokens.error.nameTaken', field: 'name' })
  })

  test('409 sso_enforced: the company asks for its own sign-in, so the token would open nothing', async () => {
    const { problem } = await refusal(errorAnswer(409, 'conflict', { reason: 'sso_enforced' }))
    expect(problem).toEqual({ key: 'web.apiTokens.error.ssoEnforced' })
  })

  test('400 validation_failed on scopes: under the scopes', async () => {
    const { problem } = await refusal(errorAnswer(400, 'validation_failed', [{ path: 'body.scopes.0', message: 'Unknown scope.' }]))
    expect(problem).toEqual({ key: 'web.apiTokens.error.scopeUnknown', field: 'scopes' })
  })

  test('another 403: not allowed', async () => {
    const { problem } = await refusal(errorAnswer(403, 'forbidden'))
    expect(problem).toEqual({ key: 'web.apiTokens.error.notAllowed' })
  })

  test('reauth_required: explained, and the session is given the sign-in address', async () => {
    const { problem, reauths } = await refusal(errorAnswer(401, 'reauth_required', { signInUrl: '/api/v1/auth/sign-in?prompt=login&returnTo=%2F' }))
    expect(problem).toEqual({ key: 'web.apiTokens.error.reauth', reauth: true })
    expect(reauths).toEqual(['/api/v1/auth/sign-in?prompt=login&returnTo=%2F'])
  })

  test('429 says how long; anything else names the request id', async () => {
    expect((await refusal(errorAnswer(429, 'rate_limited', undefined, { 'retry-after': '120' }))).problem).toEqual({ key: 'web.common.rateLimited', values: { seconds: 120 } })
    expect((await refusal(errorAnswer(500, 'internal'))).problem).toEqual({ key: 'web.common.unexpectedWithId', values: { requestId: 'req_test_1' } })
  })
})

describe('a token that may have been made although nobody answered', () => {
  const taken = { key: 'web.apiTokens.error.nameTaken', field: 'name' } as const

  test('its name is not said to be that of another token; another name, and any other refusal, keep their words', () => {
    expect(unseenToken(taken, 'CI', 'CI')).toEqual({ key: 'web.apiTokens.error.nameUnseen', field: 'name' })
    expect(unseenToken(taken, 'CI', 'Nightly build')).toEqual(taken)
    expect(unseenToken(taken, 'CI', null)).toEqual(taken)
    expect(unseenToken({ key: 'web.apiTokens.error.notAllowed' }, 'CI', 'CI')).toEqual({ key: 'web.apiTokens.error.notAllowed' })
  })

  test.each([
    ['the line broke', { status: 0, code: 'network' }, true],
    ['nobody answered in time', { status: 0, code: 'timeout' }, true],
    ['an answer that this page cannot read', { status: 201, code: 'invalid_response' }, true],
    ['the platform restarts', { status: 502, code: 'unavailable' }, true],
    ['the platform itself refused', { status: 503, code: 'unavailable', requestId: 'req-1' }, false],
    ['a fault of the platform', { status: 500, code: 'internal', requestId: 'req-1' }, false],
    ['a name that is taken', { status: 409, code: 'conflict', requestId: 'req-1' }, false],
    ['a mistake of the page', new Error('x'), false],
  ])('%s', (_what, error, isMaybe) => {
    expect(wasMaybeDone(error)).toBe(isMaybe)
  })
})
