/**
 * Yardly lets in who signs as the documents say, and nobody else. What is right is signed here with libraries that others wrote (`jose`, and
 * the signer of the SDK of AWS), so that the checks of Yardly are not only right for the product that is tested against them.
 */
import { afterAll, beforeAll, describe, expect, it, setDefaultTimeout } from 'bun:test'
import { createHash, createHmac, createPrivateKey, randomUUID, X509Certificate } from 'node:crypto'
import { importPKCS8, SignJWT } from 'jose'
import { SignatureV4 } from '@smithy/signature-v4'
import { startFakeBusiness, YARDLY_SIGN_INS, yardlyKeys, type FakeBusiness } from '../fake-business.ts'

setDefaultTimeout(30_000)
let business: FakeBusiness
let clock = Date.now
beforeAll(async () => {
  business = await startFakeBusiness({ port: 0, tlsPort: 0, now: () => new Date(clock()) })
})
afterAll(async () => business.stop())
const at = (ms: number): void => {
  clock = () => Date.now() + ms
}

const url = (path: string) => business.urls.yardly + path
/** The signer of the SDK takes the hash from outside. The one of Node.js, with a key or without. */
class Sha256 {
  private readonly hash: ReturnType<typeof createHash> | ReturnType<typeof createHmac>
  constructor(key?: string | Uint8Array) { this.hash = key === undefined ? createHash('sha256') : createHmac('sha256', key) }
  update(bytes: string | Uint8Array): void { this.hash.update(bytes) }
  async digest(): Promise<Uint8Array> { return this.hash.digest() }
}
const overTls = (path: string) => `${business.tlsUrl}/yardly${path}`
const shown = (certificate = yardlyKeys().client) => ({ tls: { ca: yardlyKeys().ca, cert: certificate.certificate, key: certificate.key } }) as RequestInit
async function ask(address: string, init: RequestInit = {}): Promise<[status: number, text: string]> {
  try {
    const response = await fetch(address, init)
    return [response.status, await response.text()]
  } finally {
    at(0)
  }
}
const READ = '/deliveries/D-4701'
const isIn = [200, expect.stringContaining('<Id>D-4701</Id>')]
const isOut = (why: string) => [401, expect.stringContaining(why)]

type Alg = 'RS256' | 'PS256' | 'ES256'
interface Made { alg?: Alg; kid?: string | null; head?: Record<string, unknown>; aud?: string; iss?: string; sub?: string; jti?: string | null; seconds?: number; pem?: string; from?: number }
async function token({ alg = 'RS256', kid, head, aud = YARDLY_SIGN_INS.token.audience, iss = YARDLY_SIGN_INS.token.issuer, sub = iss, jti = randomUUID(), seconds = 300, pem, from = Math.floor(Date.now() / 1000) }: Made = {}): Promise<string> {
  const { rsa, ec } = yardlyKeys().signing
  const own = alg === 'ES256' ? ec : rsa
  const unsigned = new SignJWT({}).setProtectedHeader({ alg, ...(kid !== null && { kid: kid ?? own.id }), ...head }).setIssuer(iss).setSubject(sub).setAudience(aud).setIssuedAt(from).setExpirationTime(from + seconds)
  return (jti === null ? unsigned : unsigned.setJti(jti)).sign(await importPKCS8(pem ?? own.pem, alg))
}
const bearer = (value: string, more: RequestInit = {}) => ({ ...more, headers: { authorization: `Bearer ${value}` } })

