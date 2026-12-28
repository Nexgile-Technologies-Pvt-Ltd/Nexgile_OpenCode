/** What the Runtime signs, against the examples of the standards. How a strict system takes it stands in `yardly.test.ts`. */
import { describe, expect, test } from 'bun:test'
import { constants, createHmac, createPublicKey, generateKeyPairSync, verify } from 'node:crypto'
import { yardlyKeys } from '../../../../../../../infra/dev/fake-business.ts'
import { CallFailure } from '../../../failure.ts'
import { connectionForms } from '../../../forms.ts'
import { keyOf, signedBody } from '../body.ts'
import { privateKeyIn, signatureOf } from '../../../../secrets/keys.ts'
import type { SignedBodySettings, SignedTokenSettings } from '../settings.ts'
import { passwordDigest, withSignIn } from '../soap-header.ts'
import { signedToken } from '../token.ts'
import { EC_OF_THE_RFC, ES256_OF_THE_RFC, RS256_OF_THE_RFC, RSA_OF_THE_RFC } from './rfc-7515.ts'

const NOW = new Date('2026-12-28T10:00:00.500Z')
const partsOf = (token: string): Record<string, unknown>[] => token.split('.').slice(0, 2).map((part) => JSON.parse(Buffer.from(part, 'base64url').toString('utf8')) as Record<string, unknown>)
const failureOf = (work: () => unknown): string => {
  try {
    work()
  } catch (error) {
    if (error instanceof CallFailure) return `${error.kind} ${error.code}: ${error.message}`
    throw error
  }
  return 'nothing'
}

describe('the signature of a token', () => {
  const textOf = (token: string) => token.slice(0, token.lastIndexOf('.'))
  test('RS256 is the one of RFC 7515, A.2', () => {
    const { key } = privateKeyIn(JSON.stringify(RSA_OF_THE_RFC))
    expect(`${textOf(RS256_OF_THE_RFC)}.${signatureOf('RS256', textOf(RS256_OF_THE_RFC), key).toString('base64url')}`).toBe(RS256_OF_THE_RFC)
  })
  test('ES256 is checked as the one of RFC 7515, A.3, which is another one each time', () => {
    const publicKey = createPublicKey({ key: { kty: 'EC', crv: 'P-256', x: EC_OF_THE_RFC.x, y: EC_OF_THE_RFC.y }, format: 'jwk' })
    const isGood = (signature: Buffer) => signature.length === 64 && verify('sha256', Buffer.from(textOf(ES256_OF_THE_RFC)), { key: publicKey, dsaEncoding: 'ieee-p1363' }, signature)
    expect(isGood(Buffer.from(ES256_OF_THE_RFC.split('.')[2]!, 'base64url'))).toBe(true)
    expect(isGood(signatureOf('ES256', textOf(ES256_OF_THE_RFC), privateKeyIn(JSON.stringify(EC_OF_THE_RFC)).key))).toBe(true)
  })
  test('PS256 has a salt as long as its digest', async () => {
    const { key } = privateKeyIn(JSON.stringify(RSA_OF_THE_RFC))
    const signature = signatureOf('PS256', 'text', key)
    const spki = createPublicKey(key).export({ type: 'spki', format: 'der' })
    const publicKey = await crypto.subtle.importKey('spki', spki, { name: 'RSA-PSS', hash: 'SHA-256' }, false, ['verify'])
    expect(await crypto.subtle.verify({ name: 'RSA-PSS', saltLength: 32 }, publicKey, new Uint8Array(signature), Buffer.from('text'))).toBe(true)
    expect(verify('sha256', Buffer.from('text'), { key: createPublicKey(key), padding: constants.RSA_PKCS1_PSS_PADDING, saltLength: 32 }, signature)).toBe(true)
  })
})

