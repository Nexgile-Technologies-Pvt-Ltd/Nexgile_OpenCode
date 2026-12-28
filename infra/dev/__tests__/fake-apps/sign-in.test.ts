/** The made-up sign-in for apps (BAS-3, #1982): OAuth 2.1 with a code and PKCE, client credentials, refresh, and what it refuses. */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { DEV_SIGN_IN, SIGN_IN_HOST, startFakeApps, type FakeApps } from '../../fake-apps.ts'
import { readJwt, signedBy } from '../../fake-apps/oauth.ts'
import { createPublicKey } from 'node:crypto'
import { ask, bearer, form, pkce, sentTo, type Got } from './help.ts'

let apps: FakeApps
beforeAll(async () => {
  apps = await startFakeApps({ port: 0 })
})
afterAll(() => apps.stop())
beforeEach(() => apps.reset())

const at = (path: string) => `${apps.at(SIGN_IN_HOST)}${path}`
const BACK = 'http://127.0.0.1:4150/back'
const { clientId, clientSecret } = DEV_SIGN_IN.confidential
const basic = (user: string, password: string) => ({ authorization: `Basic ${Buffer.from(`${user}:${password}`).toString('base64')}` })

interface Asked { client?: string; redirect?: string; challenge?: string | null; scope?: string; as?: string | null; more?: Record<string, string> }
function authorize(asked: Asked = {}): Promise<Got> {
  const query = form({ response_type: 'code', client_id: asked.client ?? clientId, redirect_uri: asked.redirect ?? BACK, scope: asked.scope ?? 'openid offline_access records.read', state: 'a state', ...(asked.challenge === null ? {} : { code_challenge: asked.challenge ?? pkce().challenge, code_challenge_method: 'S256' }), ...(asked.as === null ? {} : { as: asked.as ?? 'mia' }), ...asked.more })
  return ask(`${at('/authorize')}?${query}`)
}
const token = (fields: Record<string, string>, headers: Record<string, string> = basic(clientId, clientSecret)) => ask(at('/token'), 'POST', form(fields), headers)
async function signIn(scope?: string): Promise<Got> {
  const { verifier, challenge } = pkce()
  const code = sentTo(await authorize({ challenge, ...(scope === undefined ? {} : { scope }) })).get('code')!
  return token({ grant_type: 'authorization_code', code, redirect_uri: BACK, code_verifier: verifier })
}

describe('a person signs in', () => {
  it('sees who asks for what, agrees, and the app gets tokens that work', async () => {
    const page = await authorize({ as: null })
    expect(page.status).toBe(200)
    expect(page.text).toContain('Mia Member')
    expect(page.text).toContain('records.read')
    const { verifier, challenge } = pkce()
    const back = await authorize({ challenge })
    expect(back.status).toBe(302)
    expect(back.headers.get('location')).toStartWith(`${BACK}?`)
    expect(sentTo(back).get('state')).toBe('a state')
    expect(sentTo(back).get('iss')).toBe(at(''))
    const got = await token({ grant_type: 'authorization_code', code: sentTo(back).get('code')!, redirect_uri: BACK, code_verifier: verifier })
    expect(got).toMatchObject({ status: 200, body: { token_type: 'Bearer', expires_in: 3600, scope: 'openid offline_access records.read' } })
    expect(got.headers.get('cache-control')).toBe('no-store')
    expect((await ask(at('/userinfo'), 'GET', undefined, bearer(got.body.access_token))).body).toMatchObject({ name: 'Mia Member', email: 'member@acme.test' })
    const keys = await ask(at('/keys'))
    const id = readJwt(got.body.id_token)!
    expect(signedBy(id, createPublicKey({ key: keys.body.keys[0], format: 'jwk' }))).toBe(true)
    expect(id.claims).toMatchObject({ iss: at(''), aud: clientId, email: 'member@acme.test' })
  })

  it('does not agree, and the app is told so', async () => {
    const back = sentTo(await authorize({ as: '' }))
    expect([back.get('error'), back.get('state'), back.get('code')]).toEqual(['access_denied', 'a state', null])
  })

  it('an app without a secret signs in with PKCE alone', async () => {
    const { verifier, challenge } = pkce()
    const code = sentTo(await authorize({ client: DEV_SIGN_IN.public.clientId, challenge })).get('code')!
    expect((await token({ grant_type: 'authorization_code', client_id: DEV_SIGN_IN.public.clientId, code, redirect_uri: BACK, code_verifier: verifier }, {})).status).toBe(200)
  })
})

