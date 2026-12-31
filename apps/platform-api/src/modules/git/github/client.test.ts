/**
 * PLT-05 step 6: the GitHub client on a scripted `fetch`. GitHub's headers, pagination through `Link` (and never to
 * another host), the four error classes, rate limits (`x-ratelimit-remaining: 0`, `retry-after`, a bare 429), the
 * 10 s timeout, the metrics, and that no credential reaches an error message.
 */
import { describe, expect, test } from 'bun:test'
import { createHttpMetrics, MetricsRegistry } from '../../../observability/metrics.ts'
import {
  GITHUB_API_VERSION,
  GitHubAuthError,
  GitHubClient,
  GitHubNotFoundError,
  GitHubRateLimitError,
  GitHubRequestError,
  isGitHubUnavailable,
  nextLink,
  rateLimitOf,
} from './client.ts'

const API = 'https://api.github.test'
const WEB = 'https://github.test'
const NOW = Date.UTC(2026, 10, 29, 12, 0, 0)

interface Seen {
  url: string
  method: string
  headers: Record<string, string>
  body: string | null
}

function scripted(answers: Array<(seen: Seen) => Response | Promise<Response>>) {
  const seen: Seen[] = []
  let i = 0
  const fetchImpl = (async (input: URL | string, init?: RequestInit) => {
    const s: Seen = {
      url: String(input),
      method: init?.method ?? 'GET',
      headers: Object.fromEntries(Object.entries((init?.headers ?? {}) as Record<string, string>).map(([k, v]) => [k.toLowerCase(), v])),
      body: typeof init?.body === 'string' ? init.body : null,
    }
    seen.push(s)
    const answer = answers[Math.min(i++, answers.length - 1)]!
    return answer(s)
  }) as unknown as typeof fetch
  return { seen, fetchImpl }
}

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) => () => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } })

function client(answers: Array<(seen: Seen) => Response | Promise<Response>>, opts: { timeoutMs?: number } = {}) {
  const { seen, fetchImpl } = scripted(answers)
  const registry = new MetricsRegistry()
  const metrics = createHttpMetrics(registry)
  const c = new GitHubClient({ apiUrl: `${API}/`, webUrl: WEB, metrics, now: () => NOW, fetch: fetchImpl, ...opts })
  return { c, seen, registry }
}

describe('requests', () => {
  test("GitHub's media type, the pinned API version, the user agent; Bearer for a JWT, token for a token, nothing for none", async () => {
    const { c, seen } = client([json({ ok: 1 })])
    await c.request({ endpoint: 'app', path: '/app', auth: { kind: 'jwt', jwt: 'eyJ.jwt.sig' } })
    await c.request({ endpoint: 'repo', path: '/repos/o/r', auth: { kind: 'token', token: 'ghs_abc' } })
    await c.request({ endpoint: 'user', path: '/users/x', auth: { kind: 'none' }, query: { per_page: 100, skip: undefined } })
    expect(seen[0]!.headers).toMatchObject({ accept: 'application/vnd.github+json', 'x-github-api-version': GITHUB_API_VERSION, 'user-agent': 'nexgile-platform-api', authorization: 'Bearer eyJ.jwt.sig' })
    expect(seen[1]!.headers.authorization).toBe('token ghs_abc')
    expect(seen[2]!.headers.authorization).toBeUndefined()
    expect(seen[2]!.url).toBe(`${API}/users/x?per_page=100`)
    expect(GITHUB_API_VERSION).toMatch(/^\d{4}-\d{2}-\d{2}$/)
  })

  test('a JSON body is sent as JSON; the web host answers JSON for the code exchange', async () => {
    const { c, seen } = client([json({ access_token: 'ghu_x' })])
    await c.request({ endpoint: 'oauth', method: 'POST', base: 'web', path: '/login/oauth/access_token', auth: { kind: 'none' }, json: { code: 'c' } })
    expect(seen[0]!.url).toBe(`${WEB}/login/oauth/access_token`)
    expect(seen[0]!.headers).toMatchObject({ accept: 'application/json', 'content-type': 'application/json' })
    expect(seen[0]!.body).toBe('{"code":"c"}')
  })

  test('a 2xx that is not JSON is a retryable request error; a 204 with no body is fine', async () => {
    const { c } = client([() => new Response('<html>', { status: 200 }), () => new Response(null, { status: 204 })])
    const err = await c.request({ endpoint: 'x', path: '/x', auth: { kind: 'none' } }).catch((e) => e)
    expect(err).toBeInstanceOf(GitHubRequestError)
    expect(err.retryable).toBe(true)
    expect((await c.request({ endpoint: 'x', path: '/x', auth: { kind: 'none' } })).status).toBe(204)
  })
})