describe('what stands in a token', () => {
  const { rsa } = yardlyKeys().signing
  const made = (settings: Partial<SignedTokenSettings> = {}, key = privateKeyIn(rsa.pem)) => partsOf(signedToken({ algorithm: 'RS256', ...settings }, { ...key, chain: [] }, { usual: {}, now: NOW, system: 'the system "x"' }))
  test('only what the settings say, a number and five minutes that have begun a little before now', () => {
    const [head, body] = made()
    expect(head).toEqual({ alg: 'RS256', typ: 'JWT' })
    const iat = Math.floor(NOW.getTime() / 1000) - 30
    expect(body).toEqual({ jti: expect.stringMatching(/^[0-9a-f-]{36}$/), iat, nbf: iat, exp: iat + 300 })
  })
  test('the names and the claims, and never the same number', () => {
    const settings: Partial<SignedTokenSettings> = { key_id: 'k-1', issuer: 'us', subject: 'agent', audience: 'https://them.example', seconds: 60, claims: { tenant: 7, roles: ['read', 'write'], test: false } }
    const [[head, body], [, other]] = [made(settings), made(settings)]
    expect(head).toMatchObject({ kid: 'k-1' })
    expect(body).toMatchObject({ iss: 'us', sub: 'agent', aud: 'https://them.example', tenant: 7, roles: ['read', 'write'], test: false })
    expect(Number(body!.exp) - Number(body!.iat)).toBe(60)
    expect(other!.jti).not.toBe(body!.jti)
  })
  test('the key file of a cloud says who it is, and the settings win', () => {
    const file = privateKeyIn(JSON.stringify({ type: 'service_account', private_key_id: 'abc', private_key: rsa.pem, client_email: 'agents@made-up.example' }))
    expect(made({}, file)).toMatchObject([{ kid: 'abc' }, { iss: 'agents@made-up.example' }])
    expect(made({ key_id: 'k', issuer: 'us' }, file)).toMatchObject([{ kid: 'k' }, { iss: 'us' }])
  })
  test.each<[string, string, SignedTokenSettings['algorithm'], string]>([
    ['a key of another kind', yardlyKeys().signing.ec.pem, 'RS256', 'is no key for RS256, which needs one of RSA'],
    ['a key of RSA for ES256', rsa.pem, 'ES256', 'needs one of the curve P-256'],
    ['another curve', generateKeyPairSync('ec', { namedCurve: 'P-384' }).privateKey.export({ type: 'pkcs8', format: 'pem' }) as string, 'ES256', 'needs one of the curve P-256'],
    ['a key that is too short', generateKeyPairSync('rsa', { modulusLength: 1024 }).privateKey.export({ type: 'pkcs8', format: 'pem' }) as string, 'PS256', 'is too short for PS256'],
  ])('%s signs nothing', (_, pem, algorithm, words) => {
    expect(failureOf(() => made({ algorithm }, privateKeyIn(pem)))).toContain(`not_sent bad_secret: The key in the secret of the connection to the system "x" `)
    expect(failureOf(() => made({ algorithm }, privateKeyIn(pem)))).toContain(words)
  })
})

describe('a signature over what is sent', () => {
  const request = { method: 'POST' as const, url: 'https://them.example/v1/a%20b?z=1&a=2', body: '{"n":"Grüße {time}"}' }
  const made = (settings: Partial<SignedBodySettings> = {}, key = 'Jefe', now = NOW, more: Partial<typeof request> = {}) => {
    const all = { header: 'X-Signature', over: '{body}', ...settings }
    return signedBody(all, keyOf(key, all.key_is, 'the system "x"'), { ...request, ...more }, now)
  }
  test('is the one of RFC 4231, in both digests, both ways to write it and each form of a key', () => {
    const body = 'what do ya want for nothing?'
    const digests = { sha256: '5bdcc146bf60754e6a042426089575c75a003f089d2739839dec58b964ec3843', sha512: '164b7a7bfcf819e2e395fbe73b56e0a387bd64222e831fd610270cd7ea2505549758bf75c05a994a6d034f65f8f0e6fdcaeab1a34d4a6b4b636e070a38bce737' }
    for (const digest of ['sha256', 'sha512'] as const) {
      expect(made({ digest }, 'Jefe', NOW, { body })).toEqual({ 'X-Signature': digests[digest] })
      expect(made({ digest, written: 'base64' }, 'Jefe', NOW, { body })).toEqual({ 'X-Signature': Buffer.from(digests[digest], 'hex').toString('base64') })
    }
    expect(made({ key_is: 'hex' }, '4a656665', NOW, { body })).toEqual({ 'X-Signature': digests.sha256 })
    expect(made({ key_is: 'base64' }, 'SmVmZQ==\n', NOW, { body })).toEqual({ 'X-Signature': digests.sha256 })
    expect(made({ key_is: 'hex' }, '0b'.repeat(20), NOW, { body: 'Hi There' })).toEqual({ 'X-Signature': 'b0344c61d8db38535ca8afceaf0bf12b881dc200c9833da726e9376c2e32cff7' })
  })
  test('takes each word that the settings name, once', () => {
    const sha = (text: string) => new Bun.CryptoHasher('sha256').update(text)
    const over = '{method}\n{path}\n{query}\n{path_and_query}\n{url}\n{time}\n{key_id}\n{body_sha256}\n{body_sha256_base64}\n{body}'
    const text = ['POST', '/v1/a%20b', 'z=1&a=2', '/v1/a%20b?z=1&a=2', request.url, '1798452000', 'p-1', sha(request.body).digest('hex'), sha(request.body).digest('base64'), request.body].join('\n')
    expect(made({ over, key_id: 'p-1', value: 'v1={signature}', headers: { 'X-Time': '{time}', 'X-Key': 'id {key_id}' } })).toEqual({ 'X-Time': '1798452000', 'X-Key': 'id p-1', 'X-Signature': `v1=${createHmac('sha256', 'Jefe').update(text).digest('hex')}` })
  })
  test('writes the time in three ways, and gives each request a number of its own', () => {
    const headers = { 'X-Time': '{time}', 'X-Number': '{number}' }
    const over = '{time}{number}{body}'
    expect((['seconds', 'milliseconds', 'iso'] as const).map((time_as) => made({ over, headers, time_as })['X-Time'])).toEqual(['1798452000', '1798452000500', '2026-12-28T10:00:00Z'])
    expect(made({ over, headers })['X-Number']).not.toBe(made({ over, headers })['X-Number'])
  })
  test('of a request without a body has nothing in its place', () => {
    const { body: _, ...rest } = request
    expect(signedBody({ header: 'X', over: '{method}.{body}' }, Buffer.from('k'), { ...rest, body: null }, NOW)).toEqual({ X: createHmac('sha256', 'k').update('POST.').digest('hex') })
  })
  test('a key that is not written as the settings say signs nothing, and is told to nobody', () => {
    for (const [key, key_is] of [['xyz', 'hex'], ['abc', 'hex'], ['', 'hex'], ['a b', 'base64'], ['ü', 'base64']] as const) expect(failureOf(() => made({ key_is }, key))).toBe(`not_sent bad_secret: The secret of the connection to the system "x" is not written in ${key_is}, as "key_is" says.`)
  })
})