describe('it refuses', () => {
  it('an unknown app and a wrong address, without sending anybody anywhere', async () => {
    for (const asked of [{ client: 'somebody' }, { redirect: 'https://evil.example.test/' }, { redirect: `${BACK}#x` }]) {
      const got = await authorize(asked)
      expect(got.status).toBe(400)
      expect(got.headers.get('location')).toBeNull()
    }
  })

  it('a sign-in without PKCE, with the plain method, or for a scope that is not there', async () => {
    expect(sentTo(await authorize({ challenge: null })).get('error')).toBe('invalid_request')
    expect(sentTo(await authorize({ more: { code_challenge_method: 'plain' } })).get('error')).toBe('invalid_request')
    expect(sentTo(await authorize({ challenge: null })).get('error_description')).toContain('code_challenge is missing')
    expect(sentTo(await authorize({ scope: 'records.delete' })).get('error')).toBe('invalid_scope')
    expect(sentTo(await authorize({ more: { response_type: 'token' } })).get('error')).toBe('unsupported_response_type')
  })

  it('a wrong secret, an unknown app, no secret, and a secret in two ways', async () => {
    const fields = { grant_type: 'client_credentials', scope: 'records.read' }
    for (const headers of [basic(clientId, 'wrong'), basic('somebody', clientSecret), {}, basic(clientId, '')]) {
      const got = await token(fields, headers)
      expect(got).toMatchObject({ status: 401, body: { error: 'invalid_client' } })
      expect(got.headers.get('www-authenticate')).toStartWith('Basic')
    }
    expect(await token({ ...fields, client_id: clientId, client_secret: clientSecret })).toMatchObject({ status: 400, body: { error: 'invalid_request' } })
  })

  it('a code that is used twice, and ends what was given for it', async () => {
    const { verifier, challenge } = pkce()
    const fields = { grant_type: 'authorization_code', code: sentTo(await authorize({ challenge })).get('code')!, redirect_uri: BACK, code_verifier: verifier }
    const first = await token(fields)
    expect((await token(fields)).body.error).toBe('invalid_grant')
    expect((await ask(at('/userinfo'), 'GET', undefined, bearer(first.body.access_token))).status).toBe(401)
    expect((await token({ grant_type: 'refresh_token', refresh_token: first.body.refresh_token })).body.error).toBe('invalid_grant')
  })

  it('a code after 60 seconds, for another address, of another app, or with a wrong verifier', async () => {
    const wrong = async (more: Record<string, string>, wait = 0, headers?: Record<string, string>) => {
      const { verifier, challenge } = pkce()
      const code = sentTo(await authorize({ challenge })).get('code')!
      await apps.forward(wait)
      return (await token({ grant_type: 'authorization_code', code, redirect_uri: BACK, code_verifier: verifier, ...more }, headers)).body.error
    }
    expect(await wrong({}, 60_000)).toBe('invalid_grant')
    expect(await wrong({ redirect_uri: `${BACK}/` })).toBe('invalid_grant')
    expect(await wrong({ code_verifier: pkce().verifier })).toBe('invalid_grant')
    expect(await wrong({ code_verifier: 'short' })).toBe('invalid_grant')
    expect(await wrong({ client_id: DEV_SIGN_IN.public.clientId }, 0, {})).toBe('invalid_grant')
    expect(await wrong({ code: 'made up by somebody' })).toBe('invalid_grant')
  })

  it('a refresh token that was replaced, and ends the whole sign-in', async () => {
    const first = (await signIn()).body
    const second = (await token({ grant_type: 'refresh_token', refresh_token: first.refresh_token })).body
    expect(second.refresh_token).not.toBe(first.refresh_token)
    expect((await ask(at('/userinfo'), 'GET', undefined, bearer(second.access_token))).status).toBe(200)
    expect((await token({ grant_type: 'refresh_token', refresh_token: first.refresh_token })).body.error).toBe('invalid_grant')
    expect((await ask(at('/userinfo'), 'GET', undefined, bearer(second.access_token))).status).toBe(401)
    expect((await token({ grant_type: 'refresh_token', refresh_token: second.refresh_token })).body.error).toBe('invalid_grant')
  })

  it('more with a refresh than the person agreed to', async () => {
    const { refresh_token } = (await signIn()).body
    expect((await token({ grant_type: 'refresh_token', refresh_token, scope: 'records.write' })).body.error).toBe('invalid_scope')
    // The refusal used nothing up
    expect((await token({ grant_type: 'refresh_token', refresh_token })).status).toBe(200)
  })

  it('an app in its own name: a scope of a person, and an app without a secret', async () => {
    expect((await token({ grant_type: 'client_credentials', scope: 'openid' })).body.error).toBe('invalid_scope')
    expect((await token({ grant_type: 'client_credentials', client_id: DEV_SIGN_IN.public.clientId }, {})).body.error).toBe('unauthorized_client')
    expect((await token({ grant_type: 'password' })).body.error).toBe('unsupported_grant_type')
    expect((await token({})).body.error).toBe('invalid_request')
    expect((await ask(at('/token'), 'POST', { grant_type: 'client_credentials' }, basic(clientId, clientSecret))).status).toBe(400)
  })

  it('a token that ran out, is unknown, is missing, or lacks the right, each with WWW-Authenticate', async () => {
    const { access_token } = (await signIn('records.read')).body
    const look = (headers: Record<string, string>) => ask(at('/userinfo'), 'GET', undefined, headers)
    const lacks = await look(bearer(access_token))
    expect(lacks.status).toBe(403)
    expect(lacks.headers.get('www-authenticate')).toContain('error="insufficient_scope", scope="openid"')
    expect(await look({})).toMatchObject({ status: 401, body: { error: 'missing_token' } })
    expect(await look(bearer('made-up'))).toMatchObject({ status: 401, body: { error: 'invalid_token' } })
    await apps.do('sign_in', 'lifetime', { seconds: 5 })
    const short = (await signIn('openid')).body.access_token
    expect((await look(bearer(short))).status).toBe(200)
    await apps.forward(5000)
    const ran = await look(bearer(short))
    expect(ran.status).toBe(401)
    expect(ran.headers.get('www-authenticate')).toContain('expired')
  })
})

