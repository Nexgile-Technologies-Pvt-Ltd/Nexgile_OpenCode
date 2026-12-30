/** The sign-in of the made-up Microsoft (BAS-3, #1982). Each refusal of its guide has a test here; the documents are named in `infra/dev/fake-apps/microsoft/entra.ts`. */
import { createPublicKey, verify, type JsonWebKey } from 'node:crypto'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { madeUpCertificate, signedInWith } from '../../../../apps/platform-api/test/fakes/certificate.ts'
import { DEV_ENTRA, entraId, PEOPLE, startFakeApps, type FakeApps } from '../../fake-apps.ts'
import { ask, basic, bearer, form, notRefused, pkce, sentTo, type Got, type Wrong } from './help.ts'

let apps: FakeApps
beforeAll(async () => {
  apps = await startFakeApps({ port: 0 })
})
afterAll(() => apps.stop())
beforeEach(() => apps.reset())

const { connections, bot, tenantId } = DEV_ENTRA
const login = (tenant: string = tenantId) => `${apps.at('login.microsoftonline.com')}/${tenant}`
const BACK = 'http://127.0.0.1:9999/back'
const token = (fields: Record<string, string>, app: { clientId: string; clientSecret: string } | null = connections, tenant: string = tenantId) => ask(`${login(tenant)}/oauth2/v2.0/token`, 'POST', form({ ...(app ? { client_id: app.clientId, client_secret: app.clientSecret } : {}), ...fields }))
const authorize = (fields: Record<string, string> = {}, tenant: string = tenantId) => ask(`${login(tenant)}/oauth2/v2.0/authorize?${form({ client_id: connections.clientId, response_type: 'code', redirect_uri: BACK, scope: 'openid profile offline_access Mail.Read', state: 's1', as: 'mia', ...fields })}`)
const claimsOf = (jwt: string) => JSON.parse(Buffer.from(jwt.split('.')[1]!, 'base64url').toString())
const graph = (path: string, access: string) => ask(`${apps.at('graph.microsoft.com')}/v1.0${path}`, 'GET', undefined, bearer(access))
const code = (got: Got) => got.body.error_codes?.[0]
async function signedIn(fields: Record<string, string> = {}) {
  const proof = pkce()
  const back = sentTo(await authorize({ code_challenge: proof.challenge, code_challenge_method: 'S256', ...fields }))
  return token({ grant_type: 'authorization_code', code: back.get('code')!, redirect_uri: BACK, code_verifier: proof.verifier })
}

