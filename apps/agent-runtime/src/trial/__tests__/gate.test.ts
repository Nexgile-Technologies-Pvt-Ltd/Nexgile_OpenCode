import { afterAll, beforeAll, beforeEach, expect, test } from 'bun:test'
import { createGate, DOOR_KEY_HEADER, PERSON_HEADER, type State } from '../gate.ts'
import { newSigningKey, TrialSignIn } from '../sign-in.ts'

const KEY = 'the-key-of-the-door-and-nobody-else-has-it'
const ORIGIN = 'https://abc.trials.example.com'
const ada = Buffer.from(JSON.stringify({ id: 'ada', name: 'Ada', leads: false })).toString('base64url')
let runtime: ReturnType<typeof Bun.serve>
let gate: (request: Request) => Promise<Response>
const state: State = { database: true, answers: false, version: '1.14.0' }
let isUp: boolean
let came: Array<{ method: string; path: string; headers: Record<string, string>; body: string }>

beforeAll(async () => {
  runtime = Bun.serve({
    port: 0, hostname: '127.0.0.1',
    async fetch(request) {
      const { pathname, search } = new URL(request.url)
      came.push({ method: request.method, path: pathname + search, headers: Object.fromEntries(request.headers), body: await request.text() })
      if (pathname === '/away') return new Response(null, { status: 302, headers: { location: 'https://elsewhere.example.com/' } })
      return new Response('of the Runtime', { status: 201, headers: [['set-cookie', 'a=1'], ['set-cookie', 'b=2'], ['x-own', 'yes']] })
    },
  })
  const signIn = new TrialSignIn({ issuer: `${ORIGIN}/.nexgile/sign-in`, redirectUri: `${ORIGIN}/sign-in/callback`, clientId: 'trial', clientSecret: 's', key: await newSigningKey(), now: Date.now })
  gate = createGate({ doorKey: KEY, state, signIn, runtime: () => (isUp ? `http://127.0.0.1:${runtime.port}` : null) })
})
afterAll(() => runtime.stop(true))
beforeEach(() => {
  ;[isUp, came] = [true, []]
})

const go = (path: string, headers: Record<string, string> = {}, init: RequestInit = {}) => gate(new Request(`http://machine${path}`, { ...init, headers: { [DOOR_KEY_HEADER]: KEY, [PERSON_HEADER]: ada, ...headers } }))

test('without the key of the door nothing answers, not even how far the machine is', async () => {
  for (const path of ['/', '/api/v1/me', '/.nexgile/state', '/.nexgile/sign-in/authorize']) {
    for (const key of ['', 'another', `${KEY} `.padEnd(60, 'x')]) expect((await go(path, { [DOOR_KEY_HEADER]: key })).status).toBe(403)
  }
  expect(came).toEqual([])
})

test('it says how far it is, and has no other page of its own', async () => {
  expect(await (await go('/.nexgile/state')).json()).toEqual({ database: true, answers: false, version: '1.14.0' })
  for (const path of ['/.nexgile', '/.nexgile/', '/.nexgile/keys', '/.nexgile/sign-in/token', '/.nexgile/enter']) expect((await go(path)).status).toBe(404)
  expect(came).toEqual([])
})

test('a request goes on as it is, without what the door and the machine say to each other', async () => {
  const answer = await go('/api/v1/areas?find=%C3%A4', { cookie: 'a=1', 'x-csrf': 'c' }, { method: 'POST', body: 'grüße' })
  expect(answer.status).toBe(201)
  expect(await answer.text()).toBe('of the Runtime')
  expect(answer.headers.getSetCookie()).toEqual(['a=1', 'b=2'])
  expect(came).toMatchObject([{ method: 'POST', path: '/api/v1/areas?find=%C3%A4', body: 'grüße', headers: { cookie: 'a=1', 'x-csrf': 'c' } }])
  expect(Object.keys(came[0]!.headers).filter((name) => name.startsWith('x-nexgile'))).toEqual([])
  // the browser follows, and not this program
  expect((await go('/away')).headers.get('location')).toBe('https://elsewhere.example.com/')
})

test('before the Runtime answers, it says that it is not ready', async () => {
  isUp = false
  const answer = await go('/')
  expect([answer.status, answer.headers.get('retry-after')]).toEqual([503, '1'])
})

test('only a person whom the door names is signed in', async () => {
  const asked = new URLSearchParams({ client_id: 'trial', redirect_uri: `${ORIGIN}/sign-in/callback`, response_type: 'code', state: 's', nonce: 'n', code_challenge: 'c', code_challenge_method: 'S256' })
  const path = `/.nexgile/sign-in/authorize?${asked}`
  const answer = await go(path)
  expect([answer.status, answer.headers.get('cache-control')]).toEqual([302, 'no-store'])
  expect(answer.headers.get('location')).toStartWith(`${ORIGIN}/sign-in/callback?code=`)
  expect((await go(path, { [PERSON_HEADER]: '' })).status).toBe(400)
  expect((await go('/.nexgile/sign-in/authorize?client_id=trial')).status).toBe(400)
})