describe('a signed token', () => {
  it.each(['RS256', 'PS256', 'ES256'] as const)('of %s is good once', async alg => {
    const one = bearer(await token({ alg }))
    expect(await ask(url(READ), one)).toEqual(isIn)
    expect(await ask(url(READ), one)).toEqual(isOut('its number was used before'))
  })
  it('names its key by the certificate too', async () => {
    const { raw } = new X509Certificate(yardlyKeys().client.certificate)
    for (const head of [{ x5t: createHash('sha1').update(raw).digest('base64url') }, { 'x5t#S256': createHash('sha256').update(raw).digest('base64url') }, { x5c: [raw.toString('base64')] }]) expect(await ask(url(READ), bearer(await token({ kid: null, head })))).toEqual(isIn)
  })
  it.each<[string, Made, string]>([
    ['another audience', { aud: 'https://yardly.example/' }, '(aud)'],
    ['another sender', { iss: 'somebody' }, '(iss)'],
    ['no number', { jti: null }, '(jti)'],
    ['one that holds an hour', { seconds: 3600 }, 'longer than 600 seconds'],
    ['a key that nobody knows', { kid: 'other' }, 'knows its key'],
    ['a key that signs in another way', { alg: 'ES256', kid: 'yardly-rsa-1' }, 'does not belong to its key'],
    ['another key under the same name', { pem: yardlyKeys().server.key }, 'its signature is wrong'],
    ['one of ten minutes ago', { from: Math.floor(Date.now() / 1000) - 600 }, 'it is over: look at the clock'],
    ['one of in five minutes', { from: Math.floor(Date.now() / 1000) + 300 }, 'does not hold yet: look at the clock'],
  ])('refuses %s', async (_, made, why) => {
    expect(await ask(url(READ), bearer(await token(made)))).toEqual(isOut(why))
  })
  it('refuses a token without a signature, and what is no token', async () => {
    const [, body] = (await token()).split('.')
    const none = Buffer.from('{"alg":"none","kid":"yardly-rsa-1"}').toString('base64url')
    for (const wrong of [`${none}.${body}.`, `${none}.${body}.AA`, 'a.b.c', 'word']) expect((await ask(url(READ), bearer(wrong)))[0]).toBe(401)
  })
  it('takes a clock that is a minute wrong, and not one of five', async () => {
    const made = await Promise.all([token(), token(), token()])
    at(-55_000)
    expect(await ask(url(READ), bearer(made[0]!))).toEqual(isIn)
    at(-5 * 60_000)
    expect(await ask(url(READ), bearer(made[1]!))).toEqual(isOut('look at the clock'))
    at(10 * 60_000)
    expect(await ask(url(READ), bearer(made[2]!))).toEqual(isOut('look at the clock'))
  })
})

describe('the service for access tokens', () => {
  const { clientId, tokenPath, account } = YARDLY_SIGN_INS.oauth
  const form = (fields: Record<string, string>): RequestInit => ({ method: 'POST', body: new URLSearchParams(fields) })
  const assertion = (more: Made = {}, aud = url(tokenPath)) => token({ iss: clientId, aud, ...more })
  const TYPE = 'urn:ietf:params:oauth:client-assertion-type:jwt-bearer'
  const accessOf = ([status, text]: [number, string]): string => {
    expect([status, text]).toEqual([200, expect.stringContaining('"token_type":"Bearer","expires_in":300')])
    return (JSON.parse(text) as { access_token: string }).access_token
  }
  it('gives one to a client that signs, and it ends', async () => {
    const access = accessOf(await ask(url(tokenPath), form({ grant_type: 'client_credentials', client_assertion_type: TYPE, client_assertion: await assertion() })))
    for (let i = 0; i < 2; i++) expect(await ask(url(READ), bearer(access))).toEqual(isIn)
    at(301_000)
    expect(await ask(url(READ), bearer(access))).toEqual(isOut('the access is over'))
  })
  it('gives one for an account that a signed token names', async () => {
    const grant = 'urn:ietf:params:oauth:grant-type:jwt-bearer'
    expect(await ask(url(READ), bearer(accessOf(await ask(url(tokenPath), form({ grant_type: grant, assertion: await assertion({ sub: account }) })))))).toEqual(isIn)
    expect(await ask(url(tokenPath), form({ grant_type: grant, assertion: await assertion() }))).toEqual([400, expect.stringContaining('names another account')])
    expect(await ask(url(tokenPath), form({ grant_type: grant, assertion: await assertion({ sub: account }, YARDLY_SIGN_INS.token.audience) }))).toEqual([400, expect.stringContaining('(aud)')])
  })
  it('gives one to a certificate, and only that line may use it', async () => {
    const fields = { grant_type: 'client_credentials', client_id: clientId }
    const access = accessOf(await ask(overTls(tokenPath), { ...form(fields), ...shown() }))
    expect(await ask(overTls(READ), bearer(access, shown()))).toEqual(isIn)
    expect(await ask(url(READ), bearer(access))).toEqual(isOut('belongs to another certificate'))
    const day = 86_400_000
    const other = yardlyKeys().issue('another', { from: new Date(Date.now() - day), until: new Date(Date.now() + day) })
    expect(await ask(overTls(READ), bearer(access, shown(other)))).toEqual(isOut('belongs to another certificate'))
    expect(await ask(url(tokenPath), form(fields))).toEqual([401, expect.stringContaining('invalid_client')])
  })
  it('refuses the rest', async () => {
    const wrong = async (fields: Record<string, string>) => (await ask(url(tokenPath), form({ grant_type: 'client_credentials', client_assertion_type: TYPE, ...fields })))[0]
    expect(await wrong({ client_assertion: await assertion({}, YARDLY_SIGN_INS.token.audience) })).toBe(401)
    expect(await wrong({ client_assertion: await assertion({ sub: 'somebody' }) })).toBe(401)
    expect(await wrong({ client_assertion: await assertion(), client_assertion_type: 'jwt' })).toBe(401)
    expect(await wrong({ client_assertion: await assertion(), grant_type: 'password' })).toBe(400)
    const twice = await assertion()
    expect([await wrong({ client_assertion: twice }), await wrong({ client_assertion: twice })]).toEqual([200, 401])
    expect((await ask(url(tokenPath)))[0]).toBe(400)
  })
})

