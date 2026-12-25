import { describe, expect, test } from 'bun:test'
import { createVerify, generateKeyPairSync } from 'node:crypto'
import { googleAccess, GoogleAccessProblem } from '../google-access.ts'
import { quickClock } from './setup.ts'

const never = new AbortController().signal
const keys = generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs8', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } })
const account = (more: Record<string, unknown> = {}) =>
  JSON.stringify({ client_email: 'runtime@example.test', private_key: keys.privateKey, private_key_id: 'k1', token_uri: 'https://google.example.test/token', ...more })

/** Answers with a token of an hour, or what the test says, and keeps the requests. */
function made(answer: (count: number) => Response | Error = count => Response.json({ access_token: `token-${count}`, expires_in: 3_600 })) {
  const seen: Array<{ url: string; init: RequestInit | undefined }> = []
  const clock = quickClock()
  const access = googleAccess({
    clock,
    env: {},
    fetch: async (url, init) => {
      seen.push({ url: String(url), init })
      const next = answer(seen.length)
      if (next instanceof Error) throw next
      return next
    },
  })
  return { access, seen, clock }
}

describe('access to Google', () => {
  test('the role of the machine: asked at the address of the machine alone, with the header that Google wants', async () => {
    const { access, seen } = made()
    expect(await access.token(null, never)).toBe('token-1')
    expect(seen[0]!.url).toStartWith('http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token')
    expect(new Headers(seen[0]!.init!.headers).get('Metadata-Flavor')).toBe('Google')
  })

  test('a service account: a signed claim that Google can check, for one hour', async () => {
    const { access, seen, clock } = made()
    await access.token(account(), never)
    const form = new URLSearchParams(String(seen[0]!.init!.body))
    const [head, body, signature] = form.get('assertion')!.split('.') as [string, string, string]
    expect(createVerify('RSA-SHA256').update(`${head}.${body}`).verify(keys.publicKey, signature, 'base64url')).toBe(true)
    const claims = JSON.parse(Buffer.from(body, 'base64url').toString()) as Record<string, unknown>
    const now = Math.floor(clock.now().getTime() / 1000)
    expect(claims).toEqual({ iss: 'runtime@example.test', scope: 'https://www.googleapis.com/auth/cloud-platform', aud: 'https://google.example.test/token', iat: now, exp: now + 3_600 })
  })

  test('a token is used until shortly before its end', async () => {
    const { access, seen, clock } = made()
    await access.token(null, never)
    await clock.waitUntil(new Date(clock.now().getTime() + 54 * 60_000))
    expect(await access.token(null, never)).toBe('token-1')
    await clock.waitUntil(new Date(clock.now().getTime() + 2 * 60_000))
    expect(await access.token(null, never)).toBe('token-2')
    expect(seen).toHaveLength(2)
  })

  test('two accounts at the same time: each keeps its token', async () => {
    const { access, seen } = made()
    for (let round = 0; round < 3; round++) {
      expect(await access.token(account(), never)).toBe('token-1')
      expect(await access.token(account({ client_email: 'other@example.test' }), never)).toBe('token-2')
    }
    expect(seen).toHaveLength(2)
  })

  const problemOf = (work: Promise<unknown>) => work.then(() => null, (error: unknown) => error as GoogleAccessProblem)

  test('what goes wrong has a status and a sentence, without the key', async () => {
    const down = () => new Error('connect ECONNREFUSED')
    const cases: Array<[Promise<unknown>, number | null]> = [
      [made(down).access.token(null, never), 401],
      [made(down).access.token(account(), never), null],
      [made(() => Response.json({ error: 'invalid_grant' }, { status: 400 })).access.token(account(), never), 401],
      [made(() => new Response('', { status: 503 })).access.token(account(), never), 503],
      [made(() => new Response('<html>')).access.token(account(), never), 502],
      [made().access.token('not json', never), 401],
      [made().access.token('null', never), 401],
      [made().access.token(JSON.stringify({ client_email: 'x' }), never), 401],
      [made().access.token(account({ private_key: 'MARKER' }), never), 401],
    ]
    for (const [index, [work, status]] of cases.entries()) {
      const problem = await problemOf(work)
      expect([index, problem instanceof GoogleAccessProblem, problem?.status]).toEqual([index, true, status])
      expect(problem!.message).not.toContain('MARKER')
    }
  })

  test('somebody who gives up gets no sentence about a missing role', async () => {
    const stopped = AbortSignal.abort(new Error('given up'))
    const { access } = made(() => new Error('aborted'))
    expect(await problemOf(access.token(null, stopped))).not.toBeInstanceOf(GoogleAccessProblem)
  })
})