describe('a person signs in', () => {
  it('shows who can agree and for what, and sends back a code that gives tokens', async () => {
    const page = await ask(`${login()}/oauth2/v2.0/authorize?${form({ client_id: connections.clientId, response_type: 'code', redirect_uri: BACK, scope: 'openid Mail.Read' })}`)
    expect(page.status).toBe(200)
    expect(page.text).toContain('Mia Member')
    expect(page.text).toContain('Mail.Read')
    const got = await signedIn()
    expect(got.status).toBe(200)
    expect(got.body).toMatchObject({ token_type: 'Bearer', expires_in: 3599, scope: 'openid profile https://graph.microsoft.com/Mail.Read' })
    expect(claimsOf(got.body.access_token)).toMatchObject({ aud: 'https://graph.microsoft.com', tid: tenantId, scp: 'Mail.Read', upn: 'member@acme.test', appid: connections.clientId, oid: entraId(PEOPLE.find(p => p.key === 'mia')!) })
    expect(claimsOf(got.body.id_token)).toMatchObject({ aud: connections.clientId, preferred_username: 'member@acme.test', name: 'Mia Member' })
    expect(got.body.refresh_token).toBeString()
  })

  it('signs with a key that it publishes, under the issuer that its metadata names', async () => {
    const metadata = (await ask(`${login()}/v2.0/.well-known/openid-configuration`)).body
    const { id_token } = (await signedIn()).body
    expect(claimsOf(id_token).iss).toBe(metadata.issuer)
    const { keys } = (await ask(metadata.jwks_uri)).body
    const [head, body, signature] = id_token.split('.')
    const key = keys.find((k: any) => k.kid === JSON.parse(Buffer.from(head, 'base64url').toString()).kid)
    expect(verify('sha256', Buffer.from(`${head}.${body}`), createPublicKey({ key: key as JsonWebKey, format: 'jwk' }), Buffer.from(signature, 'base64url'))).toBe(true)
  })

  it('gives no refresh token without offline_access', async () => {
    expect((await signedIn({ scope: 'Mail.Read' })).body.refresh_token).toBeUndefined()
  })

  it('goes back with the reason when a person says no, is asked silently, is from outside, or an administrator is needed', async () => {
    const back = async (fields: Record<string, string>) => {
      const q = sentTo(await authorize(fields))
      return [q.get('error'), /AADSTS(\d+)/.exec(q.get('error_description') ?? '')?.[1], q.get('state'), q.get('code')]
    }
    expect(await back({ as: '' })).toEqual(['access_denied', '65004', 's1', null])
    expect(await back({ prompt: 'none' })).toEqual(['login_required', '50058', 's1', null])
    expect(await back({ as: 'otto' })).toEqual(['access_denied', '50020', 's1', null])
    expect(await back({ scope: 'Place.Read.All' })).toEqual(['access_denied', '90094', 's1', null])
    expect(await back({ scope: 'Mail.Nothing' })).toEqual(['invalid_scope', '70011', 's1', null])
    expect(await back({ scope: 'Mail.Read https://fabrikam.sharepoint.com/.default' })).toEqual(['invalid_scope', '70011', 's1', null])
    expect(await back({ scope: 'https://fabrikam.sharepoint.com/AllSites.FullControl' })).toEqual(['access_denied', '90094', 's1', null])
    expect(await back({ scope: 'https://fabrikam.sharepoint.com/Sites.Selected' })).toEqual(['invalid_scope', '70011', 's1', null])
    expect(await back({ response_type: 'id_token' })).toEqual(['unsupported_response_type', '700054', 's1', null])
    // An administrator can agree, and then everybody may
    expect((await back({ scope: 'Place.Read.All', as: 'adam' }))[3]).toBeString()
    await apps.do('microsoft', 'app', { agreed_for_everybody: ['Place.Read.All'] })
    expect((await back({ scope: 'Place.Read.All' }))[3]).toBeString()
    await apps.do('microsoft', 'guest', { person: 'otto' })
    expect((await back({ as: 'otto' }))[3]).toBeString()
  })

  it('sends nobody to a wrong address, and says why on its own page', async () => {
    for (const [fields, tenant, number] of [[{ redirect_uri: 'https://elsewhere.example.test/x' }, tenantId, '50011'], [{ client_id: 'nobody' }, tenantId, '700016'], [{}, 'common', '50194'], [{}, 'nowhere.test', '90002'], [{}, DEV_ENTRA.otherTenantId, '700016']] as const) {
      const got = await authorize(fields as Record<string, string>, tenant)
      expect([got.status, got.headers.get('location')]).toEqual([400, null])
      expect(got.text).toContain(`AADSTS${number}`)
    }
  })

  it('a code counts once, for a minute, with its address and its verifier', async () => {
    const proof = pkce()
    const start = async () => sentTo(await authorize({ code_challenge: proof.challenge, code_challenge_method: 'S256' })).get('code')!
    const redeem = (value: string, more: Record<string, string> = {}) => token({ grant_type: 'authorization_code', code: value, redirect_uri: BACK, code_verifier: proof.verifier, ...more })
    const first = await start()
    const given = await redeem(first)
    expect(given.status).toBe(200)
    const again = await redeem(first)
    expect([again.status, again.body.error, code(again)]).toEqual([400, 'invalid_grant', 54005])
    // "or use an existing refresh token": what was given stays
    expect((await token({ grant_type: 'refresh_token', refresh_token: given.body.refresh_token })).status).toBe(200)
    expect(code(await redeem(await start(), { code_verifier: pkce().verifier }))).toBe(501481)
    expect(code(await redeem(await start(), { redirect_uri: 'http://127.0.0.1:9999/other' }))).toBe(50011)
    expect(code(await redeem('made-up'))).toBe(9002313)
    const late = await start()
    await apps.forward(61_000)
    expect(code(await redeem(late))).toBe(70008)
  })
})