describe('the signature of AWS', () => {
  // what stands in front of a service of AWS says 403 and never 401
  const isOut = (why: string) => [403, expect.stringContaining(why)]
  const { service, region, accessKeyId, secretAccessKey, role, externalId, stsPath } = YARDLY_SIGN_INS.aws
  interface Asked { path: string; method?: string; body?: string; type?: string; service?: string; region?: string; keys?: { accessKeyId: string; secretAccessKey: string; sessionToken?: string }; when?: Date }
  async function signed({ path, method = 'GET', body, type, service: forService = service, region: inRegion = region, keys = { accessKeyId, secretAccessKey }, when }: Asked): Promise<[string, RequestInit & { headers: Record<string, string> }]> {
    const address = new URL(url(path))
    const query: Record<string, string[]> = {}
    for (const [name, value] of address.searchParams) (query[name] ??= []).push(value)
    const signer = new SignatureV4({ service: forService, region: inRegion, credentials: keys, sha256: Sha256 as never })
    const made = await signer.sign({ method, protocol: 'http:', hostname: address.hostname, port: Number(address.port), path: address.pathname, query, headers: { host: address.host, ...(type && { 'content-type': type }) }, ...(body !== undefined && { body }) }, { signingDate: when })
    return [address.href, { method, headers: made.headers, ...(body !== undefined && { body }) }]
  }
  it('lets a call in that the SDK has signed', async () => {
    expect(await ask(...(await signed({ path: READ })))).toEqual(isIn)
    expect((await ask(...(await signed({ path: '/export/prices.csv?day=2027-03-01&b=x%20y&a=%C3%BC&a=1' }))))[0]).toBe(200)
    expect((await ask(...(await signed({ path: `${READ}/note`, method: 'PUT', type: 'text/xml', body: '<Note xmlns="http://freight.example/2009"><Text>Grüße</Text></Note>' }))))[0]).toBe(200)
  })
  it('takes the address of the system itself as it was signed: with a slash behind it, it is another one', async () => {
    // 404: the signature is right, and nothing stands there
    for (const path of ['', '/']) expect((await ask(...(await signed({ path }))))[0]).toBe(404)
    const [address, init] = await signed({ path: '' })
    expect(await ask(`${address}/`, init)).toEqual(isOut('its signature is wrong'))
  })
  it.each<[string, Partial<Asked>, string]>([
    ['another secret', { keys: { accessKeyId, secretAccessKey: 'other' } }, 'its signature is wrong'],
    ['a key that nobody knows', { keys: { accessKeyId: 'OTHER', secretAccessKey } }, 'The security token included in the request is invalid.'],
    ['another region', { region: 'us-east-1' }, 'signed for execute-api in us-east-1'],
    ['another service', { service: 's3' }, 'signed for s3'],
    ['one of two minutes ago', { when: new Date(Date.now() - 120_000) }, 'look at the clock'],
  ])('refuses %s', async (_, more, why) => {
    expect(await ask(...(await signed({ path: READ, ...more })))).toEqual(isOut(why))
  })
  it('refuses a call that is not the one that was signed', async () => {
    const [address, init] = await signed({ path: `${READ}/note`, method: 'PUT', type: 'text/xml', body: '<Note/>' })
    expect(await ask(address, { ...init, body: '<Note />' })).toEqual(isOut('its signature is wrong'))
    expect(await ask(`${address}?a=1`, init)).toEqual(isOut('its signature is wrong'))
    expect(await ask(address, { ...init, headers: { ...init.headers, 'content-type': 'application/xml' } })).toEqual(isOut('its signature is wrong'))
  })
  it('gives a role to who may have it, and takes its calls while it lasts', async () => {
    const assume = (id = externalId, forRole: string = role) => signed({ path: stsPath, method: 'POST', service: 'sts', type: 'application/x-www-form-urlencoded', body: new URLSearchParams({ Action: 'AssumeRole', Version: '2011-06-15', RoleArn: forRole, RoleSessionName: 'nexgile', ExternalId: id, DurationSeconds: '900' }).toString() })
    const [status, text] = await ask(...(await assume()))
    expect(status).toBe(200)
    const of = (name: string) => new RegExp(`<${name}>([^<]+)<`).exec(text)?.[1] ?? ''
    const keys = { accessKeyId: of('AccessKeyId'), secretAccessKey: of('SecretAccessKey'), sessionToken: of('SessionToken') }
    expect(await ask(...(await signed({ path: READ, keys })))).toEqual(isIn)
    expect(await ask(...(await signed({ path: READ, keys: { ...keys, sessionToken: 'other' } })))).toEqual(isOut('another one'))
    const later = await signed({ path: READ, keys, when: new Date(Date.now() + 901_000) })
    at(901_000)
    expect(await ask(...later)).toEqual(isOut('its session is over'))
    expect(await ask(...(await assume('guess')))).toEqual([403, expect.stringContaining('<Code>AccessDenied</Code>')])
    expect(await ask(...(await assume(externalId, `${role}-2`)))).toEqual([403, expect.stringContaining('AccessDenied')])
    expect((await ask(...(await signed({ path: stsPath, method: 'POST', body: 'Action=AssumeRole' }))))[1]).toContain('SignatureDoesNotMatch')
  })
})

