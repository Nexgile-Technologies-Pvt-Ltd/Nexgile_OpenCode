/**
 * RUN-19 step 2: the runner's GitLab client. The token header and the project path encoded once; 429 and 5xx tried
 * again at most 3 times after `Retry-After` (seconds or a date, at most 30 s) or 1, 2, 4 s; nothing else retried;
 * a timeout and a refused connection; at most 4 calls in flight; GitLab's error text and code; `GET /user`; one
 * `gitlab.request` line per try without the token or the path.
 */
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { clearSecretValues, registerSecretValue, setLogWriters } from '../../log.ts'
import { HOST_MAX_RETRY_AFTER_MS, retryAfterMs } from '../../host-rest.ts'
import { GitLabApiError, GitLabClient, projectPathOf } from '../client.ts'

const API = 'https://gitlab.example.com/api/v4'
const TOKEN = `gl-client-token-${'q'.repeat(24)}`

const lines: string[] = []
let restore: () => void
beforeEach(() => {
  lines.length = 0
  restore = setLogWriters({ info: l => lines.push(l), warn: l => lines.push(l), error: l => lines.push(l) })
})
afterEach(() => {
  restore()
  clearSecretValues()
})

/** The `gitlab.request` lines written, parsed. */
function requestLines(): Array<Record<string, unknown>> {
  const out: Array<Record<string, unknown>> = []
  for (const l of lines) {
    const m = /^\S+ (\w+)\s+gitlab\.request (\{.*\})$/.exec(l)
    if (m) out.push({ ...(JSON.parse(m[2]!) as Record<string, unknown>), level: m[1]!.toLowerCase() })
  }
  return out
}

interface Seen { url: string; method: string; headers: Headers; body: string | null; redirect: RequestInit['redirect'] }

/** A client whose fetch answers `respond(n, seen)`; sleeps are recorded, not waited. */
function client(respond: (n: number, seen: Seen) => Response | Promise<Response>, opts: { token?: string | null; timeoutMs?: number } = {}) {
  const seen: Seen[] = []
  const sleeps: number[] = []
  const tokenAsks: Array<[string, string | undefined]> = []
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const s: Seen = { url: String(input), method: init?.method ?? 'GET', headers: new Headers(init?.headers), body: (init?.body as string | undefined) ?? null, redirect: init?.redirect }
    seen.push(s)
    return respond(seen.length, s)
  }) as typeof fetch
  const c = new GitLabClient(async (apiBase, projectPath) => {
    tokenAsks.push([apiBase, projectPath])
    return opts.token === undefined ? TOKEN : opts.token
  }, { fetch: fetchImpl, sleep: async ms => { sleeps.push(ms) }, random: () => 0.5, now: () => Date.parse('2026-12-04T10:00:00Z'), timeoutMs: opts.timeoutMs })
  return { c, seen, sleeps, tokenAsks }
}

const json = (status: number, body: unknown, headers: Record<string, string> = {}) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } })

describe('GitLabClient.request', () => {
  test('sends the token header, encodes the project path once, never follows a redirect, and answers the parsed body', async () => {
    const { c, seen, tokenAsks } = client(() => json(200, { id: 7, path_with_namespace: 'acme/platform/api' }))
    const a = await c.request('get_project', `${API}/`, 'GET', projectPathOf({ projectPath: 'acme/platform/api' }), undefined, 'acme/platform/api')
    expect(a.json).toEqual({ id: 7, path_with_namespace: 'acme/platform/api' })
    expect(seen[0]!.url).toBe(`${API}/projects/acme%2Fplatform%2Fapi`)
    expect(seen[0]!.headers.get('private-token')).toBe(TOKEN)
    expect(seen[0]!.headers.get('authorization')).toBeNull()
    expect(seen[0]!.redirect).toBe('manual')
    expect(tokenAsks).toEqual([[`${API}/`, 'acme/platform/api']])
    // A body goes as JSON
    const { c: c2, seen: seen2 } = client(() => json(201, { iid: 3 }))
    await c2.request('create_mr', API, 'POST', '/projects/acme%2Fx/merge_requests', { source_branch: 'b', target_branch: 'main', title: 't' })
    expect(seen2[0]!.method).toBe('POST')
    expect(seen2[0]!.headers.get('content-type')).toBe('application/json')
    expect(JSON.parse(seen2[0]!.body!)).toEqual({ source_branch: 'b', target_branch: 'main', title: 't' })
  })

  test('says which token GitLab refused, and nothing of one that may not do it (LST)', async () => {
    const refused: string[] = []
    for (const status of [200, 401, 403, 404]) {
      const c = new GitLabClient(async () => TOKEN, { fetch: (async () => json(status, { message: 'x' })) as unknown as typeof fetch, sleep: async () => {}, onRefused: token => refused.push(`${status} ${token}`) })
      await c.request('get_project', API, 'GET', '/projects/acme%2Fx').catch(() => {})
    }
    expect(refused).toEqual([`401 ${TOKEN}`])
  })

  test('429 waits Retry-After (seconds, then a date) and tries again; one line per try', async () => {
    const { c, seen, sleeps } = client(n => n === 1 ? json(429, { message: 'Retry later' }, { 'retry-after': '7' }) : n === 2 ? json(429, {}, { 'retry-after': 'Fri, 04 Dec 2026 10:00:03 GMT' }) : json(200, { ok: true }))
    expect((await c.request('list_mrs', API, 'GET', '/projects/a%2Fb/merge_requests')).json).toEqual({ ok: true })
    expect(seen).toHaveLength(3)
    expect(sleeps).toEqual([7_000, 3_000])
    expect(requestLines().map(l => [l.op, l.host, l.status, l.attempt, l.result, l.level])).toEqual([
      ['list_mrs', 'gitlab.example.com', 429, 1, 'rate_limited', 'warn'],
      ['list_mrs', 'gitlab.example.com', 429, 2, 'rate_limited', 'warn'],
      ['list_mrs', 'gitlab.example.com', 200, 3, 'ok', 'info'],
    ])
  })

  test('5xx is tried 3 more times with a jittered 1, 2, 4 s backoff, then throws with GitLab\'s status and text', async () => {
    const { c, seen, sleeps } = client(() => json(502, { message: '502 Bad Gateway' }))
    const error = await c.request('mr_get', API, 'GET', '/projects/a%2Fb/merge_requests/1').catch(e => e)
    expect(error).toBeInstanceOf(GitLabApiError)
    expect(error).toMatchObject({ op: 'mr_get', status: 502, message: '502 Bad Gateway' })
    expect(seen).toHaveLength(4)
    expect(sleeps).toEqual([750, 1_500, 3_000])
    expect(requestLines().map(l => l.result)).toEqual(['server_error', 'server_error', 'server_error', 'server_error'])
  })

  test('a write is not sent again after a 5xx or a timeout (GitLab may have done it), only after a 429', async () => {
    const { c, seen } = client(() => json(502, { message: '502 Bad Gateway' }))
    const error = await c.request('mr_merge', API, 'PUT', '/projects/a%2Fb/merge_requests/1/merge', { sha: 'a'.repeat(40) }).catch(e => e)
    expect(error).toMatchObject({ op: 'mr_merge', status: 502 })
    expect(seen).toHaveLength(1)
    const answers = [json(429, { message: 'Retry later' }), json(201, { iid: 1 })]
    const { c: c2, seen: seen2 } = client(() => answers.shift()!)
    expect((await c2.request('mr_create', API, 'POST', '/projects/a%2Fb/merge_requests', { title: 't' })).status).toBe(201)
    expect(seen2).toHaveLength(2)
  })

  test('4xx other than 429 is not tried again; GitLab\'s message (a string, a list or a field map) and error code are kept', async () => {
    const cases: Array<[number, unknown, string, string | undefined]> = [
      [409, { message: 'SHA does not match HEAD of source branch: abc' }, 'SHA does not match HEAD of source branch: abc', undefined],
      [403, { error: 'insufficient_scope', error_description: 'The request requires higher privileges than provided by the access token.', scope: 'api' }, 'The request requires higher privileges than provided by the access token.', 'insufficient_scope'],
      [400, { message: { source_branch: ['is invalid'], title: ['can\'t be blank'] } }, "source_branch is invalid; title can't be blank", undefined],
      [422, { message: ['Branch cannot be merged'] }, 'Branch cannot be merged', undefined],
      [404, null, 'GitLab answered 404', undefined],
      [302, null, 'GitLab answered 302', undefined],
    ]
    for (const [status, body, message, code] of cases) {
      const { c, seen } = client(() => (body === null ? new Response(null, { status, headers: status === 302 ? { location: 'https://elsewhere.example.com/' } : {} }) : json(status, body)))
      const error = await c.request('op_x', API, 'GET', '/x').catch(e => e) as GitLabApiError
      expect(seen).toHaveLength(1)
      expect([error.status, error.message, error.code]).toEqual([status, message, code])
    }
    expect(requestLines().every(l => l.result === 'refused' && l.attempt === 1)).toBe(true)
  })

  test('a call that takes longer than the timeout is a timeout, a refused connection unreachable; both are tried again', async () => {
    const slow = client((_, s) => new Promise<Response>((_, reject) => {
      // A fetch that honours the abort signal, as Bun's does
      const timer = setTimeout(() => reject(new Error('never')), 5_000)
      void s
      setTimeout(() => { clearTimeout(timer); reject(Object.assign(new Error('The operation timed out.'), { name: 'TimeoutError' })) }, 20)
    }), { timeoutMs: 20 })
    const timedOut = await slow.c.request('get_project', API, 'GET', '/projects/a%2Fb').catch(e => e) as GitLabApiError
    expect([timedOut.status, timedOut.code, timedOut.message]).toEqual([null, 'timeout', 'GitLab did not answer within 0 s.'])
    expect(slow.seen).toHaveLength(4)
    const down = client(() => { throw new TypeError('Unable to connect. Is the computer able to access the url?') })
    const unreachable = await down.c.request('get_project', API, 'GET', '/projects/a%2Fb').catch(e => e) as GitLabApiError
    expect([unreachable.status, unreachable.code, unreachable.message]).toEqual([null, 'unreachable', 'GitLab could not be reached.'])
    expect(down.seen).toHaveLength(4)
    expect(requestLines().map(l => l.result)).toEqual(['timeout', 'timeout', 'timeout', 'timeout', 'unreachable', 'unreachable', 'unreachable', 'unreachable'])
  })

  test('a real timeout against a server that never answers', async () => {
    const server = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: () => new Promise<Response>(() => {}) })
    try {
      const c = new GitLabClient(async () => TOKEN, { timeoutMs: 300, retries: 0 })
      const started = Date.now()
      const error = await c.request('get_project', `http://127.0.0.1:${server.port}/api/v4`, 'GET', '/projects/1').catch(e => e) as GitLabApiError
      expect(error.code).toBe('timeout')
      expect(Date.now() - started).toBeLessThan(3_000)
    } finally {
      server.stop(true)
    }
  })

  test('no token for the project: nothing is sent', async () => {
    const { c, seen } = client(() => json(200, {}), { token: null })
    const error = await c.request('get_project', API, 'GET', '/projects/a%2Fb', undefined, 'a/b').catch(e => e) as GitLabApiError
    expect([error.status, error.code, error.message]).toEqual([null, 'no_token', 'GitLab access is not available for this project.'])
    expect(seen).toHaveLength(0)
  })

  test('at most 4 calls in flight; later ones wait their turn and all finish', async () => {
    let inFlight = 0
    let most = 0
    const releases: Array<() => void> = []
    const { c } = client(() => new Promise<Response>(resolve => {
      inFlight++
      most = Math.max(most, inFlight)
      releases.push(() => { inFlight--; resolve(json(200, {})) })
    }))
    const all = Promise.all(Array.from({ length: 10 }, (_, i) => c.request(`op_${i}`, API, 'GET', '/x')))
    for (let round = 0; round < 10; round++) {
      await Bun.sleep(5)
      expect(c.inFlightNow()).toBeLessThanOrEqual(4)
      releases.shift()?.()
    }
    while (releases.length) {
      await Bun.sleep(5)
      releases.shift()?.()
    }
    expect(await all).toHaveLength(10)
    expect(most).toBe(4)
    expect(c.inFlightNow()).toBe(0)
  })

  test('no log line holds the token or the path', async () => {
    registerSecretValue(TOKEN)
    const { c } = client(n => (n === 1 ? json(500, { message: `echo ${TOKEN}` }) : json(200, {})))
    await c.request('get_file', API, 'GET', '/projects/secret-group%2Fsecret-project/repository/files/a.md?ref=main')
    const text = lines.join('\n')
    expect(text).not.toContain(TOKEN)
    expect(text).not.toContain('secret-group')
    expect(text).not.toContain('a.md')
  })
})

