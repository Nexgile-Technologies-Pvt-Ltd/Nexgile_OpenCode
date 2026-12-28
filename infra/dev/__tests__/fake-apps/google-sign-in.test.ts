/** The sign-in of the made-up Google Workspace (BAS-3, #1982). The documents are named in `infra/dev/fake-apps/google/identity.ts`. */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { generateKeyPairSync } from 'node:crypto'
import { DEV_GOOGLE, startFakeApps, type FakeApps } from '../../fake-apps.ts'
import { readJwt } from '../../fake-apps/oauth.ts'
import { BACK, googleOf, scopeOf } from './google-help.ts'
import { ask, bearer, form, notRefused, sentTo, type Wrong } from './help.ts'

let apps: FakeApps
let ahead = 0
beforeAll(async () => {
  apps = await startFakeApps({ port: 0, now: () => new Date(Date.now() + ahead) })
})
afterAll(() => apps.stop())
beforeEach(() => {
  ahead = 0
  apps.reset()
})
const { authorize, token, signIn, statement, state, newKey, asPerson, asService } = googleOf(() => apps)
const { clientId, clientSecret } = DEV_GOOGLE.client
const refresh = (refresh_token: string, more: Record<string, string> = {}) => token({ grant_type: 'refresh_token', client_id: clientId, client_secret: clientSecret, refresh_token, ...more })
const said = async (got: ReturnType<typeof token>) => {
  const { status, body } = await got
  return [status, body.error, body.error_description]
}
const info = (access: string) => ask(`${apps.at('oauth2.googleapis.com')}/tokeninfo?access_token=${access}`)
const DAY = 86_400_000