describe('a signature over what is sent', () => {
  const { key, keyId } = YARDLY_SIGN_INS.signedBody
  const signed = (path: string, method = 'GET', body = '', more: Partial<{ time: string; number: string; key: string }> = {}): RequestInit & { headers: Record<string, string> } => {
    const { time = String(Math.floor(Date.now() / 1000)), number = randomUUID() } = more
    const signature = createHmac('sha256', more.key ?? key).update(`${time}.${number}.${method}./yardly${path}.${body}`).digest('hex')
    return { method, headers: { 'x-yardly-time': time, 'x-yardly-number': number, 'x-yardly-key': keyId, 'x-yardly-signature': `sha256=${signature}`, ...(body && { 'content-type': 'text/xml' }) }, ...(body && { body }) }
  }
  it('is good once, for this call alone', async () => {
    const one = signed(READ)
    expect(await ask(url(READ), one)).toEqual(isIn)
    expect(await ask(url(READ), one)).toEqual(isOut('used before'))
    expect((await ask(url('/export/prices.csv?day=2027-03-01'), signed('/export/prices.csv?day=2027-03-01')))[0]).toBe(200)
    expect(await ask(url('/deliveries/D-4702'), signed(READ))).toEqual(isOut('its signature is wrong'))
    const note = signed(`${READ}/note`, 'PUT', '<Note/>')
    expect(await ask(url(`${READ}/note`), { ...note, body: '<Note />' })).toEqual(isOut('its signature is wrong'))
  })
  it('takes the address of the system itself as it was signed: with a slash behind it, it is another one', async () => {
    for (const path of ['', '/']) expect((await ask(url(path), signed(path)))[0]).toBe(404)
    expect(await ask(url('/'), signed(''))).toEqual(isOut('its signature is wrong'))
  })
  it('refuses a wrong key, a wrong clock and no number', async () => {
    expect(await ask(url(READ), signed(READ, 'GET', '', { key: 'other' }))).toEqual(isOut('its signature is wrong'))
    expect(await ask(url(READ), signed(READ, 'GET', '', { time: String(Math.floor(Date.now() / 1000) - 300) }))).toEqual(isOut('look at the clock'))
    expect(await ask(url(READ), signed(READ, 'GET', '', { number: '' }))).toEqual(isOut('it has no number'))
    const other = signed(READ)
    expect(await ask(url(READ), { headers: { ...other.headers, 'x-yardly-key': 'partner-18' } })).toEqual(isOut('knows its key'))
  })
})