describe('errors', () => {
  test('401 and a 403 without a rate limit are auth errors; 404 not found; 422 is not retryable; 5xx and 408 are', async () => {
    const { c } = client([
      json({ message: 'Bad credentials' }, 401),
      json({ message: 'Resource not accessible by integration' }, 403),
      json({ message: 'Not Found' }, 404),
      json({ message: 'Validation Failed' }, 422),
      json({ message: 'Server Error' }, 502),
      json({}, 408),
    ])
    const call = () => c.request({ endpoint: 'e', path: '/e', auth: { kind: 'none' } }).catch((e) => e)
    const e401 = await call()
    expect(e401).toBeInstanceOf(GitHubAuthError)
    expect(e401.status).toBe(401)
    expect(e401.message).toBe('Bad credentials')
    expect(await call()).toBeInstanceOf(GitHubAuthError)
    expect(await call()).toBeInstanceOf(GitHubNotFoundError)
    const e422 = await call()
    expect(e422).toBeInstanceOf(GitHubRequestError)
    expect(e422.retryable).toBe(false)
    expect(isGitHubUnavailable(e422)).toBe(false)
    const e502 = await call()
    expect(e502.retryable).toBe(true)
    expect(isGitHubUnavailable(e502)).toBe(true)
    expect((await call()).retryable).toBe(true)
  })

  test("a JWT that GitHub refuses is made once more by GitHub's time, and only once; a refusal without another time stays one", async () => {
    const expired = json({ message: "'Expiration time' claim ('exp') must be a numeric value representing the future time at which the assertion expires" }, 401, { date: new Date(NOW - 600_000).toUTCString() })
    const times: number[] = []
    const auth = (another: string | null) => ({ kind: 'jwt' as const, jwt: 'first', again: async (at: number) => { times.push(at); return another } })
    const good = client([expired, json({ token: 'x' })])
    expect((await good.c.request<{ token: string }>({ endpoint: 'e', method: 'POST', path: '/x', json: { a: 1 }, auth: auth('second') })).data.token).toBe('x')
    expect(good.seen.map((s) => [s.method, s.headers.authorization, s.body])).toEqual([['POST', 'Bearer first', '{"a":1}'], ['POST', 'Bearer second', '{"a":1}']])
    const bad = client([expired])
    await expect(bad.c.request({ endpoint: 'e', path: '/x', auth: auth('second') })).rejects.toBeInstanceOf(GitHubAuthError)
    expect(bad.seen).toHaveLength(2)
    const other = client([json({ message: 'Bad credentials' }, 401)])
    await expect(other.c.request({ endpoint: 'e', path: '/x', auth: auth(null) })).rejects.toBeInstanceOf(GitHubAuthError)
    expect(other.seen).toHaveLength(1)
    expect(times).toEqual([NOW - 600_000, NOW - 600_000, Number.NaN])
  })

  test('a repository without a commit is a repository whose branch is not there; another 409 is not', async () => {
    const { c } = client([json({ message: 'Git Repository is empty.' }, 409), json({ message: 'Reference update failed' }, 409)])
    const call = () => c.request({ endpoint: 'git.ref', path: '/repos/acme/new/git/ref/tags/v1', auth: { kind: 'none' } }).catch((e) => e)
    const empty = await call()
    expect(empty).toBeInstanceOf(GitHubNotFoundError)
    expect(empty.status).toBe(409)
    expect(await call()).toBeInstanceOf(GitHubRequestError)
  })

  test('no answer is a retryable request error; a timeout says so', async () => {
    const { c } = client([
      () => {
        throw new TypeError('connect ECONNREFUSED 127.0.0.1:9')
      },
    ])
    const err = await c.request({ endpoint: 'e', path: '/e', auth: { kind: 'none' } }).catch((e) => e)
    expect(err).toBeInstanceOf(GitHubRequestError)
    expect(err.retryable).toBe(true)
    expect(err.status).toBeNull()
    expect(err.message).toContain('could not be reached')
  })

  test('the 10 s timeout aborts a call that never answers (a fetch that honours the signal)', async () => {
    const fetchImpl = ((_: unknown, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(Object.assign(new Error('timed out'), { name: 'TimeoutError' })))
      })) as unknown as typeof fetch
    const c = new GitHubClient({ apiUrl: API, webUrl: WEB, fetch: fetchImpl, timeoutMs: 30 })
    const err = await c.request({ endpoint: 'e', path: '/e', auth: { kind: 'none' } }).catch((e) => e)
    expect(err).toBeInstanceOf(GitHubRequestError)
    expect(err.message).toBe('GitHub did not answer within 30 ms')
    expect(err.retryable).toBe(true)
  })

  test('an error message never carries a token, JWT or secret GitHub echoes back', async () => {
    const leaked = 'ghs_16C7e42F292c6912E7710c838347Ae178B4a' // gitleaks:allow: a test value, not a secret (OPS-05)
    const { c } = client([json({ message: `token ${leaked} is invalid` }, 401)])
    const err = await c.request({ endpoint: 'e', path: '/e', auth: { kind: 'token', token: leaked } }).catch((e) => e)
    expect(err.message).not.toContain(leaked)
    expect(String(err.stack)).not.toContain(leaked)
  })
})