describe('two interfaces in one agreement', () => {
  const BOTH = 'offline_access Mail.Read https://fabrikam.sharepoint.com/AllSites.Manage'
  const POINT = 'https://fabrikam.sharepoint.com/.default'

  it('are agreed to on one page, and each gets a token of its own', async () => {
    const proof = pkce()
    const back = sentTo(await authorize({ scope: BOTH, code_challenge: proof.challenge, code_challenge_method: 'S256' }))
    const redeem = (scope: string) => token({ grant_type: 'authorization_code', code: back.get('code')!, redirect_uri: BACK, code_verifier: proof.verifier, scope })
    const first = (await redeem('offline_access Mail.Read')).body
    expect(claimsOf(first.access_token)).toMatchObject({ aud: 'https://graph.microsoft.com', scp: 'Mail.Read' })
    const { refresh_token } = first
    const there = (await token({ grant_type: 'refresh_token', refresh_token, scope: `offline_access ${POINT}` })).body
    expect(claimsOf(there.access_token)).toMatchObject({ aud: 'https://fabrikam.sharepoint.com', scp: 'AllSites.Manage' })
    expect(there.scope).toBe('https://fabrikam.sharepoint.com/AllSites.Manage')
    // what the other interface gave leads back to the first one
    const again = (await token({ grant_type: 'refresh_token', refresh_token: there.refresh_token, scope: 'offline_access Mail.Read' })).body
    expect(claimsOf(again.access_token)).toMatchObject({ aud: 'https://graph.microsoft.com', scp: 'Mail.Read' })
  })

  it('are never in one token, and the one nobody agreed to gets none', async () => {
    const { refresh_token } = (await signedIn({ scope: 'offline_access Mail.Read' })).body
    expect(code(await token({ grant_type: 'refresh_token', refresh_token, scope: BOTH }))).toBe(28000)
    expect(code(await token({ grant_type: 'refresh_token', refresh_token, scope: POINT }))).toBe(65001)
    expect(code(await token({ grant_type: 'refresh_token', refresh_token, scope: 'https://fabrikam.sharepoint.com/AllSites.Read' }))).toBe(65001)
  })
})

describe('a refresh token', () => {
  it('gives new tokens, and the old one stays', async () => {
    const { refresh_token } = (await signedIn()).body
    const [one, two] = [await token({ grant_type: 'refresh_token', refresh_token }), await token({ grant_type: 'refresh_token', refresh_token })]
    expect([one.status, two.status]).toEqual([200, 200])
    expect(one.body.refresh_token).not.toBe(refresh_token)
    expect((await graph('/me', one.body.access_token)).status).toBe(403)
  })

  it('ends when the person takes back what they agreed to, has a new password, or does nothing for 90 days', async () => {
    const { refresh_token } = (await signedIn()).body
    await apps.do('microsoft', 'take_back', { person: 'mia' })
    const gone = await token({ grant_type: 'refresh_token', refresh_token })
    expect([gone.body.error, code(gone), gone.body.suberror]).toEqual(['invalid_grant', 65001, 'consent_required'])
    const second = (await signedIn()).body.refresh_token
    expect(await apps.do('microsoft', 'new_password', { person: 'mia' })).toEqual({ ended: 2 })
    expect(code(await token({ grant_type: 'refresh_token', refresh_token: second }))).toBe(50173)
    const third = (await signedIn()).body.refresh_token
    await apps.forward(91 * 86_400_000)
    expect(code(await token({ grant_type: 'refresh_token', refresh_token: third }))).toBe(700082)
  })

  it('gives no more than the person agreed to, and nothing to another app', async () => {
    const { refresh_token } = (await signedIn()).body
    expect(code(await token({ grant_type: 'refresh_token', refresh_token, scope: 'Mail.Send' }))).toBe(65001)
    expect(code(await token({ grant_type: 'refresh_token', refresh_token }, bot))).toBe(9002313)
  })
})

