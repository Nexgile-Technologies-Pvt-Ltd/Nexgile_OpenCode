import { beforeAll, beforeEach, expect, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { createRemoteJWKSet, customFetch, decodeJwt, type JWK, jwtVerify } from 'jose'
import { newSigningKey, type Person, personIn, TrialSignIn } from '../sign-in.ts'

const ISSUER = 'https://abc.trials.example.com/.nexgile/sign-in'
const BACK = 'https://abc.trials.example.com/sign-in/callback'
const zoe: Person = { id: '01a2273d-97a2-7000-9e62-918f72541c90', name: 'Zoë <b> 😀 مرحبا', leads: true }
const VERIFIER = 'v'.repeat(43)
const ASKED = { client_id: 'trial', redirect_uri: BACK, response_type: 'code', state: 'the state', nonce: 'the nonce', code_challenge: createHash('sha256').update(VERIFIER).digest('base64url'), code_challenge_method: 'S256' }

let key: JWK
let now: number
let signIn: TrialSignIn
const made = (more = {}) => new TrialSignIn({ issuer: ISSUER, redirectUri: BACK, clientId: 'trial', clientSecret: 'the secret', key, now: () => now, ...more })
const ask = (changed: Record<string, string> = {}, person = zoe) => signIn.authorize(new URLSearchParams({ ...ASKED, ...changed }), person)
const codeOf = (person = zoe): string => new URL(ask({}, person)!).searchParams.get('code')!
const token = async (form: Record<string, string>, of = signIn) => {
  const res = await of.fetch(`${ISSUER}/token`, { method: 'POST', body: new URLSearchParams({ client_id: 'trial', client_secret: 'the secret', ...form }).toString() })
  return { status: res.status, body: (await res.json()) as { error?: string; id_token: string; refresh_token: string } }
}
const change = (code: string, more: Record<string, string> = {}) => token({ grant_type: 'authorization_code', code, code_verifier: VERIFIER, redirect_uri: BACK, ...more })

beforeAll(async () => {
  key = await newSigningKey()
})
beforeEach(() => {
  now = Date.now()
  signIn = made()
})

test('the browser comes back with a code, and the code becomes a signed word about the person', async () => {
  const back = new URL(ask()!)
  expect(`${back.origin}${back.pathname}`).toBe(BACK)
  expect(back.searchParams.get('state')).toBe('the state')
  const { status, body } = await change(back.searchParams.get('code')!)
  expect(status).toBe(200)
  const keys = createRemoteJWKSet(new URL(`${ISSUER}/keys`), { [customFetch]: signIn.fetch as never })
  const { payload } = await jwtVerify(body.id_token, keys, { issuer: ISSUER, audience: 'trial' })
  expect(payload).toMatchObject({ sub: zoe.id, name: zoe.name, groups: ['people', 'leads'], nonce: 'the nonce' })
  expect(payload.email).toBeUndefined()
})

test('the Runtime finds everything in its first answer, and the private half of the key is not in it', async () => {
  const found = await signIn.fetch(`${ISSUER}/.well-known/openid-configuration`).then((res) => res.json())
  expect(found).toMatchObject({ issuer: ISSUER, authorization_endpoint: `${ISSUER}/authorize`, token_endpoint: `${ISSUER}/token`, jwks_uri: `${ISSUER}/keys` })
  expect(await signIn.fetch(`${ISSUER}/keys`).then((res) => res.text())).not.toContain(key.d!)
  expect((await signIn.fetch('https://elsewhere.example.com/token')).status).toBe(404)
})

test('a code works once, for a minute, and only for whoever asked for it', async () => {
  const once = codeOf()
  expect((await change(once)).status).toBe(200)
  expect(await change(once)).toMatchObject({ status: 400, body: { error: 'invalid_grant' } })
  expect((await change(codeOf(), { code_verifier: 'w'.repeat(43) })).body.error).toBe('invalid_grant')
  expect((await change(codeOf(), { redirect_uri: 'https://elsewhere.example.com' })).body.error).toBe('invalid_grant')
  expect((await change('made up')).body.error).toBe('invalid_grant')
  expect(await change(codeOf(), { client_secret: 'another' })).toMatchObject({ status: 401, body: { error: 'invalid_client' } })
  const late = codeOf()
  now += 60_001
  expect((await change(late)).body.error).toBe('invalid_grant')
})

test.each([{ client_id: 'other' }, { redirect_uri: 'https://elsewhere.example.com/sign-in/callback' }, { response_type: 'token' }, { code_challenge_method: 'plain' }, { state: '' }, { nonce: '' }, { code_challenge: '' }] as Record<string, string>[])('nobody is sent on with %o', (changed) => {
  expect(ask(changed)).toBeNull()
})

test('a renewal says what the person may do now, also after a new machine took over', async () => {
  const { refresh_token } = (await change(codeOf())).body
  const renew = (refresh: string, of = signIn) => token({ grant_type: 'refresh_token', refresh_token: refresh }, of)
  expect(decodeJwt((await renew(refresh_token)).body.id_token)).toMatchObject({ sub: zoe.id, groups: ['people', 'leads'] })
  signIn.seen({ ...zoe, name: 'Zoë', leads: false })
  const renewed = await renew(refresh_token)
  expect(decodeJwt(renewed.body.id_token)).toMatchObject({ name: 'Zoë', groups: ['people'] })
  expect((await renew(renewed.body.refresh_token, made())).status).toBe(200)
  // of another trial, and too old
  expect((await renew(refresh_token, made({ key: await newSigningKey() }))).body.error).toBe('invalid_grant')
  expect((await renew(refresh_token, made({ issuer: 'https://other.trials.example.com/.nexgile/sign-in' })).catch(() => null))?.status).not.toBe(200)
  now += 86_401_000
  expect((await renew(refresh_token)).body.error).toBe('invalid_grant')
  expect((await renew('made up')).body.error).toBe('invalid_grant')
})

test('who comes is read from the header of the door alone', () => {
  const header = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url')
  expect(personIn(header(zoe))).toEqual(zoe)
  for (const wrong of [null, '', 'no json', header({ ...zoe, id: '' }), header({ ...zoe, leads: 'yes' }), header(null), header({ id: zoe.id })]) expect(personIn(wrong)).toBeNull()
})