describe('a name and a password in a SOAP message', () => {
  const nonce = Buffer.from('LKqI6G/AikKCQrN0zqZFlg==', 'base64')
  test('the digest is the one of the example of ONVIF', () => {
    expect(passwordDigest(nonce, '2010-09-16T07:50:45Z', 'userpassword')).toBe('tuOSpGlFlIXsozq4HFNeeGeFLEI=')
  })
  const message = { version: '1.2' as const, header: '<a:Id xmlns:a="urn:a">1</a:Id>', body: '<x/>' }
  test('stands in front of what the package has in the header', () => {
    const text = withSignIn(message, { user: 'Jörg & <Co>', seconds: 60 }, 'geheim', { now: NOW, system: 's', nonce })
    expect(text).toMatch(/<soap:Header><wsse:Security [^>]*soap:mustUnderstand="1"><wsu:Timestamp><wsu:Created>2026-12-28T10:00:00\.500Z<\/wsu:Created><wsu:Expires>2026-12-28T10:01:00\.500Z<\/wsu:Expires><\/wsu:Timestamp><wsse:UsernameToken><wsse:Username>Jörg &amp; &lt;Co&gt;<\/wsse:Username>/)
    expect(text).toContain('</wsse:Security><a:Id xmlns:a="urn:a">1</a:Id></soap:Header><soap:Body><x/></soap:Body>')
    expect(text).not.toContain('geheim')
    expect(withSignIn(message, { user: 'u', password_as: 'text' }, 'ge<heim', { now: NOW, system: 's' })).toContain('#PasswordText">ge&lt;heim</wsse:Password>')
    expect(withSignIn(message, { user: 'u' }, 'x', { now: NOW, system: 's' })).not.toContain('Timestamp')
  })
  test('a password that no XML can hold sends nothing', () => {
    expect(failureOf(() => withSignIn(message, { user: 'u', password_as: 'text' }, 'a\u0001b', { now: NOW, system: 'the system "x"' }))).toBe('not_sent bad_secret: The name or the password of the connection to the system "x" has a sign in it that XML cannot hold.')
  })
})

test('what a page calls "as usual" is what happens when the settings say nothing', () => {
  const usualOf = (way: string): Record<string, unknown> => Object.fromEntries(connectionForms().forms.find(({ kind }) => kind === 'http')!.signIn.find((one) => one.way === way)!.fields.filter(({ usual }) => usual !== undefined).map(({ name, usual }) => [name, usual]))
  const body: SignedBodySettings = { header: 'X-Signature', over: '{time}.{body}', headers: { 'X-Time': '{time}' } }
  const signed = (settings: SignedBodySettings) => signedBody(settings, keyOf('0a0b', settings.key_is, 'x'), { method: 'POST', url: 'https://yard.example/', body: 'x' }, NOW)
  expect(usualOf('signed_body')).toEqual({ digest: 'sha256', written: 'hex', key_is: 'text', time_as: 'seconds' })
  expect(signed({ ...body, ...usualOf('signed_body') })).toEqual(signed(body))
  const message = (settings: object) => withSignIn({ version: '1.2', header: '', body: '<x/>' }, { user: 'u', ...settings }, 'p', { now: NOW, system: 'x', nonce: Buffer.alloc(16) })
  expect(usualOf('soap_header')).toEqual({ password_as: 'digest' })
  expect(message(usualOf('soap_header'))).toBe(message({}))
  const token = (settings: object) => partsOf(signedToken({ algorithm: 'RS256', ...settings }, { ...privateKeyIn(yardlyKeys().signing.rsa.pem), chain: [] }, { now: NOW, system: 'x' }))[1]
  expect(token(usualOf('signed_token'))).toEqual({ ...token({}), jti: expect.any(String) })
})