describe('an app in its own name', () => {
  const own = (fields: Record<string, string> = {}, app: Parameters<typeof token>[1] = connections, tenant?: string) => token({ grant_type: 'client_credentials', scope: 'https://graph.microsoft.com/.default', ...fields }, app, tenant)

  it('gets what the administrator gave it, with the tenant as id or as domain, and with its secret in the header too', async () => {
    const got = await own()
    expect(got.body).toMatchObject({ token_type: 'Bearer', expires_in: 3599, ext_expires_in: 3599 })
    expect(got.body.refresh_token).toBeUndefined()
    expect(claimsOf(got.body.access_token)).toMatchObject({ idtyp: 'app', roles: expect.arrayContaining(['Mail.Send']), appidacr: '1' })
    expect((await own({}, connections, 'fabrikam.test')).status).toBe(200)
    expect((await ask(`${login()}/oauth2/v2.0/token`, 'POST', form({ grant_type: 'client_credentials', scope: 'https://graph.microsoft.com/.default' }), basic(connections.clientId, connections.clientSecret))).status).toBe(200)
    await apps.do('microsoft', 'app', { application_permissions: ['Mail.Read'] })
    expect(claimsOf((await own()).body.access_token).roles).toEqual(['Mail.Read'])
  })

  it('is refused with the number that the document gives', async () => {
    const refused = async (got: Promise<Got>) => {
      const answer = await got
      return [answer.status, answer.body.error, code(answer)]
    }
    expect(await refused(own({}, { ...connections, clientSecret: 'wrong' }))).toEqual([401, 'invalid_client', 7000215])
    expect(await refused(token({ grant_type: 'client_credentials', scope: 'https://graph.microsoft.com/.default', client_id: connections.clientId }, null))).toEqual([401, 'invalid_client', 7000218])
    expect(await refused(own({}, { ...connections, clientId: '00000000-0000-4000-a000-000000000000' }))).toEqual([400, 'unauthorized_client', 700016])
    expect(await refused(own({ scope: 'https://graph.microsoft.com/Mail.Read' }))).toEqual([400, 'invalid_scope', 70011])
    expect(await refused(own({ scope: 'https://elsewhere.example.test/.default' }))).toEqual([400, 'invalid_resource', 500011])
    expect(await refused(own({ scope: '' }))).toEqual([400, 'invalid_request', 900144])
    expect(await refused(own({ resource: 'https://graph.microsoft.com' }))).toEqual([400, 'invalid_request', 901002])
    expect(await refused(own({}, connections, 'common'))).toEqual([400, 'invalid_request', 50194])
    expect(await refused(own({}, connections, 'nowhere.test'))).toEqual([400, 'invalid_request', 90002])
    expect(await refused(own({ grant_type: 'password' }))).toEqual([400, 'unsupported_grant_type', 70003])
    expect(await refused(ask(`${login()}/oauth2/v2.0/token`, 'POST', { grant_type: 'client_credentials' }))).toEqual([400, 'invalid_request', 900144])
    expect(await refused(ask(`${login()}/oauth2/v2.0/token`))).toEqual([405, 'invalid_request', 900561])
    await apps.do('microsoft', 'app', { secret_ended: true })
    const ended = await own()
    expect([ended.status, code(ended)]).toEqual([401, 7000222])
    expect(ended.body.error_description).toMatch(/^AADSTS7000222: .*\r\nTrace ID: .+\r\nCorrelation ID: .+\r\nTimestamp: \d{4}-\d\d-\d\d \d\d:\d\d:\d\dZ$/s)
  })

  it('proves itself with a certificate', async () => {
    const [mine, other] = [madeUpCertificate(), madeUpCertificate()]
    const at = (certificate: typeof mine, now = Date.now()) => own({ client_id: connections.clientId, ...signedInWith(certificate, connections.clientId, tenantId, now) }, null)
    expect(code(await at(mine))).toBe(700027)
    await apps.do('microsoft', 'certificate', { pem: mine.certificate })
    const got = await at(mine)
    expect(got.status).toBe(200)
    expect(claimsOf(got.body.access_token).appidacr).toBe('2')
    expect(code(await at(other))).toBe(700027)
    expect(code(await at(mine, Date.now() - 3_600_000))).toBe(50013)
    const { client_assertion_type, client_assertion } = signedInWith(mine, connections.clientId, tenantId, Date.now())
    const [head, body] = client_assertion!.split('.')
    expect(code(await own({ client_id: connections.clientId, client_assertion_type: client_assertion_type!, client_assertion: `${head}.${body}.${'A'.repeat(342)}` }, null))).toBe(700027)
    // The statement of another app, and one for another tenant
    expect(code(await own({ client_id: connections.clientId, ...signedInWith(mine, bot.clientId, tenantId, Date.now()) }, null))).toBe(50012)
    expect(code(await own({ client_id: connections.clientId, ...signedInWith(mine, connections.clientId, DEV_ENTRA.otherTenantId, Date.now()) }, null))).toBe(50012)
    await expect(apps.do('microsoft', 'certificate', { pem: '-----BEGIN PRIVATE KEY-----' })).rejects.toThrow('the private key stays with the app')
  })
})