describe('rate limits', () => {
  test('rateLimitOf: x-ratelimit-remaining 0 waits for x-ratelimit-reset; retry-after wins; a bare 429 waits 60 s; a 403 without either is not one', () => {
    const h = (o: Record<string, string>) => new Headers(o)
    const reset = Math.floor(NOW / 1000) + 600
    expect(rateLimitOf(403, h({ 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(reset) }), NOW)).toBe(reset * 1000)
    expect(rateLimitOf(429, h({ 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(reset) }), NOW)).toBe(reset * 1000)
    expect(rateLimitOf(403, h({ 'retry-after': '30', 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(reset) }), NOW)).toBe(NOW + 30_000)
    expect(rateLimitOf(429, h({}), NOW)).toBe(NOW + 60_000)
    expect(rateLimitOf(403, h({}), NOW)).toBeNull()
    expect(rateLimitOf(403, h({ 'x-ratelimit-remaining': '12' }), NOW)).toBeNull()
    expect(rateLimitOf(500, h({ 'retry-after': '5' }), NOW)).toBeNull()
    // a reset in the past or a broken one never makes a negative wait
    expect(rateLimitOf(403, h({ 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(reset - 3600) }), NOW)).toBe(NOW)
    expect(rateLimitOf(403, h({ 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': 'soon' }), NOW)).toBe(NOW + 60_000)
    expect(rateLimitOf(403, h({ 'retry-after': 'Wed, 21 Oct 2026 07:28:00 GMT', 'x-ratelimit-remaining': '0' }), NOW)).toBe(NOW + 60_000)
  })

  test('a rate-limited answer is a GitHubRateLimitError with the reset time and retryAfterSeconds; the gauge shows the remaining calls', async () => {
    const reset = Math.floor(NOW / 1000) + 90
    const { c, registry } = client([
      json({ id: 1 }, 200, { 'x-ratelimit-remaining': '4999' }),
      json({ message: 'API rate limit exceeded' }, 403, { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(reset) }),
    ])
    await c.request({ endpoint: 'installation.repositories', path: '/installation/repositories', auth: { kind: 'token', token: 'ghs_x' }, rateLimitKey: '42' })
    const err = await c.request({ endpoint: 'installation.repositories', path: '/installation/repositories', auth: { kind: 'token', token: 'ghs_x' }, rateLimitKey: '42' }).catch((e) => e)
    expect(err).toBeInstanceOf(GitHubRateLimitError)
    expect(err.resetAt).toBe(reset * 1000)
    expect(err.retryAfterSeconds(NOW)).toBe(90)
    expect(err.retryAfterSeconds(reset * 1000 + 5000)).toBe(1)
    expect(isGitHubUnavailable(err)).toBe(true)
    const text = registry.render()
    expect(text).toContain('github_rate_limit_remaining{installation="42"} 0')
    expect(text).toContain('github_api_requests_total{endpoint="installation.repositories",status="200"} 1')
    expect(text).toContain('github_api_requests_total{endpoint="installation.repositories",status="403"} 1')
  })
})

describe('pagination', () => {
  test('follows Link rel="next" until there is none; the query is sent once, the next URL as GitHub gave it', async () => {
    const { c, seen } = client([
      json({ repositories: [{ id: 1 }, { id: 2 }] }, 200, { link: `<${API}/installation/repositories?per_page=2&page=2>; rel="next", <${API}/installation/repositories?per_page=2&page=3>; rel="last"` }),
      json({ repositories: [{ id: 3 }, { id: 4 }] }, 200, { link: `<${API}/installation/repositories?per_page=2&page=1>; rel="prev", <${API}/installation/repositories?per_page=2&page=3>; rel="next"` }),
      json({ repositories: [{ id: 5 }] }, 200, { link: `<${API}/installation/repositories?per_page=2&page=2>; rel="prev"` }),
    ])
    const items = await c.paginate<{ repositories: Array<{ id: number }> }, { id: number }>({ endpoint: 'r', path: '/installation/repositories', auth: { kind: 'token', token: 't' }, query: { per_page: 2 } }, (p) => p.repositories)
    expect(items.map((i) => i.id)).toEqual([1, 2, 3, 4, 5])
    expect(seen.map((s) => s.url)).toEqual([
      `${API}/installation/repositories?per_page=2`,
      `${API}/installation/repositories?per_page=2&page=2`,
      `${API}/installation/repositories?per_page=2&page=3`,
    ])
  })

  test('a page without items adds nothing; more pages than the limit is an error, not a silent cut', async () => {
    const loop = json([], 200, { link: `<${API}/x?page=2>; rel="next"` })
    const { c } = client([loop])
    const err = await c.paginate({ endpoint: 'x', path: '/x', auth: { kind: 'none' } }, () => undefined, 3).catch((e) => e)
    expect(err).toBeInstanceOf(GitHubRequestError)
    expect(err.message).toBe('more than 3 pages')
  })

  test('a Link to another host is refused before it is fetched (the token would go with it)', async () => {
    const { c, seen } = client([json([{ id: 1 }], 200, { link: '<https://evil.test/steal?page=2>; rel="next"' })])
    const err = await c.paginate<Array<{ id: number }>, { id: number }>({ endpoint: 'x', path: '/x', auth: { kind: 'token', token: 'ghs_secret' } }, (p) => p).catch((e) => e)
    expect(err).toBeInstanceOf(GitHubRequestError)
    expect(err.message).toContain('another host')
    expect(seen.length).toBe(1)
  })

  test('nextLink reads rel="next" in any position, with or without quotes', () => {
    expect(nextLink(null)).toBeNull()
    expect(nextLink('<https://a/x?page=3>; rel="last"')).toBeNull()
    expect(nextLink('<https://a/x?page=3>; rel="last", <https://a/x?page=2>; rel="next"')).toBe('https://a/x?page=2')
    expect(nextLink('<https://a/x?page=2>; rel=next')).toBe('https://a/x?page=2')
  })
})

describe('a repository that has another name now', () => {
  const moved = (to: string, status = 301) => () => new Response(JSON.stringify({ message: 'Moved Permanently', url: to }), { status, headers: { location: to } })

  test('GitHub leads to it: the same request is made there, with its method, body and token', async () => {
    for (const status of [301, 302, 307, 308]) {
      const { seen, fetchImpl } = scripted([moved(`${API}/repositories/7/pulls`, status), () => Response.json({ number: 3 }, { status: 201 })])
      const c = new GitHubClient({ apiUrl: API, webUrl: WEB, fetch: fetchImpl })
      const res = await c.request({ endpoint: 'pulls.create', method: 'POST', path: '/repos/acme/old/pulls', json: { title: 'A' }, auth: { kind: 'token', token: 'ghs_x' } })
      expect(res.data).toEqual({ number: 3 })
      expect(seen.map((s) => [s.method, s.url, s.body, s.headers.authorization])).toEqual([
        ['POST', `${API}/repos/acme/old/pulls`, '{"title":"A"}', 'token ghs_x'],
        ['POST', `${API}/repositories/7/pulls`, '{"title":"A"}', 'token ghs_x'],
      ])
    }
  })

  test('never to another host, not in a circle, and not at the sign-in', async () => {
    const token = { kind: 'token', token: 'ghs_x' } as const
    const away = scripted([moved('https://evil.test/repos/acme/new')])
    const err = await new GitHubClient({ apiUrl: API, webUrl: WEB, fetch: away.fetchImpl }).request({ endpoint: 'repos.get', path: '/repos/acme/old', auth: token }).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(GitHubRequestError)
    expect(away.seen.length).toBe(1)

    const circle = scripted([moved(`${API}/repos/acme/old`)])
    expect(await new GitHubClient({ apiUrl: API, webUrl: WEB, fetch: circle.fetchImpl }).request({ endpoint: 'repos.get', path: '/repos/acme/old', auth: token }).catch((e: unknown) => e)).toBeInstanceOf(GitHubRequestError)
    expect(circle.seen.length).toBe(4)

    const signIn = scripted([moved(`${WEB}/login`)])
    await new GitHubClient({ apiUrl: API, webUrl: WEB, fetch: signIn.fetchImpl }).request({ endpoint: 'oauth.token', base: 'web', method: 'POST', path: '/login/oauth/access_token', auth: { kind: 'none' } }).catch(() => null)
    expect(signIn.seen.length).toBe(1)
  })
})
