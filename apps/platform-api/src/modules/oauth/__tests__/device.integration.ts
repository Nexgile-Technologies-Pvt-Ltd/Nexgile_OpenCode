/**
 * Sign in with a code (CLI-1, RFC 8628, docs/cloud/oauth.md) against PostgreSQL: the program asks for its codes, a person types the letters, reads
 * who asks, and allows or refuses, and the program hears it. Every refusal of the way, the switch, and what nobody may do with a code of somebody else.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { DEVICE_GRANT_TYPE, FIRST_PARTY_CLIENT_ID, OAuthDeviceAuthorization, OAuthTokenResponse } from '@nexgile/platform-client'
import { BASE, createOrg, orgsWorld, uniqueEmail, type OrgsWorld, type Person } from '../../../../test/helpers/two-orgs.ts'
import { cleanupOAuth } from '../clients.ts'
import { DEVICE_CODES_PER_IP, DEVICE_CODES_TYPED, DEVICE_INTERVAL_SECONDS, programOf } from '../device.ts'
import { REQUEST_TTL_SECONDS } from '../tokens.ts'

setDefaultTimeout(60_000)

let w: OrgsWorld
let olivia: Person
let grace: Person
let acme: { id: string }
let globex: { id: string }

const FLAG = 'cloud.terminal_program'
const setSwitch = async (orgs: string[]) => {
  const rules = orgs.length ? { enabled: true, allowOrgs: orgs } : { enabled: false }
  await w.t.admin`insert into feature_flags (key, rules, updated_at, updated_by) values (${FLAG}, ${rules}::jsonb, now(), 'test') on conflict (key) do update set rules = excluded.rules`
  await w.deps.flags.refresh()
}

beforeAll(async () => {
  w = await orgsWorld()
  olivia = await w.signIn(uniqueEmail('device-olivia'))
  grace = await w.signIn(uniqueEmail('device-grace', 'globex.test'))
  acme = await createOrg(w, olivia, 'Device Acme', `device-acme-${Date.now().toString(36)}`)
  globex = await createOrg(w, grace, 'Device Globex', `device-globex-${Date.now().toString(36)}`)
  await setSwitch([acme.id])
})
afterAll(async () => { await w?.close() })

const SCOPE = 'specs:read specs:write workspaces:connect skills:read skills:write'
const RESOURCES = ['/api', '/mcp', '/gateway'].map((path) => `${BASE}${path}`)
const form = (values: Record<string, string | string[]>) => {
  const body = new URLSearchParams()
  for (const [name, value] of Object.entries(values)) for (const one of [value].flat()) body.append(name, one)
  return body.toString()
}
const post = async (path: string, values: Record<string, string | string[]>, headers: Record<string, string> = {}) => {
  const res = await w.fetch(`${BASE}${path}`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', ...headers }, body: form(values) })
  return { status: res.status, body: (await res.json()) as any, headers: res.headers }
}
const begin = (values: Record<string, string | string[]> = {}, headers?: Record<string, string>) =>
  post('/api/v1/oauth/device_authorization', { client_id: FIRST_PARTY_CLIENT_ID, scope: SCOPE, resource: RESOURCES, ...values }, headers)
const begun = async (headers?: Record<string, string>) => {
  const answer = await begin({}, headers)
  expect(answer.status).toBe(200)
  return OAuthDeviceAuthorization.parse(answer.body)
}
const ask = (deviceCode: string, values: Record<string, string> = {}) => post('/api/v1/oauth/token', { grant_type: DEVICE_GRANT_TYPE, device_code: deviceCode, client_id: FIRST_PARTY_CLIENT_ID, ...values })
const hears = async (deviceCode: string) => { const { status, body } = await ask(deviceCode); return status === 200 ? 'tokens' : body.error }
const type = (who: Person, userCode: string, headers?: Record<string, string>) => w.call(who, 'POST', '/api/v1/oauth/device', { userCode }, headers)
const look = (who: Person, id: string, headers?: Record<string, string>) => w.call(who, 'GET', `/api/v1/oauth/requests/${id}`, undefined, headers)
const decide = (who: Person, id: string, body: object) => w.call(who, 'POST', `/api/v1/oauth/requests/${id}/decision`, body)
const opened = async (who: Person, userCode: string): Promise<string> => {
  const answer = await type(who, userCode)
  expect(answer.status).toBe(200)
  return answer.body.requestId
}
const later = (seconds: number) => { w.clock.now += seconds * 1000 }
const bearer = (token: string) => w.call(null, 'GET', `/api/v1/orgs/${acme.id}/workspaces`, undefined, { authorization: `Bearer ${token}` })

describe('the whole way', () => {
  test('the program waits, the person types its code and allows it, and the program is signed in as them', async () => {
    const codes = await begun({ 'user-agent': 'nexgile/1.2.3 (linux)' })
    expect(codes).toMatchObject({ verification_uri: `${BASE}/oauth/device`, verification_uri_complete: `${BASE}/oauth/device?code=${codes.user_code}`, expires_in: 600, interval: 5 })
    expect(codes.user_code).toMatch(/^[BCDFGHJKLMNPQRSTVWXZ]{4}-[BCDFGHJKLMNPQRSTVWXZ]{4}$/)
    expect(codes.device_code).toMatch(/^ngdc_[A-Za-z0-9_-]{43}$/)
    expect(await hears(codes.device_code)).toBe('authorization_pending')

    // as people type: small letters, a space instead of the dash
    const id = await opened(olivia, ` ${codes.user_code.toLowerCase().replace('-', ' ')} `)
    const asked = (await look(olivia, id)).body
    expect(asked).toMatchObject({ client: { id: FIRST_PARTY_CLIENT_ID, verified: true }, redirectHost: '', loopbackOnly: false, device: { userCode: codes.user_code, program: 'nexgile/1.2.3 (linux)' } })
    expect(asked.scopes.map((one: { scope: string }) => one.scope)).toEqual(SCOPE.split(' '))
    later(DEVICE_INTERVAL_SECONDS)
    expect(await hears(codes.device_code)).toBe('authorization_pending')

    const decided = await decide(olivia, id, { allow: true })
    expect(decided.body).toEqual({ redirectTo: '/oauth/device?done=allowed' })
    const answer = await ask(codes.device_code, { resource: `${BASE}/api` })
    expect(answer.headers.get('cache-control')).toBe('no-store')
    const tokens = OAuthTokenResponse.parse(answer.body)
    expect(tokens.scope).toBe(SCOPE)
    expect((await bearer(tokens.access_token)).status).toBe(200)

    // the grant is one like any other: on Connected apps, in the audit log, and its refresh token moves to the other resources
    const grants = (await w.call(olivia, 'GET', '/api/v1/me/oauth-grants')).body.grants
    expect(grants).toHaveLength(1)
    const [audited] = (await w.t.admin`select action, actor_id from audit_events where target_type = 'oauth_grant' and target_id = ${grants[0].id}`) as Array<{ action: string; actor_id: string }>
    expect(audited).toEqual({ action: 'oauth.grant_created', actor_id: olivia.userId })
    const moved = await post('/api/v1/oauth/token', { grant_type: 'refresh_token', refresh_token: tokens.refresh_token, client_id: FIRST_PARTY_CLIENT_ID, resource: `${BASE}/gateway` })
    expect(moved.status).toBe(200)
  })

  test('it is asked again although the grant covers it: whoever began is not in this browser', async () => {
    const codes = await begun()
    const id = await opened(olivia, codes.user_code)
    const asked = (await look(olivia, id)).body
    expect(asked.scopes.every((one: { granted: boolean }) => one.granted)).toBe(true)
    expect(await hears(codes.device_code)).toBe('authorization_pending')
  })

  test('refused: the program hears it, and the refusal is in the audit log', async () => {
    const codes = await begun()
    const id = await opened(olivia, codes.user_code)
    expect((await decide(olivia, id, { allow: false })).body).toEqual({ redirectTo: '/oauth/device?done=refused' })
    expect(await hears(codes.device_code)).toBe('access_denied')
    expect((await decide(olivia, id, { allow: true })).status).toBe(404)
    expect(await hears(codes.device_code)).toBe('access_denied')
    const denied = await w.t.admin`select 1 from audit_events where action = 'oauth.consent_denied' and actor_id = ${olivia.userId}`
    expect(denied).toHaveLength(1)
  })

  test('the answer to a press got lost: the same press again hears how it ended, and only the same one, of the same person, for ten minutes', async () => {
    const codes = await begun()
    const id = await opened(olivia, codes.user_code)
    const allowed = { redirectTo: '/oauth/device?done=allowed' }
    // a grant of before has everything already, and then allowing it once more is no entry in the audit log
    for (const { id: old } of (await w.call(olivia, 'GET', '/api/v1/me/oauth-grants')).body.grants) await w.call(olivia, 'DELETE', `/api/v1/me/oauth-grants/${old}`)
    const granted = async () => (await w.t.admin`select 1 from audit_events where action in ('oauth.grant_created', 'oauth.grant_extended') and actor_id = ${olivia.userId}`).length
    const before = await granted()
    expect((await decide(olivia, id, { allow: true })).body).toEqual(allowed)
    expect(await decide(olivia, id, { allow: true })).toMatchObject({ status: 200, body: allowed })
    expect((await decide(olivia, id, { allow: false })).status).toBe(404)
    expect((await decide(grace, id, { allow: true })).status).toBe(404)
    expect((await look(olivia, id)).status).toBe(404)
    expect(await hears(codes.device_code)).toBe('tokens')
    expect((await decide(olivia, id, { allow: true })).body).toEqual(allowed)
    // nothing was done twice
    expect(await granted()).toBe(before + 1)
    later(601)
    expect((await decide(olivia, id, { allow: true })).status).toBe(404)

    const other = await opened(olivia, (await begun()).user_code)
    const refused = { redirectTo: '/oauth/device?done=refused' }
    expect((await decide(olivia, other, { allow: false })).body).toEqual(refused)
    expect((await decide(olivia, other, { allow: false })).body).toEqual(refused)
  })

  test('only to read: the tokens have no more than was allowed', async () => {
    const codes = await begun()
    await decide(olivia, await opened(olivia, codes.user_code), { allow: true, scopes: ['specs:read'] })
    expect((await ask(codes.device_code)).body.scope).toBe('specs:read')
  })
})

describe('threads in the cloud (CLI-2)', () => {
  const THREADS = 'cowork:read cowork:write cowork:approve'
  const startOutside = async (orgs: string[]) => {
    const rules = orgs.length ? { enabled: true, allowOrgs: orgs } : { enabled: false }
    await w.t.admin`insert into feature_flags (key, rules, updated_at, updated_by) values ('cloud.start_outside', ${rules}::jsonb, now(), 'test') on conflict (key) do update set rules = excluded.rules`
    await w.deps.flags.refresh()
  }
  const named = async () => (await w.call(null, 'GET', '/.well-known/oauth-protected-resource/api')).body.scopes_supported as string[]

  test('a computer asks for them where the server names them, its person sees each one, and the sign-in then reaches the threads', async () => {
    expect(await named()).toEqual(['specs:read', 'specs:write'])
    await startOutside([acme.id])
    try {
      expect(await named()).toEqual(['specs:read', 'specs:write', ...THREADS.split(' ')])
      const signIn = async (who: Person, answer: object) => {
        const codes = OAuthDeviceAuthorization.parse((await begin({ scope: `${SCOPE} ${THREADS}` })).body)
        const id = await opened(who, codes.user_code)
        const asked = (await look(who, id)).body
        await decide(who, id, answer)
        return { asked, tokens: (await ask(codes.device_code, { resource: `${BASE}/api` })).body }
      }
      const places = async (token: string) => {
        const { status, body } = await w.call(null, 'GET', '/api/v1/threads/places', undefined, { authorization: `Bearer ${token}` })
        return status === 200 ? body.items.map((p: { organisation: { id: string }; refused: string | null }) => [p.organisation.id, p.refused]) : status
      }
      const { asked, tokens } = await signIn(olivia, { allow: true })
      expect(asked.scopes.map((one: { scope: string }) => one.scope)).toEqual(`${SCOPE} ${THREADS}`.split(' '))
      expect(asked).not.toHaveProperty('coworkIn')
      expect(tokens.scope).toBe(`${SCOPE} ${THREADS}`)
      expect(await places(tokens.access_token)).toEqual([[acme.id, null]])
      // the older sign-in of a computer, and one that is only to read
      expect(await places((await signIn(olivia, { allow: true, scopes: ['specs:read'] })).tokens.access_token)).toBe(403)
      // switched off there again: the sign-in stays, and says what it cannot
      await setSwitch([])
      expect(await places(tokens.access_token)).toEqual([[acme.id, 'off']])
      expect((await bearer(tokens.access_token)).status).toBe(200)
    } finally {
      await Promise.all([setSwitch([acme.id]), startOutside([])])
    }
    expect(await named()).toEqual(['specs:read', 'specs:write'])
  })
})

describe('questions to the company map (USE-2)', () => {
  const ASKS = 'data:read'
  const turn = async (orgs: string[], keys = ['cloud.company_map', 'cloud.data_agent']) => {
    const rules = orgs.length ? { enabled: true, allowOrgs: orgs } : { enabled: false }
    for (const key of keys) await w.t.admin`insert into feature_flags (key, rules, updated_at, updated_by) values (${key}, ${rules}::jsonb, now(), 'test') on conflict (key) do update set rules = excluded.rules`
    await w.deps.flags.refresh()
  }
  const named = async () => (await w.call(null, 'GET', '/.well-known/oauth-protected-resource/api')).body.scopes_supported as string[]
  const signIn = async (who: Person, scope: string) => {
    const codes = OAuthDeviceAuthorization.parse((await begin({ scope })).body)
    const id = await opened(who, codes.user_code)
    const asked = (await look(who, id)).body.scopes.map((one: { scope: string }) => one.scope) as string[]
    await decide(who, id, { allow: true })
    return { asked, tokens: (await ask(codes.device_code, { resource: `${BASE}/api` })).body }
  }
  const places = async (token: string) => {
    const { status, body } = await w.call(null, 'GET', '/api/v1/company-map/places', undefined, { authorization: `Bearer ${token}` })
    return status === 200 ? body.items.map((p: { organisation: { id: string }; refused: string | null }) => [p.organisation.id, p.refused]) : status
  }

  test('a computer asks for them where the server names them, and gets them where its person has the map; reading it and writing into it are for none of our programs', async () => {
    // on for nobody: whoever asks for it signs in without it
    expect(await named()).not.toContain(ASKS)
    expect((await signIn(olivia, `${SCOPE} ${ASKS}`)).tokens.scope).toBe(SCOPE)
    await turn([acme.id])
    try {
      expect(await named()).toContain(ASKS)
      const { asked, tokens } = await signIn(olivia, `${SCOPE} ${ASKS} company_map:read company_map:write`)
      expect(asked.toSorted()).toEqual(`${SCOPE} ${ASKS}`.split(' ').toSorted())
      expect(tokens.scope.split(' ').toSorted()).toEqual(asked.toSorted())
      expect(await places(tokens.access_token)).toEqual([[acme.id, null]])
      expect((await begin({ scope: 'company_map:read' })).body).toMatchObject({ error: 'invalid_scope', error_description: expect.stringContaining('company map') })
      // her organisation has no map: she is not asked about it
      await setSwitch([acme.id, globex.id])
      const hers = await signIn(grace, `${SCOPE} ${ASKS}`)
      expect([hers.asked, hers.tokens.scope]).toEqual([SCOPE.split(' '), SCOPE])
      // the desktop app asks with such a sign-in whether another one is worth it: not where there is no map
      expect(await places(hers.tokens.access_token)).toEqual([[globex.id, 'off']])
      await turn([])
      expect(await places(tokens.access_token)).toEqual([[acme.id, 'off']])
      expect((await bearer(tokens.access_token)).status).toBe(200)
    } finally {
      await Promise.all([setSwitch([acme.id]), turn([])])
    }
  })
})

describe('time', () => {
  test('a program that asks too early is told to slow down, and has to wait longer from then on', async () => {
    const { device_code } = await begun()
    expect(await hears(device_code)).toBe('authorization_pending')
    later(1)
    expect(await hears(device_code)).toBe('slow_down')
    later(DEVICE_INTERVAL_SECONDS)
    expect(await hears(device_code)).toBe('slow_down')
    later(3 * DEVICE_INTERVAL_SECONDS)
    expect(await hears(device_code)).toBe('authorization_pending')
    // a little early is no reason: clocks differ
    later(3 * DEVICE_INTERVAL_SECONDS - 0.9)
    expect(await hears(device_code)).toBe('authorization_pending')
  })

  test('after ten minutes the code is nothing any more, for the program and for the person', async () => {
    const [typed, untyped] = [await begun(), await begun()]
    const id = await opened(olivia, typed.user_code)
    later(REQUEST_TTL_SECONDS)
    expect((await type(olivia, untyped.user_code)).status).toBe(404)
    expect((await look(olivia, id)).status).toBe(404)
    expect((await decide(olivia, id, { allow: true })).status).toBe(404)
    expect(await hears(typed.device_code)).toBe('expired_token')
    expect(await hears(untyped.device_code)).toBe('expired_token')
  })

  test('allowed in the last second counts for a minute', async () => {
    const [soon, late] = [await begun(), await begun()]
    const ids = [await opened(olivia, soon.user_code), await opened(olivia, late.user_code)]
    later(REQUEST_TTL_SECONDS - 1)
    for (const id of ids) expect((await decide(olivia, id, { allow: true })).status).toBe(200)
    later(5)
    expect(await hears(soon.device_code)).toBe('tokens')
    later(60)
    expect(await hears(late.device_code)).toBe('expired_token')
  })

  test('the daily cleanup takes the rows with their requests', async () => {
    const { user_code } = await begun()
    const count = async () => ((await w.t.admin`select 1 from oauth_device_codes where user_code = ${user_code.replace('-', '')}`) as unknown[]).length
    await cleanupOAuth(w.t.db, new Date(w.clock.now))
    expect(await count()).toBe(1)
    await cleanupOAuth(w.t.db, new Date(w.clock.now + 86_400_000 + REQUEST_TTL_SECONDS * 1000 + 1))
    expect(await count()).toBe(0)
  })
})

describe('who may do what with a code', () => {
  test('a device code works once: used again, it ends what the first use gave', async () => {
    const codes = await begun()
    await decide(olivia, await opened(olivia, codes.user_code), { allow: true })
    const { access_token } = (await ask(codes.device_code, { resource: `${BASE}/api` })).body
    expect((await bearer(access_token)).status).toBe(200)
    expect(await ask(codes.device_code)).toMatchObject({ status: 400, body: { error: 'invalid_grant' } })
    expect((await bearer(access_token)).status).toBe(401)
  })

  test('two programs that ask with one code at the same moment: one pair at most, and it works no more', async () => {
    const codes = await begun()
    await decide(olivia, await opened(olivia, codes.user_code), { allow: true })
    const answers = await Promise.all([ask(codes.device_code, { resource: `${BASE}/api` }), ask(codes.device_code, { resource: `${BASE}/api` })])
    expect(answers.map(({ status }) => status).sort()).toEqual([200, 400])
    expect((await bearer(answers.find(({ status }) => status === 200)!.body.access_token)).status).toBe(401)
  })

  test('the letters that one person opened are nothing for another one', async () => {
    const codes = await begun()
    const lena = await w.signIn(uniqueEmail('device-lena'))
    await w.t.admin`insert into memberships (org_id, user_id, role) values (${acme.id}, ${lena.userId}, 'editor')`
    const id = await opened(olivia, codes.user_code)
    expect((await type(lena, codes.user_code)).status).toBe(404)
    expect((await look(lena, id)).status).toBe(404)
    expect((await decide(lena, id, { allow: true })).status).toBe(404)
    expect(await opened(olivia, codes.user_code)).toBe(id)
  })

  test('nobody opens a code without a session, nor with the token of a program', async () => {
    const codes = await begun()
    expect((await w.call(null, 'POST', '/api/v1/oauth/device', { userCode: codes.user_code })).status).toBe(401)
    await decide(olivia, await opened(olivia, codes.user_code), { allow: true })
    const { access_token } = (await ask(codes.device_code, { resource: `${BASE}/api` })).body
    const next = await begun()
    expect([401, 403]).toContain((await w.call(null, 'POST', '/api/v1/oauth/device', { userCode: next.user_code }, { authorization: `Bearer ${access_token}` })).status)
  })

  test('letters that are no code are refused like an unknown one, and only so many can be tried', async () => {
    const rob = await w.signIn(uniqueEmail('device-rob'))
    await w.t.admin`insert into memberships (org_id, user_id, role) values (${acme.id}, ${rob.userId}, 'editor')`
    for (const typed of ['BBBB-BBBB', 'AEIO-UAEI', '1234-5678', 'BBB', 'WDJB-MJHT-WDJB', 'ＷＤＪＢ－ＭＪＨＴ', '🙂🙂🙂🙂']) expect([typed, (await type(rob, typed)).status]).toEqual([typed, 404])
    expect((await type(rob, 'x'.repeat(41))).status).toBe(400)
    let refused = 0
    for (let i = 0; i < DEVICE_CODES_TYPED; i++) if ((await type(rob, 'BBBB-BBBB')).status === 429) refused++
    expect(refused).toBeGreaterThan(0)
  })

  test('another client gets nothing for it, and a device code is no other credential', async () => {
    const codes = await begun()
    const { client_id } = (await w.call(null, 'POST', '/api/v1/oauth/register', { client_name: 'Another tool', redirect_uris: ['http://localhost:9999/cb'], token_endpoint_auth_method: 'none' })).body
    await decide(olivia, await opened(olivia, codes.user_code), { allow: true })
    expect((await ask(codes.device_code, { client_id })).body.error).toBe('invalid_grant')
    expect((await post('/api/v1/oauth/token', { grant_type: 'authorization_code', code: codes.device_code, client_id: FIRST_PARTY_CLIENT_ID, redirect_uri: 'urn:nexgile:device', code_verifier: 'a'.repeat(43) })).body.error).toBe('invalid_grant')
    expect((await post('/api/v1/oauth/token', { grant_type: 'refresh_token', refresh_token: codes.device_code, client_id: FIRST_PARTY_CLIENT_ID })).body.error).toBe('invalid_grant')
    expect(await hears(codes.device_code)).toBe('tokens')
  })

  test('a grant that was revoked before the program asked gives nothing', async () => {
    const codes = await begun()
    await decide(olivia, await opened(olivia, codes.user_code), { allow: true })
    const [grant] = (await w.call(olivia, 'GET', '/api/v1/me/oauth-grants')).body.grants
    await w.call(olivia, 'DELETE', `/api/v1/me/oauth-grants/${grant.id}`)
    expect(await hears(codes.device_code)).toBe('invalid_grant')
  })

  test('the request role reaches none of the rows', async () => {
    const tried = await w.t.db.withUser(olivia.userId, (tx) => tx.sql`select 1 from oauth_device_codes`).then(() => 'read', (error: Error) => error.message)
    expect(tried).toContain('permission denied')
  })
})

describe('what the page says of the program', () => {
  const device = async (program: string, browser: string) => {
    const { user_code } = await begun({ 'x-test-ip': program })
    return (await look(olivia, await opened(olivia, user_code), { 'x-test-ip': browser })).body.device
  }

  test('from where it asked, and whether this browser is there too', async () => {
    expect(await device('203.0.113.7', '203.0.113.7')).toMatchObject({ askedFrom: '203.0.113.7', isHere: true })
    expect(await device('203.0.113.7', '198.51.100.4')).toMatchObject({ askedFrom: '203.0.113.7', isHere: false })
    // version 6: computers of one network change the second half by themselves
    expect(await device('2001:db8:1:2::7', '2001:db8:1:2:aaaa::9')).toMatchObject({ askedFrom: '2001:db8:1:2::7', isHere: true })
    expect(await device('2001:db8:1:2::7', '2001:db8:1:3::7')).toMatchObject({ isHere: false })
    // one of each: they say nothing about each other
    expect(await device('2001:db8:1:2::7', '203.0.113.7')).toMatchObject({ isHere: null })
  })

  test('its own name is one short line, with no sign that turns it around', async () => {
    const { user_code } = await begun({ 'user-agent': `nexgile ${'x'.repeat(300)}` })
    expect((await look(olivia, await opened(olivia, user_code))).body.device.program).toBe(`nexgile ${'x'.repeat(192)}`)
    expect(programOf('  nexgile\u202E/1.2.3\r\n(\u0007linux) ')).toBe('nexgile/1.2.3 ( linux)')
    expect([programOf(null), programOf(' \t ')]).toEqual([null, null])
  })
})

describe('what is refused at the first step', () => {
  test('clients, scopes and resources', async () => {
    const { client_id } = (await w.call(null, 'POST', '/api/v1/oauth/register', { client_name: 'Not ours', redirect_uris: ['http://localhost:9999/cb'], token_endpoint_auth_method: 'none' })).body
    const errorOf = async (values: Record<string, string | string[]>) => { const { status, body } = await begin(values); return [status, body.error] }
    expect(await errorOf({ client_id })).toEqual([400, 'unauthorized_client'])
    expect(await errorOf({ client_id: 'nobody' })).toEqual([400, 'invalid_client'])
    expect(await errorOf({ client_id: 'x'.repeat(201) })).toEqual([400, 'invalid_request'])
    expect(await errorOf({ client_id: '' })).toEqual([400, 'invalid_request'])
    expect(await errorOf({ scope: 'everything' })).toEqual([400, 'invalid_scope'])
    expect(await errorOf({ scope: [SCOPE, SCOPE] })).toEqual([400, 'invalid_request'])
    expect(await errorOf({ resource: 'https://other.example/api' })).toEqual([400, 'invalid_target'])
    // the scopes of Cowork's threads are given nowhere here: they are left out, and alone they are refused
    expect(await errorOf({ scope: 'cowork:read cowork:write' })).toEqual([400, 'invalid_scope'])
    expect(await errorOf({ scope: 'specs:read cowork:read' })).toEqual([200, undefined])
    expect((await ask('ngdc_short')).body.error).toBe('invalid_grant')
    expect((await ask('')).body.error).toBe('invalid_request')
  })

  test('one address gets so many codes and no more', async () => {
    const from = { 'x-test-ip': '192.0.2.44' }
    for (let i = 0; i < DEVICE_CODES_PER_IP; i++) expect((await begin({}, from)).status).toBe(200)
    const over = await begin({}, from)
    expect(over.status).toBe(429)
    expect(Number(over.headers.get('retry-after'))).toBeGreaterThan(0)
  })
})

describe('the switch', () => {
  test('somebody without an organisation that has it can not use a code, also when they know the request', async () => {
    const codes = await begun()
    expect(await type(grace, codes.user_code)).toMatchObject({ status: 403, body: { error: { code: 'feature_disabled', details: { flag: FLAG } } } })
    const [row] = (await w.t.admin`select request_id from oauth_device_codes where user_code = ${codes.user_code.replace('-', '')}`) as Array<{ request_id: string }>
    expect(await decide(grace, row!.request_id, { allow: true })).toMatchObject({ status: 403, body: { error: { code: 'feature_disabled' } } })
    expect(await hears(codes.device_code)).toBe('authorization_pending')
    // what they opened they can refuse
    expect((await decide(grace, row!.request_id, { allow: false })).status).toBe(200)
  })

  test('on for nobody: the server names no such sign-in and gives no code; who is signed in stays signed in', async () => {
    const metadata = async () => (await w.call(null, 'GET', '/.well-known/oauth-authorization-server')).body
    expect(await metadata()).toMatchObject({ device_authorization_endpoint: `${BASE}/api/v1/oauth/device_authorization`, grant_types_supported: ['authorization_code', 'refresh_token', DEVICE_GRANT_TYPE] })
    const codes = await begun()
    await decide(olivia, await opened(olivia, codes.user_code), { allow: true })
    const tokens = (await ask(codes.device_code, { resource: `${BASE}/api` })).body
    const waiting = await begun()
    await setSwitch([])
    try {
      const said = await metadata()
      expect(said).not.toHaveProperty('device_authorization_endpoint')
      expect(said.grant_types_supported).toEqual(['authorization_code', 'refresh_token'])
      expect(await begin()).toMatchObject({ status: 400, body: { error: 'unauthorized_client' } })
      expect(await hears(waiting.device_code)).toBe('unauthorized_client')
      expect((await type(olivia, waiting.user_code)).status).toBe(403)
      expect((await bearer(tokens.access_token)).status).toBe(200)
      expect((await post('/api/v1/oauth/token', { grant_type: 'refresh_token', refresh_token: tokens.refresh_token, client_id: FIRST_PARTY_CLIENT_ID })).status).toBe(200)
    } finally {
      await setSwitch([acme.id])
    }
  })
})
