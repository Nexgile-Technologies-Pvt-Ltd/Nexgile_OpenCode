/** HND-06 step 7: what the consent and error pages read from their address, Allow read only, and each refusal's message. */
import { describe, expect, test } from 'bun:test'
import { OAUTH_ERROR_PAGE_CODES, OAUTH_SCOPES, type OAuthScope } from '@nexgile/platform-client'
import en from '../../../../../packages/shared/src/i18n/locales/en.json'
import { chosenWithout, CONSENT_PROBLEM_KEYS, consentProblem, consentRequestId, errorPageCode, isOverWith, OAUTH_ERROR_PAGE_KEYS, OAUTH_SCOPE_KEYS, orderedScopes, readOnlyScopes, scopeGroups } from '../consent'

const ID = '0193a0a0-0000-7000-8000-000000000001'
const strings = en as Record<string, string>

describe('the address', () => {
  test('the consent page takes a request id that is a UUID, in lower case; anything else is no request', () => {
    expect(consentRequestId(`?request=${ID}`)).toBe(ID)
    expect(consentRequestId(`?request=${ID.toUpperCase()}&x=1`)).toBe(ID)
    for (const search of ['', '?request=', '?request=abc', `?request=${ID}x`, `?other=${ID}`]) expect([search, consentRequestId(search)]).toEqual([search, null])
  })

  test('the error page shows a known code and invalid_request for anything else', () => {
    for (const code of OAUTH_ERROR_PAGE_CODES) expect(errorPageCode(`?code=${code}`)).toBe(code)
    expect(errorPageCode('?code=<script>')).toBe('invalid_request')
    expect(errorPageCode('')).toBe('invalid_request')
  })
})

describe('scopes', () => {
  test('Allow read only is offered only when the app asks to read and to change', () => {
    expect(readOnlyScopes(['specs:read', 'specs:write'])).toEqual(['specs:read'])
    expect(readOnlyScopes(['specs:read'])).toBeNull()
    expect(readOnlyScopes(['specs:write'])).toBeNull()
    expect(readOnlyScopes(['specs:read', 'workspaces:connect', 'skills:write'])).toBeNull()
    expect(readOnlyScopes(['specs:read', 'specs:write', 'workspaces:connect', 'skills:read', 'skills:write'])).toEqual(['specs:read'])
    // DOR-3: threads of Cowork
    expect(readOnlyScopes(['cowork:read', 'cowork:write'])).toEqual(['cowork:read'])
    expect(readOnlyScopes(['specs:read', 'specs:write', 'cowork:read', 'cowork:write'])).toEqual(['specs:read', 'cowork:read'])
    expect(readOnlyScopes(['specs:read', 'cowork:read'])).toBeNull()
    expect(readOnlyScopes(['cowork:write'])).toBeNull()
    // USE-8: the company map. Asking its sources changes nothing
    expect(readOnlyScopes(['company_map:read', 'company_map:write', 'data:read'])).toEqual(['company_map:read', 'data:read'])
    expect(readOnlyScopes(['company_map:read', 'data:read'])).toBeNull()
    expect(readOnlyScopes(['company_map:write'])).toBeNull()
  })

  test('each right in the company map can be left out; without the map the other two go too, and nothing else does', () => {
    const all: OAuthScope[] = ['specs:read', 'specs:write', 'cowork:read', 'company_map:read', 'company_map:write', 'data:read']
    const without = (...left: OAuthScope[]) => chosenWithout(new Set(left), all)
    expect(without()).toEqual(all)
    expect(without('data:read')).toEqual(['specs:read', 'specs:write', 'cowork:read', 'company_map:read', 'company_map:write'])
    expect(without('company_map:write', 'data:read')).toEqual(['specs:read', 'specs:write', 'cowork:read', 'company_map:read'])
    expect(without('company_map:read')).toEqual(['specs:read', 'specs:write', 'cowork:read'])
    // a tool that asks for the sources alone: the map was never asked, so it was not left out
    expect(chosenWithout(new Set(), ['data:read'])).toEqual(['data:read'])
  })

  test('the list follows the registry order, whatever order the request gave', () => {
    expect(orderedScopes([{ scope: 'specs:write', granted: false }, { scope: 'specs:read', granted: true }])).toEqual([
      { scope: 'specs:read', granted: true },
      { scope: 'specs:write', granted: false },
    ])
  })
})

test('what a tool asks for in the company map and in Cowork stands first, apart from what it asks for in Specs', () => {
  const ask = (...scopes: OAuthScope[]) => scopeGroups(scopes.map((scope) => ({ scope }))).map(({ area, scopes: s }) => [area, ...s.map((x) => x.scope)])
  expect(ask('specs:read', 'specs:write', 'cowork:read', 'cowork:write')).toEqual([['cowork', 'cowork:read', 'cowork:write'], ['specs', 'specs:read', 'specs:write']])
  expect(ask('cowork:read')).toEqual([['cowork', 'cowork:read']])
  expect(ask('specs:read', 'cowork:read', 'cowork:approve')).toEqual([['cowork', 'cowork:read', 'cowork:approve'], ['specs', 'specs:read']])
  expect(ask('specs:read')).toEqual([['specs', 'specs:read']])
  expect(ask('specs:read', 'cowork:read', 'company_map:read', 'data:read')).toEqual([['map', 'company_map:read', 'data:read'], ['cowork', 'cowork:read'], ['specs', 'specs:read']])
})

describe('messages', () => {
  test('a refusal of the consent calls: gone, not requested, rate limited with its seconds, or unexpected with the request id', () => {
    expect(consentProblem({ code: 'not_found', status: 404 })).toEqual({ kind: 'gone' })
    expect(consentProblem({ code: 'validation_failed', status: 400 })).toEqual({ kind: 'gone' })
    expect(consentProblem({ code: 'scope_not_requested', status: 422 })).toEqual({ kind: 'notRequested' })
    expect(consentProblem({ code: 'rate_limited', status: 429, retryAfterSeconds: 12.2 })).toEqual({ kind: 'rateLimited', seconds: 13 })
    expect(consentProblem({ code: 'internal', status: 500, requestId: 'r-1' })).toEqual({ kind: 'unexpected', words: { key: 'web.common.unexpectedWithId', values: { requestId: 'r-1' } } })
    expect(consentProblem(new Error('offline'))).toEqual({ kind: 'unexpected', words: { key: 'web.common.unexpected' } })
  })

  test('only a request that is gone is over: after every other problem the page can be tried again', () => {
    expect((['gone', 'notRequested'] as const).every((kind) => isOverWith({ kind }))).toBe(true)
    expect(isOverWith({ kind: 'rateLimited', seconds: 3 })).toBe(false)
    expect(isOverWith(consentProblem(new TypeError('Failed to fetch')))).toBe(false)
  })

  test('every scope, error page code and problem has its English string', () => {
    const keys = [...OAUTH_SCOPES.map((s) => OAUTH_SCOPE_KEYS[s]), ...OAUTH_ERROR_PAGE_CODES.map((c) => OAUTH_ERROR_PAGE_KEYS[c]), ...Object.values(CONSENT_PROBLEM_KEYS)]
    expect(keys.filter((k) => !strings[k])).toEqual([])
  })
})