describe('GitLabClient.currentUser and the helpers', () => {
  test("GET /user: the bot's name and e-mail; public_email when email is hidden; no username throws", async () => {
    const { c, seen } = client(() => json(200, { id: 9, username: 'project_42_bot_5f0c', name: 'Nexgile', email: 'project_42_bot_5f0c@noreply.gitlab.example.com' }))
    expect(await c.currentUser(API)).toEqual({ username: 'project_42_bot_5f0c', name: 'Nexgile', email: 'project_42_bot_5f0c@noreply.gitlab.example.com' })
    expect(seen[0]!.url).toBe(`${API}/user`)
    expect(await client(() => json(200, { username: 'u1', name: '', public_email: 'u1@example.com' })).c.currentUser(API)).toEqual({ username: 'u1', name: 'u1', email: 'u1@example.com' })
    expect(await client(() => json(200, { username: 'u2', name: 'U Two' })).c.currentUser(API)).toEqual({ username: 'u2', name: 'U Two', email: null })
    expect(await client(() => json(200, { name: 'x' })).c.currentUser(API).catch(e => (e as Error).message)).toBe('GitLab did not say who the token belongs to.')
  })

  test('retryAfterMs reads seconds and HTTP dates, caps at 30 s, ignores anything else; projectPathOf encodes once', () => {
    const now = Date.parse('2026-12-04T10:00:00Z')
    expect(retryAfterMs('12', now)).toBe(12_000)
    expect(retryAfterMs(' 3 ', now)).toBe(3_000)
    expect(retryAfterMs('3600', now)).toBe(HOST_MAX_RETRY_AFTER_MS)
    expect(retryAfterMs('Fri, 04 Dec 2026 10:00:10 GMT', now)).toBe(10_000)
    expect(retryAfterMs('Fri, 04 Dec 2026 09:00:00 GMT', now)).toBe(0)
    expect(retryAfterMs('soon', now)).toBeNull()
    expect(retryAfterMs(null, now)).toBeNull()
    expect(projectPathOf({ projectPath: 'g/sub/p.x' })).toBe('/projects/g%2Fsub%2Fp.x')
    expect(projectPathOf({ projectPath: 'g/a%b' })).toBe('/projects/g%2Fa%25b')
  })
})