describe('commands and faults', () => {
  it('every token ends by a command, and a refresh goes on', async () => {
    const { access_token, refresh_token } = (await signIn('openid offline_access')).body
    expect(await apps.do('sign_in', 'expire_tokens')).toEqual({ ended: 1 })
    expect((await ask(at('/userinfo'), 'GET', undefined, bearer(access_token))).status).toBe(401)
    expect((await token({ grant_type: 'refresh_token', refresh_token })).status).toBe(200)
  })
  it('a person takes the access away, and nobody else loses theirs', async () => {
    const mine = (await signIn('openid offline_access')).body
    const theirs = (await token({ grant_type: 'client_credentials', scope: 'records.read' })).body
    expect(await apps.do('sign_in', 'take_back', { person: 'olivia' })).toEqual({ ended: 0 })
    expect(await apps.do('sign_in', 'take_back', { person: 'mia', app: 'another' })).toEqual({ ended: 0 })
    expect(await apps.do('sign_in', 'take_back', { person: 'mia' })).toEqual({ ended: 1 })
    expect((await ask(at('/userinfo'), 'GET', undefined, bearer(mine.access_token))).status).toBe(401)
    expect((await token({ grant_type: 'refresh_token', refresh_token: mine.refresh_token })).body.error).toBe('invalid_grant')
    expect((await ask(at('/userinfo'), 'GET', undefined, bearer(theirs.access_token))).status).toBe(403)
    expect((await signIn('openid')).status).toBe(200)
  })
  it('a token is given back, and an unknown one is no error', async () => {
    const { access_token } = (await signIn('openid')).body
    expect((await ask(at('/revoke'), 'POST', form({ token: access_token }))).status).toBe(200)
    expect((await ask(at('/userinfo'), 'GET', undefined, bearer(access_token))).status).toBe(401)
    expect((await ask(at('/revoke'), 'POST', form({ token: 'unknown' }))).status).toBe(200)
    expect((await ask(at('/revoke'), 'POST', form({}))).status).toBe(400)
  })
  it('a fault ends the token of one call, and answers as a refusal', async () => {
    const { access_token } = (await signIn('openid')).body
    apps.fault({ fault: 'token_ended', service: 'sign_in' })
    expect(await ask(at('/userinfo'), 'GET', undefined, bearer(access_token))).toMatchObject({ status: 401, body: { error: 'invalid_token' } })
    apps.fault({ fault: 'error_500', service: 'sign_in' })
    expect(await token({ grant_type: 'client_credentials' })).toMatchObject({ status: 500, body: { error: 'server_error' } })
    apps.fault({ fault: 'limit_429', service: 'sign_in' })
    expect((await token({ grant_type: 'client_credentials' })).headers.get('retry-after')).toBe('2')
  })
  it('shows what it holds without a token', async () => {
    const { access_token, refresh_token } = (await signIn()).body
    const state = JSON.stringify(apps.state('sign_in'))
    expect(state).toContain('member@acme.test')
    expect(state).not.toContain(access_token)
    expect(state).not.toContain(refresh_token)
  })
  it('takes only the method of each address', async () => {
    expect((await ask(at('/token'))).status).toBe(405)
    expect((await ask(at('/keys'), 'POST', {})).status).toBe(405)
    expect((await ask(at('/other'))).status).toBe(404)
  })
})
