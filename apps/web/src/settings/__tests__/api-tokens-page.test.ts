/**
 * WEB-18 step 5 (H4): the API tokens page's rules. The Role select offers nothing above the person's role (and never
 * Owner); a service token's refusals are worded (`role_above_creator` under Role, `name_taken` under Name, the
 * service-token limit as PLT-11's 402 or PLT-14's older 409, with a link to Usage for the 402) on the real platform
 * client, which sends no `Idempotency-Key` (the answer holds the secret) and keeps what was typed; the secret is in the
 * 201 answer only, never in a row the list keeps; the page is registered only with PLT-14's routes.
 */
import { describe, expect, test } from 'bun:test'
import { ApiToken, ORG_ROLES, ROUTES } from '@nexgile/platform-client'
import en from '@nexgile/shared/i18n/locales/en.json' with { type: 'json' }
import { createTokenBody, type TokenFormValues } from '../../account/tokens/token-form'
import { createWebPlatformClient } from '../../shell/platform'
import { errorAnswer, fakeFetch, IDS, type Answer } from '../../shell/__tests__/fake-fetch'
import { orgSettingsRegistry } from '../pages'
import { defaultTokenRole, listOrgTokens, namelessKey, revokeOrgToken, serviceTokenProblem, serviceTokensAvailable, SERVICE_TOKEN_ROUTES, TOKEN_ROLE_KEYS, tokenRolesFor } from '../pages/api-tokens-model'
import { pageAllowed } from '../registry'

const words = en as Record<string, string>
const NOW = new Date(2026, 11, 1, 12, 0)
const base = `/api/v1/orgs/${IDS.acme}`

function token(over: Record<string, unknown> = {}) {
  return {
    id: '00000000-0000-4000-8000-0000000007a1',
    orgId: IDS.acme,
    kind: 'service',
    name: 'CI',
    displayPrefix: 'ngs_AbCd',
    scopes: ['org:read'],
    role: 'editor',
    owner: null,
    createdBy: { userId: IDS.user, displayName: 'Owner' },
    creatorIsMember: true,
    createdAt: '2026-12-01T10:00:00.000Z',
    expiresAt: '2027-03-01T10:00:00.000Z',
    lastUsedAt: null,
    state: 'active',
    revokedAt: null,
    revokedReason: null,
    ...over,
  }
}

async function create(answer: Answer, role: 'admin' | 'editor' | 'viewer' = 'editor') {
  const { fetch, requests } = fakeFetch(() => answer)
  const c = createWebPlatformClient({ onUnauthorized: () => {}, fetch })
  c.setCsrfToken('csrf-token-1')
  const values: TokenFormValues = { name: 'CI', scopes: ['org:read', 'workspaces:read'], expiry: { kind: 'days', days: 30 } }
  const before = structuredClone(values)
  let result: unknown
  try {
    result = await c.call('orgs.apiTokens.create', { params: { orgId: IDS.acme }, body: { ...createTokenBody(values, role, NOW)!, role } })
  } catch (error) {
    result = serviceTokenProblem(error)
  }
  expect(values).toEqual(before)
  return { result, requests }
}

describe('the Role select', () => {
  test('nothing above the person\'s role, and never Owner', () => {
    expect(tokenRolesFor('owner')).toEqual(['admin', 'editor', 'viewer'])
    expect(tokenRolesFor('admin')).toEqual(['admin', 'editor', 'viewer'])
    expect(tokenRolesFor('editor')).toEqual(['editor', 'viewer'])
    expect(tokenRolesFor('viewer')).toEqual(['viewer'])
    for (const role of ORG_ROLES) expect(tokenRolesFor(role)).not.toContain('owner' as never)
    expect(defaultTokenRole('owner')).toBe('viewer')
    for (const key of Object.values(TOKEN_ROLE_KEYS)) expect(words[key], key).toBeString()
  })
})

