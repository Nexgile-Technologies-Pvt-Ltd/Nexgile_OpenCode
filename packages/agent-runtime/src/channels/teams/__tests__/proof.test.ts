/** Tokens that somebody else has made for the bot. The usual wrong ones are in `teams.integration.ts`; here are the clever ones. */
import { generateKeyPairSync, type KeyObject } from 'node:crypto'
import { beforeAll, describe, expect, test } from 'bun:test'
import { exportSPKI, type JWTPayload, SignJWT, UnsecuredJWT } from 'jose'
import { checkMessage, SigningKeys, whoSignedIn } from '../proof.ts'

const [APP, TENANT, SERVICE, DOCUMENT] = ['a2a10be0-0000-4000-8000-00000000000a', '7e4a4700-0000-4000-8000-00000000000b', 'https://smba.trafficmanager.net/emea/x/', 'https://login.botframework.com/v1/.well-known/openidconfiguration']
const NOW = new Date('2027-01-04T09:00:00Z')
const pair = () => generateKeyPairSync('rsa', { modulusLength: 2048 })
const [own, other] = [pair(), pair()]
let clock = NOW
let reads = 0
let published: object[]
let isDown = false
const jwk = (key: KeyObject, more: object) => ({ ...key.export({ format: 'jwk' }), use: 'sig', endorsements: ['msteams'], ...more })
const keysOf = (issuer = 'https://api.botframework.com') =>
  new SigningKeys(DOCUMENT, {
    now: () => clock,
    fetch: async (address) => {
      if (isDown) throw new TypeError('the line is gone')
      if (String(address) === DOCUMENT) return Response.json({ issuer, jwks_uri: 'https://login.botframework.com/v1/.well-known/keys' })
      reads += 1
      return Response.json({ keys: published })
    },
  })
const seconds = (at = clock) => Math.floor(at.getTime() / 1000)
const claims = (more: JWTPayload = {}): JWTPayload => ({ iss: 'https://api.botframework.com', aud: APP, serviceurl: SERVICE, nbf: seconds() - 10, exp: seconds() + 3600, ...more })
const signed = (payload: JWTPayload, { key = own.privateKey, kid = 'own', alg = 'RS256' }: { key?: KeyObject | Uint8Array; kid?: string | null; alg?: string } = {}) => new SignJWT(payload).setProtectedHeader({ alg, ...(kid !== null && { kid }) }).sign(key)

beforeAll(() => void (published = [jwk(own.publicKey, { kid: 'own' }), jwk(own.publicKey, { kid: 'other-program', endorsements: ['telegram'] }), jwk(own.publicKey, { kid: 'for-nobody', endorsements: undefined })]))

describe('a message to the bot', () => {
  const check = async (token: string | null, serviceUrl = SERVICE, keys = keysOf()) => checkMessage({ authorization: token === null ? null : `Bearer ${token}`, serviceUrl }, APP, keys, clock)

  test('from Microsoft, also with `serviceUrl` in the token as its document writes it', async () => {
    expect(await check(await signed(claims()))).toBe('right')
    expect(await check(await signed({ ...claims({ serviceurl: undefined }), serviceUrl: 'https://SMBA.trafficmanager.net/emea/x' }))).toBe('right')
  })

  test.each<[string, () => string | Promise<string>]>([
    ['signed by nobody', () => new UnsecuredJWT(claims()).encode()],
    ['signed with another key under the name of the right one', () => signed(claims(), { key: other.privateKey })],
    ['signed with the open key as if it were a secret', async () => signed(claims(), { key: new TextEncoder().encode(await exportSPKI(own.publicKey)), alg: 'HS256' })],
    ['in another way than Microsoft signs', () => signed(claims(), { alg: 'PS256' })],
    ['with a key that is not named', () => signed(claims(), { kid: null })],
    ['with a key that is there for another program', () => signed(claims(), { kid: 'other-program' })],
    ['with a key that says nothing of a program', () => signed(claims(), { kid: 'for-nobody' })],
    ['for another bot', () => signed(claims({ aud: 'somebody' }))],
    ['from somebody else', () => signed(claims({ iss: 'https://api.botframework.com.evil.test' }))],
    ['for ever', () => signed(claims({ exp: undefined }))],
    ['for tomorrow', () => signed(claims({ nbf: seconds() + 86_400, exp: seconds() + 90_000 }))],
    ['without the address of the answer', () => signed(claims({ serviceurl: undefined }))],
    ['for another address of the answer', () => signed(claims({ serviceurl: 'https://smba.trafficmanager.net.evil.test/' }))],
    ['no token at all', () => 'a.b.c'],
  ])('%s: wrong', async (_name, token) => {
    expect(await check(await token())).toBe('wrong')
  })

  test('five minutes of difference between two clocks are no harm, and more is an old one', async () => {
    expect(await check(await signed(claims({ exp: seconds() - 4 * 60 })))).toBe('right')
    expect(await check(await signed(claims({ exp: seconds() - 6 * 60 })))).toBe('old')
  })

  test('a new key of Microsoft is found, and names that nobody has do not make us read again and again', async () => {
    const keys = keysOf()
    await check(await signed(claims()), SERVICE, keys)
    reads = 0
    clock = new Date(NOW.getTime() + 6 * 60_000)
    published = [...published, jwk(other.publicKey, { kid: 'new' })]
    expect(await check(await signed(claims(), { key: other.privateKey, kid: 'new' }), SERVICE, keys)).toBe('right')
    for (let i = 0; i < 20; i++) expect(await check(await signed(claims(), { kid: `made-up-${i}` }), SERVICE, keys)).toBe('wrong')
    expect(reads).toBe(1)
    // the keys of yesterday hold while Microsoft is away, and those of last week do not
    isDown = true
    clock = new Date(clock.getTime() + 30 * 3_600_000)
    expect(await check(await signed(claims()), SERVICE, keys)).toBe('right')
    clock = new Date(clock.getTime() + 7 * 86_400_000)
    expect(await check(await signed(claims()), SERVICE, keys).catch((error: { code: string }) => error.code)).toBe('away')
    isDown = false
    clock = NOW
  })
})

describe('a person who is signed in to Teams', () => {
  const issuer = `https://login.microsoftonline.com/${TENANT}/v2.0`
  const who = async (more: JWTPayload) => whoSignedIn(await signed({ iss: issuer, aud: APP, tid: TENANT, oid: 'O1', nbf: seconds() - 10, exp: seconds() + 3600, ...more }), { appId: APP, tenant: TENANT, keys: keysOf(issuer), now: clock })

  test('has a number in the directory of the company, also in a token of the older form', async () => {
    expect(await who({})).toBe(`${TENANT}/o1`)
    expect(await who({ iss: `https://sts.windows.net/${TENANT}/`, aud: `api://botid-${APP}` })).toBe(`${TENANT}/o1`)
  })

  test.each<[string, JWTPayload]>([
    ['of another company', { tid: 'another' }], ['for another app', { aud: 'another' }], ['from elsewhere', { iss: 'https://login.microsoftonline.com/another/v2.0' }], ['without a number', { oid: undefined }], ['that ran out', { exp: seconds() - 3600 }],
  ])('a token %s says nothing', async (_name, more) => {
    expect(await who(more)).toBeNull()
  })
})