describe('a name and password in the message', () => {
  const [SECURITY, UTILITY, PROFILE] = ['wssecurity-secext-1.0.xsd', 'wssecurity-utility-1.0.xsd', 'username-token-profile-1.0#'].map(name => `http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-${name}`)
  const { user, password } = YARDLY_SIGN_INS.soap
  interface Said { user?: string; password?: string; created?: string; nonce?: Buffer; as?: 'PasswordDigest' | 'PasswordText'; plain?: string }
  function head({ user: name = user, password: word = password, created = new Date().toISOString(), nonce = Buffer.from(randomUUID()), as = 'PasswordDigest' }: Said = {}): string {
    const said = as === 'PasswordText' ? word : createHash('sha1').update(nonce).update(created).update(word).digest('base64')
    return `<w:Security xmlns:w="${SECURITY}" xmlns:u="${UTILITY}" s:mustUnderstand="1"><w:UsernameToken><w:Username>${name}</w:Username><w:Password Type="${PROFILE}${as}">${said}</w:Password><w:Nonce EncodingType="http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-soap-message-security-1.0#Base64Binary">${nonce.toString('base64')}</w:Nonce><u:Created>${created}</u:Created></w:UsernameToken></w:Security>`
  }
  const read = (header: string, more: Record<string, string> = {}): RequestInit => ({ method: 'POST', headers: { 'content-type': 'text/xml; charset=utf-8', soapaction: '"http://freight.example/GetDelivery"', ...more }, body: `<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/"><s:Header>${header}</s:Header><s:Body><f:GetDelivery xmlns:f="http://freight.example/2009"><f:Number>D-4701</f:Number></f:GetDelivery></s:Body></s:Envelope>` })
  const DELIVERY = '/services/delivery'
  it.each(['PasswordDigest', 'PasswordText'] as const)('takes a %s once', async as => {
    const one = read(head({ as }))
    expect(await ask(url(DELIVERY), one)).toEqual([200, expect.stringContaining('GetDeliveryResponse')])
    expect(await ask(url(DELIVERY), one)).toEqual([500, expect.stringMatching(/<faultcode>w:FailedAuthentication<.*used before/)])
  })
  it.each<[string, Said, string]>([
    ['another password', { password: 'other' }, 'its password is wrong'],
    ['another name', { user: 'eve' }, 'has this name'],
    ['a message of five minutes ago', { created: new Date(Date.now() - 300_000).toISOString() }, 'look at the clock'],
    ['a time that is none', { created: 'now' }, 'look at the clock'],
    ['a number of a few bytes', { nonce: Buffer.from('abc') }, 'number cannot be read'],
  ])('refuses %s', async (_, said, why) => {
    expect(await ask(url(DELIVERY), read(head(said)))).toEqual([500, expect.stringContaining(why)])
  })
  it('says it in the words of SOAP 1.2 there', async () => {
    const body = `<s:Envelope xmlns:s="http://www.w3.org/2003/05/soap-envelope"><s:Header>${head({ password: 'other' })}</s:Header><s:Body/></s:Envelope>`
    expect(await ask(url('/services/planning'), { method: 'POST', headers: { 'content-type': 'application/soap+xml; action="http://freight.example/MoveDelivery"' }, body })).toEqual([400, expect.stringContaining('<s:Subcode><s:Value>w:FailedAuthentication</s:Value></s:Subcode>')])
  })
  it('asks for a sign-in when the message has none, and for a right one when another is right', async () => {
    expect(await ask(url(DELIVERY), read(''))).toEqual([401, expect.stringContaining('sign')])
    expect((await ask(url(DELIVERY), read(head({ password: 'other' }), { 'x-api-key': 'made-up-yardly-key' })))[0]).toBe(500)
    expect((await ask(url(DELIVERY), read(head(), { authorization: 'Bearer other' })))[0]).toBe(401)
  })
})

