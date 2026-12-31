/** Addresses that take no key, but a token that both sides sign with the same words (APP-3). */
import { describe, expect, test } from 'bun:test'
import { createHash, createHmac } from 'node:crypto'
import { CallFailure } from '../../../failure.ts'
import { SignIns } from '../index.ts'
import type { HttpSettings } from '../../settings.ts'
import type { HttpRequest } from '../../request.ts'
import { LEAST_SHARED_BYTES, sharedKey, tokenOver } from '../shared-key.ts'

const NOW = new Date('2026-12-31T10:00:00.900Z')
const WORDS = 'words-that-both-sides-know'
const HOOKS = 'https://hooks.example.test/webhook'
const ORDER = '{"order":"A-1"}'
const request = (url: string, body: HttpRequest['body']): HttpRequest => ({ method: 'POST', url, headers: { 'content-type': 'application/json' }, body }) as unknown as HttpRequest
const partsOf = (token: string) => token.split('.').slice(0, 2).map((part) => JSON.parse(Buffer.from(part, 'base64url').toString('utf8')) as Record<string, unknown>)
const failureOf = async (work: () => unknown): Promise<string> => {
  try {
    await work()
  } catch (error) {
    if (error instanceof CallFailure) return `${error.kind} ${error.code}`
    throw error
  }
  return 'nothing'
}

describe('the token', () => {
  test('is signed as RFC 7515, A.1 says, with the bytes of the words', () => {
    // the example of the standard has its key in base64url, and its own spaces and line ends
    const key = Buffer.from('AyM1SysPpbyDfgZld3umj1qzKObwVMkoqQ-EstJQLr_T-1qS0gZH75aKtMN3Yj0iPS4hcgUuTwjAzZr1Z9CAow', 'base64url')
    const text = 'eyJ0eXAiOiJKV1QiLA0KICJhbGciOiJIUzI1NiJ9.eyJpc3MiOiJqb2UiLA0KICJleHAiOjEzMDA4MTkzODAsDQogImh0dHA6Ly9leGFtcGxlLmNvbS9pc19yb290Ijp0cnVlfQ'
    expect(createHmac('sha256', key).update(text).digest('base64url')).toBe('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk')
    const token = tokenOver(request(`${HOOKS}/a`, ORDER), sharedKey(WORDS, 'It'), NOW)
    expect(createHmac('sha256', Buffer.from(WORDS, 'utf8')).update(token.slice(0, token.lastIndexOf('.'))).digest('base64url')).toBe(token.split('.')[2]!)
  })
  test('holds for five minutes, for one address and one body, and is never the same', () => {
    const [head, body] = partsOf(tokenOver(request(`${HOOKS}/orders/check?day=1`, ORDER), sharedKey(WORDS, 'It'), NOW))
    const now = Math.floor(NOW.getTime() / 1_000)
    expect(head).toEqual({ alg: 'HS256', typ: 'JWT' })
    expect(body).toEqual({ iss: 'nexgile', aud: '/webhook/orders/check', jti: expect.stringMatching(/^[0-9a-f-]{36}$/), iat: now - 30, exp: now + 300, body_sha256: createHash('sha256').update(ORDER).digest('hex') })
    expect(partsOf(tokenOver(request(`${HOOKS}/orders/check`, ORDER), sharedKey(WORDS, 'It'), NOW))[1]!.jti).not.toBe(body!.jti)
    expect(partsOf(tokenOver(request(`${HOOKS}/a`, null), sharedKey(WORDS, 'It'), NOW))[1]!.body_sha256).toBe(createHash('sha256').digest('hex'))
    expect(partsOf(tokenOver(request(`${HOOKS}/a`, new TextEncoder().encode('Grüße')), sharedKey(WORDS, 'It'), NOW))[1]!.body_sha256).toBe(createHash('sha256').update('Grüße').digest('hex'))
  })
  test('is made of no words that somebody could guess', async () => {
    expect(await failureOf(() => sharedKey(undefined, 'It'))).toBe('not_sent no_signing_key')
    expect(await failureOf(() => sharedKey('x'.repeat(LEAST_SHARED_BYTES - 1), 'It'))).toBe('not_sent bad_secret')
    // what counts is how many bytes there are
    expect(await failureOf(() => sharedKey('ü'.repeat(LEAST_SHARED_BYTES / 2), 'It'))).toBe('nothing')
  })
})

describe('a connection with a key and with words for signing', () => {
  const settings = { url: 'https://api.example.test', sign_in: { header: 'X-Key', around: ['', ''], signs: { below: [HOOKS] } } } as unknown as HttpSettings
  const signed = async (secret: string, url: string) => {
    const hidden: string[] = []
    const access = (await new SignIns(fetch, () => NOW).of({ settings, secret } as never, { connection: 'it', forPerson: null } as never, 'It', (value) => hidden.push(value))())!
    return { headers: new Headers(access.signed(request(url, ORDER), NOW, (value) => hidden.push(value)).headers as unknown as Record<string, string>), hidden, secrets: access.secrets }
  }
  const BOTH = JSON.stringify({ key: 'the-key', signing_key: WORDS })
  test('shows the key at its addresses and a token below the others, never both, and no neighbour of them is taken for one', async () => {
    const there = await signed(BOTH, 'https://api.example.test/v1/things')
    expect([there.headers.get('x-key'), there.headers.get('authorization')]).toEqual(['the-key', null])
    const hook = await signed(BOTH, `${HOOKS}/orders`)
    expect(hook.headers.get('x-key')).toBeNull()
    expect(hook.headers.get('authorization')).toMatch(/^Bearer [\w-]+\.[\w-]+\.[\w-]+$/)
    // neither the words nor a token is told
    expect(hook.hidden).toEqual(expect.arrayContaining([hook.headers.get('authorization')!.slice(7), WORDS, 'the-key']))
    expect(hook.secrets).toEqual(expect.arrayContaining(['the-key', WORDS]))
    expect((await signed(BOTH, `${HOOKS}-of-somebody/orders`)).headers.get('authorization')).toBeNull()
  })
  test('without the words the key still works, and nothing goes to such an address', async () => {
    for (const secret of ['the-key', JSON.stringify({ key: 'the-key' })]) {
      expect((await signed(secret, 'https://api.example.test/v1/things')).headers.get('x-key')).toBe('the-key')
      expect(await failureOf(() => signed(secret, `${HOOKS}/orders`))).toBe('not_sent no_signing_key')
    }
    // words that are too short are found with the first call, wherever it goes
    expect(await failureOf(() => signed(JSON.stringify({ key: 'the-key', signing_key: 'short' }), 'https://api.example.test/v1/things'))).toBe('not_sent bad_secret')
  })
})
