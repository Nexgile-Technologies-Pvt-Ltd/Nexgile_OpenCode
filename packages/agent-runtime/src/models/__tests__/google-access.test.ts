import { afterAll, describe, expect, test } from 'bun:test'
import { createVerify, generateKeyPairSync } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { googleAccess, GoogleAccessProblem } from '../google-access.ts'
import { quickClock } from './setup.ts'

const never = new AbortController().signal
const keys = generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs8', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } })
const account = (more: Record<string, unknown> = {}) =>
  JSON.stringify({ client_email: 'runtime@example.test', private_key: keys.privateKey, private_key_id: 'k1', token_uri: 'https://google.example.test/token', ...more })

/** Answers with a token of an hour, or what the test says, and keeps the requests. */
function made(answer: (count: number) => Response | Error = count => Response.json({ access_token: `token-${count}`, expires_in: 3_600 }), env: Record<string, string | undefined> = {}) {
  const seen: Array<{ url: string; init: RequestInit | undefined }> = []
  const clock = quickClock()
  const access = googleAccess({
    clock,
    env,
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

  test('one that was refused is not given again, and the next one is kept', async () => {
    const { access, seen } = made()
    const first = await access.token(account(), never)
    expect(await access.token(account(), never, { refused: first })).toBe('token-2')
    // somebody else hears of it later, and the new one is not thrown away for that
    expect(await access.token(account(), never, { refused: first })).toBe('token-2')
    expect(seen).toHaveLength(2)
  })

  test('in the name of a person: the claim names them, and each person has a token of their own', async () => {
    const { access, seen } = made()
    expect(await access.token(account(), never, { as: 'ann@example.test' })).toBe('token-1')
    expect(await access.token(account(), never, { as: 'bob@example.test' })).toBe('token-2')
    expect(await access.token(account(), never)).toBe('token-3')
    expect(await access.token(account(), never, { as: 'ann@example.test' })).toBe('token-1')
    const subjects = seen.map(({ init }) => (JSON.parse(Buffer.from(new URLSearchParams(String(init!.body)).get('assertion')!.split('.')[1]!, 'base64url').toString()) as { sub?: string }).sub)
    expect(subjects).toEqual(['ann@example.test', 'bob@example.test', undefined])
  })

  describe('a machine outside of Google, whose file GOOGLE_APPLICATION_CREDENTIALS names', () => {
    const folder = mkdtempSync(join(tmpdir(), 'google-access-'))
    afterAll(() => rmSync(folder, { recursive: true, force: true }))
    const written = (name: string, value: unknown): string => {
      const path = join(folder, name)
      writeFileSync(path, typeof value === 'string' ? value : JSON.stringify(value))
      return path
    }
    const federation = (more: Record<string, unknown> = {}) => ({ type: 'external_account', audience: '//iam.googleapis.com/pools/company', subject_token_type: 'urn:ietf:params:oauth:token-type:jwt', token_url: 'https://sts.example.test/v1/token', credential_source: { file: written('token', 'token-of-the-cluster\n') }, ...more })
    const having = (value: unknown, answer?: Parameters<typeof made>[0]) => made(answer, { GOOGLE_APPLICATION_CREDENTIALS: written('credentials.json', value) })

    test('its own token is exchanged for one of Google, without any key', async () => {
      const { access, seen } = having(federation())
      expect(await access.token(null, never)).toBe('token-1')
      expect(seen.map(({ url }) => url)).toEqual(['https://sts.example.test/v1/token'])
      expect(Object.fromEntries(new URLSearchParams(String(seen[0]!.init!.body)))).toEqual({
        grant_type: 'urn:ietf:params:oauth:grant-type:token-exchange', audience: '//iam.googleapis.com/pools/company', scope: 'https://www.googleapis.com/auth/cloud-platform', requested_token_type: 'urn:ietf:params:oauth:token-type:access_token', subject_token_type: 'urn:ietf:params:oauth:token-type:jwt', subject_token: 'token-of-the-cluster',
      })
    })

    test('and it can act as a service account, for as long as the file says', async () => {
      const answer = (count: number) => (count === 1 ? Response.json({ access_token: 'of-the-pool', expires_in: 3_600 }) : Response.json({ accessToken: 'of-the-account', expireTime: new Date(Date.now() + 86_400_000 * 365).toISOString() }))
      const { access, seen } = having(federation({ service_account_impersonation_url: 'https://iam.example.test/v1/projects/-/serviceAccounts/runtime@example.test:generateAccessToken', service_account_impersonation: { token_lifetime_seconds: 900 } }), answer)
      expect(await access.token(null, never)).toBe('of-the-account')
      expect(new Headers(seen[1]!.init!.headers).get('authorization')).toBe('Bearer of-the-pool')
      expect(JSON.parse(String(seen[1]!.init!.body))).toEqual({ scope: ['https://www.googleapis.com/auth/cloud-platform'], lifetime: '900s' })
    })

    test('its token can lie at an address, inside of an answer', async () => {
      const answer = (count: number) => (count === 1 ? Response.json({ value: 'token-from-the-address' }) : Response.json({ access_token: 'token-2', expires_in: 3_600 }))
      const { access, seen } = having(federation({ credential_source: { url: 'http://127.0.0.1:9/identity', headers: { metadata: 'true' }, format: { type: 'json', subject_token_field_name: 'value' } } }), answer)
      expect(await access.token(null, never)).toBe('token-2')
      expect(new Headers(seen[0]!.init!.headers).get('metadata')).toBe('true')
      expect(new URLSearchParams(String(seen[1]!.init!.body)).get('subject_token')).toBe('token-from-the-address')
    })

    test('the file can be the key of a service account, too', async () => {
      const { access, seen } = having(account({ type: 'service_account' }))
      expect(await access.token(null, never)).toBe('token-1')
      expect(seen[0]!.url).toBe('https://google.example.test/token')
    })

    test('what is wrong with the file is said without anything of it', async () => {
      const broken: Array<[unknown, RegExp]> = [
        ['MARKER', /neither/], [{ type: 'authorized_user', refresh_token: 'MARKER' }, /neither/], [federation({ audience: undefined }), /"audience"/], [federation({ token_url: 'MARKER' }), /"token_url"/],
        [federation({ credential_source: { file: join(folder, 'MARKER') } }), /no token of its own/], [federation({ credential_source: { environment_id: 'aws1', url: undefined } }), /AWS/], [federation({ credential_source: undefined }), /neither in which file/],
      ]
      for (const [value, says] of broken) {
        const { access, seen } = having(value)
        const problem = await access.token(null, never).then(() => null, (error: unknown) => error as GoogleAccessProblem)
        expect(problem).toBeInstanceOf(GoogleAccessProblem)
        expect([says.test(problem!.message), problem!.message]).toEqual([true, problem!.message])
        expect(problem!.message).not.toContain('MARKER')
        expect([problem!.status, seen.length]).toEqual([401, 0])
      }
      const gone = made(undefined, { GOOGLE_APPLICATION_CREDENTIALS: join(folder, 'MARKER.json') })
      expect(String(await gone.access.token(null, never).catch((error: Error) => error.message))).toBe('The file that GOOGLE_APPLICATION_CREDENTIALS names cannot be read.')
    })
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