describe('creating a service token', () => {
  test('what a scope says is true for it too: it has no owner, and the MCP endpoint takes personal tokens only', () => {
    const descriptions = Object.entries(en as Record<string, string>).filter(([key]) => key.startsWith('web.apiTokens.scopes.'))
    expect(descriptions.length).toBeGreaterThan(10)
    const wrong = descriptions.filter(([, text]) => /owner|MCP|install/i.test(text) && !/personal token/i.test(text))
    expect(wrong).toEqual([])
  })

  test('201: the body holds the role, no Idempotency-Key is sent, and only the answer holds the secret', async () => {
    const secret = `ngs_${'A'.repeat(49)}`
    const { result, requests } = await create({ status: 201, body: { token: secret, apiToken: token() } })
    expect(requests).toHaveLength(1)
    expect(requests[0]).toMatchObject({ method: 'POST', path: `${base}/api-tokens`, body: { name: 'CI', scopes: ['org:read', 'workspaces:read'], expiresInDays: 30, role: 'editor' } })
    expect(requests[0]!.headers['idempotency-key']).toBeUndefined()
    expect(requests[0]!.headers['x-csrf-token']).toBe('csrf-token-1')
    expect((result as { token: string }).token).toBe(secret)
    // A list row is an ApiToken: its schema has no place for the secret
    expect(ApiToken.safeParse({ ...(result as { apiToken: object }).apiToken, token: secret }).success).toBe(false)
  })

  test('403 role_above_creator: under the Role select', async () => {
    const { result } = await create(errorAnswer(403, 'forbidden', { reason: 'role_above_creator' }), 'admin')
    expect(result).toEqual({ key: 'web.settings.apiTokens.error.roleAboveCreator', field: 'role' })
    expect(words['web.settings.apiTokens.error.roleAboveCreator']).toBe('You cannot give a token a role above your own.')
  })

  test('409 name_taken: under Name, WEB-15\'s words', async () => {
    const { result } = await create(errorAnswer(409, 'conflict', { reason: 'name_taken' }))
    expect(result).toEqual({ key: 'web.apiTokens.error.nameTaken', field: 'name' })
  })

  test('the limit: 402 quota_exceeded for api_tokens.service.max (with Usage), or the older 409 token_limit', async () => {
    const quota = await create(errorAnswer(402, 'quota_exceeded', { limitKey: 'api_tokens.service.max', limit: 50, used: 50, resetsAt: null }))
    expect(quota.result).toEqual({ key: 'web.settings.apiTokens.error.serviceLimit', values: { max: 50 }, usageLink: true })
    // A plan without service tokens: there is none to revoke
    const none = await create(errorAnswer(402, 'quota_exceeded', { limitKey: 'api_tokens.service.max', limit: 0, used: 0, resetsAt: null }))
    expect(none.result).toEqual({ key: 'web.settings.apiTokens.error.serviceLimitNone', usageLink: true })
    const conflict = await create(errorAnswer(409, 'conflict', { reason: 'token_limit' }))
    expect(conflict.result).toEqual({ key: 'web.settings.apiTokens.error.serviceLimit', values: { max: 50 } })
    const other = await create(errorAnswer(402, 'quota_exceeded', { limitKey: 'members.max', limit: 5 }))
    expect(other.result).toEqual({ key: 'web.settings.quotaReached', usageLink: true })
    expect(words['web.settings.apiTokens.error.serviceLimit']).toBe('This organisation has {{max}} active service tokens. Revoke one to create a new one.')
  })

  test('reauth_required and another 403 keep WEB-15\'s words', async () => {
    expect((await create(errorAnswer(401, 'reauth_required', { signInUrl: '/api/v1/auth/sign-in?prompt=login&returnTo=%2F' }))).result).toEqual({ key: 'web.apiTokens.error.reauth', reauth: true })
    expect((await create(errorAnswer(403, 'forbidden'))).result).toEqual({ key: 'web.apiTokens.error.notAllowed' })
  })
})

describe('the lists and Revoke', () => {
  test('one kind a page, 50 at a time, revoked tokens left out; Revoke is DELETE …/api-tokens/:id', async () => {
    const { fetch, requests } = fakeFetch(r => (r.method === 'GET' ? { status: 200, body: { items: [token(), token({ id: '00000000-0000-4000-8000-0000000007a2', state: 'revoked', revokedAt: '2026-12-01T11:00:00.000Z', revokedReason: 'revoked' })], nextCursor: 'next-1' } } : { status: 204 }))
    const c = createWebPlatformClient({ onUnauthorized: () => {}, fetch })
    c.setCsrfToken('csrf-token-1')
    const page = await listOrgTokens(c, IDS.acme, 'personal', 'cursor-0')
    await revokeOrgToken(c, IDS.acme, '00000000-0000-4000-8000-0000000007a1')
    expect(page.items.map(t => t.id)).toEqual(['00000000-0000-4000-8000-0000000007a1'])
    expect(page.nextCursor).toBe('next-1')
    const listed = new URL(requests[0]!.path, 'http://localhost')
    expect([listed.pathname, listed.searchParams.get('kind'), listed.searchParams.get('limit'), listed.searchParams.get('cursor')]).toEqual([`${base}/api-tokens`, 'personal', '50', 'cursor-0'])
    expect(requests[1]).toMatchObject({ method: 'DELETE', path: `${base}/api-tokens/00000000-0000-4000-8000-0000000007a1` })
    expect(requests[1]!.headers['x-csrf-token']).toBe('csrf-token-1')
  })
})

describe('registration', () => {
  test('only with PLT-14\'s three routes in ROUTES', () => {
    expect(serviceTokensAvailable(ROUTES)).toBe(true)
    expect(serviceTokensAvailable({})).toBe(false)
    expect(serviceTokensAvailable({ 'orgs.apiTokens.list': {}, 'orgs.apiTokens.create': {} })).toBe(false)
    expect(serviceTokensAvailable(Object.fromEntries(SERVICE_TOKEN_ROUTES.map(id => [id, {}])))).toBe(true)
  })

  test('registered as api-tokens, order 70, for owners and admins (api_token.service.manage)', () => {
    const def = orgSettingsRegistry.page('api-tokens')!
    expect([def.titleKey, def.order, def.action]).toEqual(['web.settings.apiTokens.title', 70, 'api_token.service.manage'])
    expect(ORG_ROLES.filter(role => pageAllowed(def, role))).toEqual(['owner', 'admin'])
  })
})

test('a token of a member without a name is not a former member\'s', () => {
  expect(words[namelessKey({ creatorIsMember: true })]).toBe('Unnamed member')
  expect(words[namelessKey({ creatorIsMember: false })]).toBe('A former member')
})