describe('a person agrees', () => {
  it('gets a code, and the app a token with exactly the scopes, who it is, and a token for later', async () => {
    const back = sentTo(await authorize('mia', ['openid', 'userinfo.email', 'gmail.send'], { prompt: 'consent' }))
    expect(Object.fromEntries(back)).toMatchObject({ state: 's', scope: `openid ${scopeOf('userinfo.email')} ${scopeOf('gmail.send')}`, hd: 'acme.test', prompt: 'consent' })
    const got = await signIn('mia', ['openid', 'userinfo.email', 'gmail.send'], { prompt: 'consent' })
    expect(got).toMatchObject({ status: 200, body: { token_type: 'Bearer', expires_in: 3599, scope: back.get('scope') } })
    expect(got.body.refresh_token).toStartWith('made-up-google-refresh-')
    const { claims } = readJwt(got.body.id_token)!
    expect(claims).toMatchObject({ iss: apps.at('accounts.google.com'), aud: clientId, email: 'member@acme.test', hd: 'acme.test' })
    expect((await ask(`${apps.at('www.googleapis.com')}/oauth2/v3/certs`)).body.keys[0].kid).toBe(readJwt(got.body.id_token)!.header.kid)
    expect((await info(got.body.access_token)).body).toMatchObject({ aud: clientId, sub: claims.sub, email: 'member@acme.test', access_type: 'offline' })
    expect((await ask(`${apps.at('openidconnect.googleapis.com')}/v1/userinfo`, 'GET', undefined, bearer(got.body.access_token))).body).toEqual({ sub: claims.sub, email: 'member@acme.test', email_verified: true, hd: 'acme.test' })
  })

  it('may leave out single scopes on the page, and the app reads which ones it got', async () => {
    const page = await ask(`${apps.at('accounts.google.com')}/o/oauth2/v2/auth?${form({ client_id: clientId, response_type: 'code', redirect_uri: BACK, scope: `${scopeOf('gmail.send')} ${scopeOf('calendar')}` })}`)
    expect(page.status).toBe(200)
    expect(page.text.match(/type="checkbox"/g)).toHaveLength(2)
    expect(page.text).toContain('Mia Member')
    const got = await signIn('mia', ['gmail.send', 'calendar'], { choose: '1', give: scopeOf('calendar') })
    expect(got.body.scope).toBe(scopeOf('calendar'))
    expect(sentTo(await authorize('mia', ['gmail.send'], { choose: '1' })).get('error')).toBe('access_denied')
    expect(sentTo(await authorize('', ['gmail.send'])).get('error')).toBe('access_denied')
  })

  it('gives a token for later only the first time, or when the app asks the person again', async () => {
    expect((await signIn('mia', ['calendar'])).body.refresh_token).toBeDefined()
    expect((await signIn('mia', ['calendar'])).body.refresh_token).toBeUndefined()
    expect((await signIn('mia', ['calendar'], { prompt: 'consent' })).body.refresh_token).toBeDefined()
    expect((await signIn('eddie', ['calendar'], { access_type: 'online' })).body.refresh_token).toBeUndefined()
    // What was agreed to before comes along when the app wants it
    expect((await signIn('mia', ['drive'], { include_granted_scopes: 'true' })).body.scope).toBe(`${scopeOf('calendar')} ${scopeOf('drive')}`)
    expect((await signIn('mia', ['drive'])).body.scope).toBe(scopeOf('drive'))
    // Without a page: only for somebody who agreed already
    expect(sentTo(await authorize('', ['calendar'], { prompt: 'none', login_hint: 'member@acme.test' })).get('code')).toBeString()
    expect(sentTo(await authorize('', ['gmail.send'], { prompt: 'none', login_hint: 'member@acme.test' })).get('error')).toBe('consent_required')
    expect(sentTo(await authorize('', ['calendar'], { prompt: 'none' })).get('error')).toBe('login_required')
  })

  it('refuses on a page of its own what cannot be sent back', async () => {
    const page = async (more: Record<string, string>, scopes = ['calendar'], as = 'mia') => {
      const got = await authorize(as, scopes, more)
      return [got.status, /Error \d+: (\w+)/.exec(got.text)?.[1]]
    }
    expect(await page({ redirect_uri: 'https://example.test/back' })).toEqual([400, 'redirect_uri_mismatch'])
    expect(await page({ client_id: 'somebody' })).toEqual([401, 'invalid_client'])
    expect(await page({ response_type: 'token' })).toEqual([400, 'unsupported_response_type'])
    expect(await page({ prompt: 'none consent' })).toEqual([400, 'invalid_request'])
    expect(await page({}, ['calendar', 'mail.everything'])).toEqual([400, 'invalid_scope'])
    expect(await page({ code_challenge: 'x', code_challenge_method: 'S256' })).toEqual([400, 'invalid_request'])
    expect(await page({}, ['calendar'], 'otto')).toEqual([403, 'org_internal'])
    await apps.do('google', 'policy', { forbidden_scopes: ['drive'], internal: false })
    expect(await page({}, ['drive'])).toEqual([400, 'admin_policy_enforced'])
    expect(sentTo(await authorize('otto', ['calendar'])).get('code')).toBeString()
  })

  it('takes a code once, for ten minutes, with the same address and the right proof', async () => {
    const code = async (more: Record<string, string> = {}) => sentTo(await authorize('mia', ['calendar'], more)).get('code')!
    const redeem = (fields: Record<string, string>) => said(token({ grant_type: 'authorization_code', client_id: clientId, client_secret: clientSecret, redirect_uri: BACK, ...fields }))
    const first = await code()
    const got = await token({ grant_type: 'authorization_code', client_id: clientId, client_secret: clientSecret, redirect_uri: BACK, code: first })
    expect(got.status).toBe(200)
    expect(await redeem({ code: first })).toEqual([400, 'invalid_grant', 'Bad Request'])
    expect((await info(got.body.access_token)).status).toBe(400)
    expect(await redeem({ code: 'made-up' })).toEqual([400, 'invalid_grant', 'Malformed auth code.'])
    expect(await redeem({ code: await code(), redirect_uri: `${BACK}2` })).toEqual([400, 'redirect_uri_mismatch', 'Bad Request'])
    expect(await redeem({ code: await code(), client_secret: 'wrong' })).toEqual([401, 'invalid_client', 'The provided client secret is invalid.'])
    expect(await redeem({ code: await code(), client_id: 'somebody' })).toEqual([401, 'invalid_client', 'The OAuth client was not found.'])
    const proven = { code_challenge: 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM', code_challenge_method: 'S256' }
    expect(await redeem({ code: await code(proven) })).toEqual([400, 'invalid_grant', 'Missing code verifier.'])
    expect(await redeem({ code: await code(proven), code_verifier: 'x'.repeat(43) })).toEqual([400, 'invalid_grant', 'Invalid code verifier.'])
    expect((await redeem({ code: await code(proven), code_verifier: 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk' }))[0]).toBe(200)
    const late = await code()
    ahead = 601_000
    expect(await redeem({ code: late })).toEqual([400, 'invalid_grant', 'Bad Request'])
    expect(await said(token({ client_id: clientId }))).toEqual([400, 'invalid_request', 'Missing required parameter: grant_type'])
    expect((await said(token({ grant_type: 'password' })))[1]).toBe('unsupported_grant_type')
  })
})

describe('a token for later', () => {
  it('gives new ones without a new token for later, also with fewer scopes, and never with more', async () => {
    const { refresh_token } = (await signIn('mia', ['calendar', 'drive'])).body
    const again = await refresh(refresh_token)
    expect(again.body).toMatchObject({ expires_in: 3599, scope: `${scopeOf('calendar')} ${scopeOf('drive')}` })
    expect(again.body.refresh_token).toBeUndefined()
    const fewer = await refresh(refresh_token, { scope: scopeOf('calendar') })
    expect(fewer.body.scope).toBe(scopeOf('calendar'))
    expect((await said(refresh(refresh_token, { scope: scopeOf('gmail.send') })))[1]).toBe('invalid_scope')
    // The person takes it back: everything ends, the token with fewer scopes too
    await apps.do('google', 'take_back', { person: 'mia' })
    expect(await said(refresh(refresh_token))).toEqual([400, 'invalid_grant', 'Token has been expired or revoked.'])
    expect((await info(fewer.body.access_token)).status).toBe(400)
    // And the next sign-in is a first one again
    expect((await signIn('mia', ['calendar'])).body.refresh_token).toBeDefined()
  })

  it('ends when the app gives it back, for everything the person agreed to', async () => {
    const one = (await signIn('mia', ['calendar'])).body
    const two = (await signIn('mia', ['drive'], { prompt: 'consent' })).body
    const eddie = await asPerson('eddie', 'calendar')
    const revoke = (text: string) => ask(`${apps.at('oauth2.googleapis.com')}/revoke`, 'POST', form({ token: text }))
    expect((await revoke(one.access_token)).status).toBe(200)
    expect((await refresh(two.refresh_token)).body.error).toBe('invalid_grant')
    expect((await info(eddie)).status).toBe(200)
    expect((await revoke(one.access_token)).body.error).toBe('invalid_token')
  })

  it('ends after a new password only with a scope of Gmail, after six months without use, after seven days of an app in testing, and when the person leaves', async () => {
    const mail = (await signIn('mia', ['gmail.send'])).body.refresh_token
    const calendar = (await signIn('eddie', ['calendar'])).body.refresh_token
    expect(await apps.do('google', 'new_password', { person: 'mia' })).toEqual({ ended: 1 })
    expect(await apps.do('google', 'new_password', { person: 'eddie' })).toEqual({ ended: 0 })
    expect((await refresh(mail)).body.error).toBe('invalid_grant')
    ahead = 170 * DAY
    expect((await refresh(calendar)).status).toBe(200)
    ahead = 340 * DAY
    expect((await refresh(calendar)).status).toBe(200)
    ahead = 521 * DAY
    expect((await refresh(calendar)).body.error).toBe('invalid_grant')
    await apps.do('google', 'policy', { testing: true })
    const short = (await signIn('adam', ['calendar'])).body
    expect(short.refresh_token_expires_in).toBe(604_799)
    ahead += 7 * DAY
    expect((await refresh(short.refresh_token)).body.error).toBe('invalid_grant')
    await apps.do('google', 'policy', { testing: false })
    const victor = (await signIn('victor', ['calendar'])).body
    await apps.do('google', 'leave', { person: 'victor' })
    expect(await said(refresh(victor.refresh_token))).toEqual([400, 'invalid_grant', 'Account has been deleted'])
    expect((await authorize('victor', ['calendar'])).status).toBe(403)
  })

  it('ends in silence when a person has more than a hundred of them', async () => {
    const first = (await signIn('mia', ['calendar'])).body.refresh_token
    const all = await Promise.all(Array.from({ length: 99 }, () => signIn('mia', ['calendar'], { prompt: 'consent' })))
    expect((await refresh(first)).status).toBe(200)
    await signIn('mia', ['calendar'], { prompt: 'consent' })
    expect((await refresh(first)).body.error).toBe('invalid_grant')
    expect((await refresh(all[98]!.body.refresh_token)).status).toBe(200)
  })
})

describe('the service account', () => {
  it('speaks for a named person of the company, or for itself', async () => {
    const access = await asService('member@acme.test', 'calendar')
    expect((await info(access)).body).toMatchObject({ aud: DEV_GOOGLE.serviceAccount, scope: scopeOf('calendar') })
    expect((await info(await asService(null, 'pubsub'))).status).toBe(200)
    expect((await info(await asService('invoices@fabrikam.test', 'gmail.modify'))).status).toBe(200)
  })

  it('is refused for others, for a scope that nobody entered, and with a statement that is not right', async () => {
    const file = await newKey()
    const scope = scopeOf('calendar')
    const now = Math.floor(Date.now() / 1000)
    const mia = { scope, sub: 'member@acme.test' }
    const no = (claims: Record<string, unknown>, more = {}) => said(state(statement(file, claims, more)))
    for (const sub of ['otto@northwind.test', 'nobody@acme.test', 'mia', 'accounting@fabrikam.test']) expect(await no({ scope, sub })).toEqual([400, 'invalid_grant', 'Invalid email or User ID'])
    expect((await no({ ...mia, scope: scopeOf('pubsub') })).slice(0, 2)).toEqual([401, 'unauthorized_client'])
    expect((await no({ ...mia, scope: 'everything' }))[1]).toBe('invalid_scope')
    expect(await no({ ...mia, exp: now + 3700 })).toEqual([400, 'invalid_grant', expect.stringContaining('short-lived token (60 minutes)')])
    expect((await no({ ...mia, iat: now - 7300, exp: now - 3700 }))[2]).toContain('short-lived token')
    expect((await no({ ...mia, aud: 'https://example.test/token' }))[2]).toContain('audience')
    expect((await no({ ...mia, iss: 'somebody@else.iam.gserviceaccount.com' }))[2]).toContain('account not found')
    expect(await no(mia, { key: generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey })).toEqual([400, 'invalid_grant', 'Invalid JWT Signature.'])
    expect(await no(mia, { kid: 'x' })).toEqual([400, 'invalid_grant', 'Invalid JWT Signature.'])
    // The real address of Google is right too: a key file of Google names it
    expect((await no({ ...mia, aud: 'https://oauth2.googleapis.com/token' }))[0]).toBe(200)
    await apps.do('google', 'service_account', { delegated_scopes: ['gmail.send'] })
    expect((await no(mia))[1]).toBe('unauthorized_client')
    await apps.do('google', 'service_account', { delegated_scopes: ['calendar'], disabled: true })
    expect((await no(mia))[1]).toBe('disabled_client')
    await apps.do('google', 'service_account', { disabled: false, without_keys: true })
    expect((await no(mia))[2]).toBe('Invalid JWT Signature.')
  })

  it('loses the person who left', async () => {
    const access = await asService('editor@acme.test', 'calendar')
    await apps.do('google', 'leave', { person: 'eddie' })
    expect((await ask(`${apps.at('openidconnect.googleapis.com')}/v1/userinfo`, 'GET', undefined, bearer(access))).status).toBe(401)
    await expect(asService('editor@acme.test', 'calendar')).rejects.toThrow('Invalid email or User ID')
  })
})

describe('what is wrong in a request', () => {
  it('is named on the page', async () => {
    const usual = { client_id: clientId, response_type: 'code', redirect_uri: BACK, scope: scopeOf('calendar'), as: 'mia' }
    const page = (what: string, fields: Record<string, string>, says: string): Wrong => [what, () => ask(`${apps.at('accounts.google.com')}/o/oauth2/v2/auth?${form({ ...usual, ...fields })}`), 400, says]
    expect(await notRefused([
      ...['client_id', 'redirect_uri', 'response_type', 'scope'].map(name => page(`without ${name}`, { [name]: '' }, `Missing required parameter: ${name}`)),
      page('an access that is neither', { access_type: 'always' }, 'Invalid parameter value for access_type'),
    ])).toEqual([])
  })

  it('is named for a token', async () => {
    const app = { client_id: clientId, client_secret: clientSecret }
    const row = (what: string, fields: Record<string, string>, error: string, says: string): Wrong => [what, () => token(fields), 400, `"error":"${error}","error_description":"${says}"`]
    const code = { grant_type: 'authorization_code', redirect_uri: BACK, code: 'x' }
    const later = { grant_type: 'refresh_token', ...app }
    const service = 'urn:ietf:params:oauth:grant-type:jwt-bearer'
    const file = await newKey()
    const held = (await signIn('mia', ['calendar'])).body.refresh_token
    expect(await notRefused([
      row('without the app', code, 'invalid_request', 'Could not determine client ID from request.'),
      row('without its secret', { ...code, client_id: clientId }, 'invalid_request', 'client_secret is missing.'),
      row('without a code', { ...app, grant_type: 'authorization_code', redirect_uri: BACK }, 'invalid_request', 'Missing required parameter: code'),
      row('without the address', { ...app, grant_type: 'authorization_code', code: 'x' }, 'invalid_request', 'Missing required parameter: redirect_uri'),
      row('without the token for later', later, 'invalid_request', 'Missing required parameter: refresh_token'),
      row('with one that is made up', { ...later, refresh_token: 'made-up' }, 'invalid_grant', 'Bad Request'),
      row('without a statement', { grant_type: service }, 'invalid_request', 'Missing required parameter: assertion'),
      row('with a statement that is none', { grant_type: service, assertion: 'made-up' }, 'invalid_grant', 'Bad Request'),
      row('with a statement without scopes', { grant_type: service, assertion: statement(file, { sub: 'member@acme.test' }) }, 'invalid_scope', 'Invalid OAuth scope or ID token audience provided.'),
      row('with a statement with an empty scope', { grant_type: service, assertion: statement(file, { scope: ' ', sub: 'member@acme.test' }) }, 'invalid_scope', 'Invalid OAuth scope or ID token audience provided.'),
    ])).toEqual([])
    // What the administrator forbids later ends a consent that is there
    expect((await refresh(held)).status).toBe(200)
    await apps.do('google', 'policy', { forbidden_scopes: ['calendar'] })
    expect((await said(refresh(held)))[1]).toBe('admin_policy_enforced')
  })
})