describe('Microsoft Graph asks who calls', () => {
  const own = async () => (await token({ grant_type: 'client_credentials', scope: 'https://graph.microsoft.com/.default' })).body.access_token as string

  it('gives the person who is signed in, and the people of the company', async () => {
    const access = (await signedIn({ scope: 'User.Read' })).body.access_token
    expect((await graph('/me', access)).body).toMatchObject({ displayName: 'Mia Member', mail: 'member@acme.test', userPrincipalName: 'member@acme.test' })
    expect((await graph('/me?$select=mail', access)).body).toEqual({ '@odata.context': expect.any(String), id: expect.any(String), mail: 'member@acme.test' })
    const seen = await graph('/users/owner@acme.test', access)
    expect([seen.status, seen.body.error.code]).toEqual([403, 'Authorization_RequestDenied'])
    const all = await graph('/users?$filter=startswith(displayName,\'Ol\') or mail eq \'member@acme.test\'&$count=true', await own())
    expect(all.body['@odata.count']).toBe(2)
    expect(all.body.value.map((u: any) => u.displayName)).toEqual(['Olivia Owner', 'Mia Member'])
  })

  it('refuses a missing, a wrong, an ended and a foreign token', async () => {
    const refused = async (got: Promise<Got>) => {
      const answer = await got
      return [answer.status, answer.body.error.code]
    }
    expect(await refused(ask(`${apps.at('graph.microsoft.com')}/v1.0/me`))).toEqual([401, 'InvalidAuthenticationToken'])
    expect(await refused(graph('/me', 'made-up'))).toEqual([401, 'InvalidAuthenticationToken'])
    const forFiles = (await token({ grant_type: 'client_credentials', scope: 'https://fabrikam.sharepoint.com/.default' })).body.access_token
    expect(await refused(graph('/users', forFiles))).toEqual([401, 'InvalidAuthenticationToken'])
    const access = await own()
    expect(await refused(graph('/me', access))).toEqual([400, 'BadRequest'])
    expect(await refused(graph('/users/nobody@fabrikam.test', access))).toEqual([404, 'Request_ResourceNotFound'])
    expect(await refused(graph('/nothing', access))).toEqual([400, 'BadRequest'])
    expect(await refused(graph('/users?$filter=mail like \'x\'', access))).toEqual([400, 'BadRequest'])
    expect(await refused(ask(`${apps.at('graph.microsoft.com')}/v1.0/users`, 'DELETE', undefined, bearer(access)))).toEqual([405, 'Request_BadRequest'])
    await apps.do('microsoft', 'lifetime', { seconds: 60 })
    const short = await own()
    await apps.forward(61_000)
    expect(await refused(graph('/users', short))).toEqual([401, 'InvalidAuthenticationToken'])
  })

  it('goes from page to page, and takes several calls in one', async () => {
    const access = await own()
    apps.fault({ fault: 'small_pages', service: 'microsoft', path: '/users', size: 4, times: 10 })
    const names: string[] = []
    for (let next: string | undefined = `${apps.at('graph.microsoft.com')}/v1.0/users?$select=displayName`; next;) {
      const got: Got = await ask(next, 'GET', undefined, bearer(access))
      names.push(...got.body.value.map((u: any) => u.displayName))
      next = got.body['@odata.nextLink']
    }
    expect(new Set(names).size).toBe(names.length)
    expect(names).toContain('Service Desk')
    expect(names).not.toContain('Otto Outside')
    const several = await ask(`${apps.at('graph.microsoft.com')}/v1.0/$batch`, 'POST', { requests: [{ id: '1', method: 'GET', url: '/users/member@acme.test' }, { id: '2', method: 'GET', url: '/users/nobody' }, { id: '3', dependsOn: ['2'], method: 'GET', url: '/users' }] }, bearer(access))
    expect(several.body.responses.map((r: any) => [r.id, r.status])).toEqual([['1', 200], ['2', 404], ['3', 424]])
    const many = await ask(`${apps.at('graph.microsoft.com')}/v1.0/$batch`, 'POST', { requests: Array.from({ length: 21 }, (_, i) => ({ id: String(i), method: 'GET', url: '/users' })) }, bearer(access))
    expect(many.status).toBe(400)
  })

  it('fails in its own words when a test orders it', async () => {
    const access = await own()
    apps.fault({ fault: 'limit_429', service: 'microsoft', path: 'graph', retry_after: 120 })
    const busy = await graph('/users', access)
    expect([busy.status, busy.headers.get('retry-after'), busy.body.error.code]).toEqual([429, '120', 'TooManyRequests'])
    apps.fault({ fault: 'error_500', service: 'microsoft', path: 'graph' })
    expect((await graph('/users', access)).status).toBe(500)
    apps.fault({ fault: 'token_ended', service: 'microsoft', path: 'graph' })
    expect((await graph('/users', access)).status).toBe(401)
    expect((await graph('/users', access)).status).toBe(401)
    apps.fault({ fault: 'error_500', service: 'microsoft', path: '/token' })
    expect((await token({ grant_type: 'client_credentials', scope: 'https://graph.microsoft.com/.default' })).body.error).toBe('server_error')
  })
})

