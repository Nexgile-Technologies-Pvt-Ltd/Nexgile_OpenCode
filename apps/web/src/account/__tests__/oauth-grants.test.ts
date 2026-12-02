/**
 * HND-06 step 11: the pure parts of Connected apps (`/account/connected-apps`): the calls it makes, the message of
 * each refusal, the line under an app's name, and the names of the apps the limit signed out.
 */
import { describe, expect, test } from 'bun:test'
import type { OAuthGrantsList } from '@nexgile/platform-client'
import en from '../../../../../packages/shared/src/i18n/locales/en.json'
import { clientOriginKey, endedNames, grantsProblem, loadGrants, revokeGrant } from '../oauth-grants'

const refusal = (code: string, status: number, extra: Record<string, unknown> = {}) => Object.assign(new Error(code), { code, status, ...extra })
const app = (name: string, over: Partial<OAuthGrantsList['endedByLimit'][number]['client']> = {}) => ({ id: `ngc_${name}`, name, kind: 'registered' as const, host: null, verified: false, ...over })

describe('Connected apps', () => {
  test('loads with me.oauthGrants.list and revokes with me.oauthGrants.revoke', async () => {
    const calls: Array<[string, unknown]> = []
    const client = {
      call: async (id: string, input: unknown) => {
        calls.push([id, input])
        return id === 'me.oauthGrants.list' ? { grants: [], endedByLimit: [], limit: 50 } : undefined
      },
    }
    expect(await loadGrants(client as never)).toEqual({ grants: [], endedByLimit: [], limit: 50 })
    await revokeGrant(client as never, { id: '0193a5b0-0000-7000-8000-000000000a01' })
    expect(calls).toEqual([
      ['me.oauthGrants.list', {}],
      ['me.oauthGrants.revoke', { params: { grantId: '0193a5b0-0000-7000-8000-000000000a01' } }],
    ])
  })

  test('a grant revoked meanwhile leaves the list; other refusals are named, with the request id when there is one', () => {
    expect(grantsProblem(refusal('not_found', 404))).toEqual({ key: 'web.oauth.connectedApps.alreadyGone', gone: true })
    expect(grantsProblem(refusal('rate_limited', 429, { details: { retryAfterSeconds: 12 } }))).toMatchObject({ key: 'web.common.rateLimited' })
    expect(grantsProblem(refusal('network', 0))).toEqual({ key: 'cloud.common.offline' })
    expect(grantsProblem(refusal('internal', 500, { requestId: 'req-1' }))).toEqual({ key: 'web.common.unexpectedWithId', values: { requestId: 'req-1' } })
    expect(grantsProblem(new Error('boom'))).toEqual({ key: 'web.common.unexpected' })
  })

  test("the line under an app's name: Verified by Nexgile only for Nexgile's own app, otherwise that it registered itself", () => {
    expect(clientOriginKey(app('Nexgile Code desktop app', { kind: 'first_party', verified: true }))).toEqual({ key: 'web.oauth.consent.verified' })
    expect(clientOriginKey(app('Tool', { host: 'tools.example' }))).toEqual({ key: 'web.oauth.connectedApps.registeredFrom', values: { host: 'tools.example' } })
    expect(clientOriginKey(app('Tool'))).toEqual({ key: 'web.oauth.consent.unverified' })
  })

  test('the apps the limit signed out are named once each, joined for the language', () => {
    const ended = (names: string[]) => ({ endedByLimit: names.map((n, i) => ({ id: `0193a5b0-0000-7000-8000-00000000000${i}`, client: app(n), revokedAt: '2026-12-02T10:00:00.000Z' })) })
    expect(endedNames(ended(['Cursor']), 'en')).toBe('Cursor')
    expect(endedNames(ended(['Cursor', 'Codex CLI', 'Cursor', 'Inspector']), 'en')).toBe('Cursor, Codex CLI, and Inspector')
  })

  test('every key the tab uses is in en.json', () => {
    const keys = Object.keys(en)
    for (const k of ['heading', 'intro', 'empty', 'endedByLimit', 'registeredFrom', 'scopesLabel', 'dates', 'never', 'lastSeenAs', 'revoke', 'revokeOf', 'revokeTitle', 'revokeBody', 'revokeBusy', 'alreadyGone']) {
      expect(keys).toContain(`web.oauth.connectedApps.${k}`)
    }
    expect(keys).toContain('web.account.tabs.connectedApps')
  })
})