describe('a certificate on the line', () => {
  it('is enough, and the calls say so', async () => {
    expect(await ask(overTls(READ), shown())).toEqual(isIn)
    expect(business.calls.at(-1)?.signIn).toBe('certificate')
    expect((await ask(url(READ)))[0]).toBe(401)
  })
  it('names the addresses of the door in what Yardly says about itself', async () => {
    expect((await ask(overTls('/services/delivery?wsdl'), shown()))[1]).toContain(`location="${business.tlsUrl}/yardly/services/delivery"`)
    expect((await ask(url('/services/delivery?wsdl')))[1]).toContain(`location="${business.urls.yardly}/services/delivery"`)
  })
  it('lets nobody in without one, with one that is over, or with the key of another', async () => {
    const day = 86_400_000
    const { ca, client, server } = yardlyKeys()
    const over = yardlyKeys().issue('over', { from: new Date(Date.now() - 2 * day), until: new Date(Date.now() - day) })
    await expect(ask(overTls(READ), { tls: { ca } } as RequestInit)).rejects.toThrow()
    await expect(ask(overTls(READ), shown(over))).rejects.toThrow()
    await expect(ask(overTls(READ), shown({ certificate: client.certificate, key: server.key }))).rejects.toThrow()
    await expect(ask(overTls(READ), { tls: { cert: client.certificate, key: client.key } } as RequestInit)).rejects.toThrow()
  })
  it('does not make up for another sign-in that is wrong', async () => {
    expect((await ask(overTls(READ), { ...shown(), headers: { authorization: 'Basic b3RoZXI6b3RoZXI=' } }))[0]).toBe(401)
    expect((await ask(overTls(READ), bearer('other', shown())))[0]).toBe(401)
  })
  it('may stand behind an older TLS', async () => {
    const old = await startFakeBusiness({ port: 0, tlsPort: 0, tlsVersions: { maxVersion: 'TLSv1.2' } })
    expect((await ask(`${old.tlsUrl}/yardly${READ}`, shown()))[0]).toBe(200)
    await old.stop()
  })
})

it('gives its keys to whoever tests, and they fit', async () => {
  const [status, text] = await ask(`${business.url}/_dev/yardly/keys`)
  const { ca, client, signing } = JSON.parse(text) as ReturnType<typeof yardlyKeys>
  expect([status, ca]).toEqual([200, yardlyKeys().ca])
  const certificate = new X509Certificate(client.certificate)
  expect([certificate.checkPrivateKey(createPrivateKey(client.key)), certificate.verify(new X509Certificate(ca).publicKey), certificate.keyUsage]).toEqual([true, true, ['1.3.6.1.5.5.7.3.2']])
  expect(signing.rsa.pem).toBe(client.key)
})