describe('a bot asks in the name of the person who wrote to it', () => {
  type App = { clientId: string; clientSecret: string }
  const USE = 'urn:ietf:params:oauth:grant-type:jwt-bearer'
  const ours = `api://botid-${bot.clientId}`
  const written = async (scope = `${ours}/access_as_user`) => {
    const back = sentTo(await authorize({ client_id: bot.clientId, scope }))
    return (await token({ grant_type: 'authorization_code', code: back.get('code')!, redirect_uri: BACK }, bot)).body.access_token as string
  }
  const swap = (fields: Record<string, string>, app: App = bot) => token({ grant_type: USE, requested_token_use: 'on_behalf_of', scope: 'https://graph.microsoft.com/User.Read', ...fields }, app)

  beforeEach(() => apps.do('microsoft', 'app', { app: 'bot', agreed_for_everybody: ['User.Read'] }))

  it('and gets a token of the person for Microsoft Graph', async () => {
    const got = await swap({ assertion: await written() })
    expect(got.status).toBe(200)
    expect((await graph('/me', got.body.access_token)).body.mail).toBe('member@acme.test')
  })

  it('and is refused with a wrong token, for another app, and for what nobody agreed to', async () => {
    const assertion = await written()
    const row = (what: string, fields: Record<string, string>, number: number, app: App = bot): Wrong => [what, () => swap(fields, app), 400, `AADSTS${number}: `]
    const graphs = (await signedIn({ scope: 'User.Read' })).body.access_token
    expect(await notRefused([
      row('no token of the person', {}, 900144),
      row('no word that it is for somebody', { assertion, requested_token_use: '' }, 900144),
      row('no scope', { assertion, scope: '' }, 900144),
      row('a token that is made up', { assertion: 'made-up' }, 50013),
      row('a token for Microsoft Graph', { assertion: graphs }, 50013),
      row('another app with the token of the bot', { assertion }, 50013, connections),
      row('what nobody agreed to', { assertion, scope: 'https://graph.microsoft.com/Mail.Read' }, 65001),
    ])).toEqual([])
    await apps.do('microsoft', 'expire_tokens')
    expect(await notRefused([row('a token that ended', { assertion }, 500133)])).toEqual([])
  })
})

describe('what is wrong in a call', () => {
  it('is named by the sign-in', async () => {
    const page = (what: string, fields: Record<string, string>, says: string): Wrong => [what, () => authorize(fields), 400, says]
    const back = (what: string, fields: Record<string, string>, says: string): Wrong => [what, async () => {
      const got = await authorize(fields)
      return { ...got, text: `${sentTo(got).get('error')} ${sentTo(got).get('error_description')}` }
    }, 302, says]
    const row = (what: string, fields: Record<string, string>, says: string, status = 400, app: typeof connections | null = connections): Wrong => [what, () => token(fields, app), status, says]
    const code = { grant_type: 'authorization_code', code: 'x', redirect_uri: BACK }
    const type = 'urn:ietf:params:oauth:client-assertion-type:jwt-bearer'
    const own = { grant_type: 'client_credentials', scope: 'https://graph.microsoft.com/.default', client_id: connections.clientId }
    expect(await notRefused([
      page('without an app', { client_id: '' }, "'client_id'"),
      back('an answer in a form', { response_mode: 'form_post' }, 'AADSTS70007'),
      back('a challenge that is none', { code_challenge: 'x', code_challenge_method: 'S256' }, 'AADSTS90023'),
      back('a right to our bot that it does not have', { scope: `api://botid-${DEV_ENTRA.bot.clientId}/nothing` }, 'AADSTS70011'),
      back('without a scope', { scope: '' }, "'scope'"),
      back('a right that no person has', { scope: 'Mail.ReadBasic.All' }, 'AADSTS70011'),
      back('all, and one more', { scope: 'https://graph.microsoft.com/.default Mail.Read' }, "can't be combined"),
      row('without a kind', {}, "'grant_type'"),
      row('without the app', { ...own, client_id: '' }, "'client_id'", 400, null),
      row('without a code', { ...code, code: '' }, "'code'"),
      row('without the address', { ...code, redirect_uri: '' }, "'redirect_uri'"),
      row('without the token for later', { grant_type: 'refresh_token' }, "'refresh_token'"),
      row('a statement without its kind', { ...own, client_assertion: 'x.y.z' }, "'client_assertion_type'", 400, null),
      row('a statement that is none', { ...own, client_assertion: 'x', client_assertion_type: type }, 'malformed', 401, null),
    ])).toEqual([])
  })

  it('is named by Microsoft Graph', async () => {
    const access = (await token({ grant_type: 'client_credentials', scope: 'https://graph.microsoft.com/.default' })).body.access_token
    const at = apps.at('graph.microsoft.com')
    const send = (path: string, body: unknown, headers = {}) => ask(`${at}/v1.0${path}`, 'POST', body, { ...bearer(access), ...headers })
    const row = (what: string, call: () => Promise<Got>, says: string, status = 400): Wrong => [what, call, status, says]
    await apps.do('microsoft', 'lifetime', { seconds: 60 })
    const short = (await token({ grant_type: 'client_credentials', scope: 'https://graph.microsoft.com/.default' })).body.access_token
    await apps.forward(61_000)
    expect(await notRefused([
      row('no token', () => ask(`${at}/v1.0/users`), 'Access token is empty', 401),
      row('a token that ended', () => graph('/users', short), 'the token is expired', 401),
      row('another version', () => ask(`${at}/beta/users`, 'GET', undefined, bearer(access)), 'Invalid version: beta'),
      row('a list as the body', () => send('/users/member@acme.test/events', '[]', { 'content-type': 'application/json' }), 'Unable to read JSON'),
      row('several calls that are none', () => send('/$batch', { request: [] }), 'A batch is a POST'),
      row('a call without an address in several', () => send('/$batch', { requests: [{ id: '1', method: 'GET' }] }), 'has an id, a method and'),
      row('somebody from outside', () => graph('/users/otto@northwind.test', access), 'does not exist', 404),
    ])).toEqual([])
  })
})
