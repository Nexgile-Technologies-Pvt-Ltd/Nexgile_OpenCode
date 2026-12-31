/**
 * The Cloudflare Worker of infra/cloudflare/worker/site.ts (ADR 0015) answers like `web:serve`
 * (apps/web/scripts/serve-dist.ts), as cdn-functions.test.ts shows for CloudFront: the same paths are served, refused
 * or answered with the fallback document, with the same headers from `_headers.json`. On the app's host it passes the
 * API's paths to platform-api with the edge secret and the caller's address, and nothing else it was not given.
 *
 *   bun test scripts/__tests__/cloudflare-site-worker.test.ts
 */
import { afterAll, afterEach, describe, expect, it } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { dirname, join, resolve } from 'path'
import { headerPatternMatches, headersForPath } from '../../apps/web/build/security-headers.ts'
import { answerStatic, loadSite } from '../../apps/web/scripts/serve-dist.ts'
import worker, { EDGE_SECRET_HEADER, type Env, fileFor, forgetHeadersTable, headersFor, isApiPath, MAX_BODY_BYTES, matches, PREVIEW_HOST_HEADER, SITES as WORKER_SITES } from '../../infra/cloudflare/worker/site.ts'
import { ASSET_LIMIT_BYTES, PART_BYTES, prepareAssets } from '../deploy/cloudflare-assets.ts'
import { SITES } from './fixtures/cdn-sites.ts'

const ROOT = resolve(import.meta.dir, '..', '..')
const dirs: string[] = []
afterAll(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true })
})
afterEach(() => forgetHeadersTable())

function build(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), 'nexgile-cf-'))
  dirs.push(dir)
  for (const [path, body] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true })
    writeFileSync(join(dir, path), body)
  }
  return dir
}

/** The assets binding: exactly the build's files, each with a cookie a misconfigured store could add. */
function assets(files: Record<string, string>): NonNullable<Env['ASSETS']> & { asked: string[] } {
  const asked: string[] = []
  return {
    asked,
    async fetch(request: Request) {
      const key = decodeURIComponent(new URL(request.url).pathname).slice(1)
      asked.push(`${request.method} /${key}`)
      const body = key in files ? (files[key] as string) : null
      if (body === null) return new Response('no such asset', { status: 404 })
      const etag = `"${key.length}-${body.length}"`
      const headers = { 'Content-Type': key.endsWith('.json') ? 'application/json' : 'application/x-test', ETag: etag, 'Set-Cookie': 'x=1', 'Cache-Control': 'public, max-age=0, must-revalidate' }
      if (request.headers.get('If-None-Match') === etag) return new Response(null, { status: 304, headers })
      return new Response(request.method === 'HEAD' ? null : body, { status: 200, headers })
    },
  }
}

const BUCKETS = { 'web-static': 'app', 'web-frames': 'frames' } as const

describe('the Cloudflare Worker answers the build like web:serve', () => {
  for (const [bucket, s] of Object.entries(SITES)) {
    const name = BUCKETS[bucket as keyof typeof BUCKETS]
    const tableJson = `${JSON.stringify(s.table, null, 2)}\n`
    const files = { ...s.files, '_headers.json': tableJson }
    const site = loadSite(build(files), s.fallback !== null)
    const env = (): Env => ({ SITE: name, ASSETS: assets(files) })

    it(`${bucket}: its documents are the contract's`, () => {
      expect([WORKER_SITES[name]?.root, WORKER_SITES[name]?.fallback]).toEqual([s.root, s.fallback])
    })

    for (const path of s.paths) {
      it(`${bucket} ${path}`, async () => {
        const got = await worker.fetch(new Request(`https://site.test${path}`), env())
        // RFC 9116's file, the one dot path both serve (launch check G06)
        if (path === '/.well-known/security.txt') expect(got.status).toBe(200)
        const local = answerStatic(site, new Request(`http://127.0.0.1${path}`))
        expect(got.status).toBe(local.status)
        // every header of the table, on a refusal too (a 404 page is a document like any other), but for how long it
        // is kept: a refusal is never kept, whatever the table gives a file at that path
        const table = Object.fromEntries(Object.entries(headersForPath(s.table, new URL(`https://site.test${path}`).pathname)).map(([k, v]) => [k.toLowerCase(), v]))
        for (const [header, value] of Object.entries(table)) {
          if (header === 'cache-control' && got.status !== 200) continue
          expect({ path, header, value: got.headers.get(header) }).toEqual({ path, header, value })
        }
        if (got.status !== 200) expect({ path, cache: got.headers.get('cache-control') }).toEqual({ path, cache: 'no-cache' })
        if (local.status !== 200) return
        expect(await got.text()).toBe(await local.text())
        // Content-Type comes from the file's type (the assets' own) unless the table sets it.
        const tableSetsType = 'content-type' in table
        const localHeaders = Object.fromEntries([...local.headers].filter(([header]) => header !== 'content-type' || tableSetsType))
        const workerHeaders = Object.fromEntries([...got.headers].filter(([header]) => header in localHeaders || header === 'set-cookie'))
        // (nothing of the assets' own answer passes but its type and ETag: a cookie on a file never does, on either host)
        expect(workerHeaders).toEqual(localHeaders)
      })
    }

    it(`${bucket}: a file under /assets/ is kept a year, a document is revalidated, unless the table says otherwise`, async () => {
      for (const path of s.paths) {
        const got = await worker.fetch(new Request(`https://site.test${path}`), env())
        if (got.status !== 200) continue
        const fromTable = Object.entries(headersForPath(s.table, path)).find(([k]) => k.toLowerCase() === 'cache-control')?.[1]
        const file = fileFor(WORKER_SITES[name]!, decodeURIComponent(path))
        expect({ path, cache: got.headers.get('cache-control') }).toEqual({ path, cache: fromTable ?? (file?.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache') })
      }
    })
  }

  it('/ is the root document of each host, a method that is not GET or HEAD is refused, HEAD has no body, http goes to https', async () => {
    const s = SITES['web-frames']
    const files = { ...s.files, '_headers.json': JSON.stringify(s.table) }
    const env: Env = { SITE: 'frames', ASSETS: assets(files) }
    const root = await worker.fetch(new Request('https://frames.test/'), env)
    expect([root.status, await root.text()]).toEqual([200, s.files['frame.html'] as string])
    const post = await worker.fetch(new Request('https://frames.test/frame.html', { method: 'POST', body: 'x' }), env)
    expect([post.status, post.headers.get('allow')]).toEqual([405, 'GET, HEAD'])
    const head = await worker.fetch(new Request('https://frames.test/frame.html', { method: 'HEAD' }), env)
    expect([head.status, await head.text()]).toEqual([200, ''])
    const http = await worker.fetch(new Request('http://frames.test/kit/kit.css?x=1'), env)
    expect([http.status, http.headers.get('location')]).toEqual([301, 'https://frames.test/kit/kit.css?x=1'])
    expect((await worker.fetch(new Request('https://frames.test/%E0%A4%A'), env)).status).toBe(400)
  })

  it('answers 304 to a matching If-None-Match, with the headers of the table', async () => {
    const s = SITES['web-static']
    const files = { ...s.files, '_headers.json': JSON.stringify(s.table) }
    const env: Env = { SITE: 'app', ASSETS: assets(files) }
    const first = await worker.fetch(new Request('https://app.test/index.html'), env)
    const etag = first.headers.get('etag') as string
    expect(etag).toBeTruthy()
    const again = await worker.fetch(new Request('https://app.test/index.html', { headers: { 'If-None-Match': etag } }), env)
    expect([again.status, await again.text()]).toEqual([304, ''])
    expect(again.headers.get('content-security-policy')).toBe(first.headers.get('content-security-policy'))
  })

  it('never serves a document without its headers: 503 when the build has no _headers.json', async () => {
    const env: Env = { SITE: 'app', ASSETS: assets({ 'index.html': 'app' }) }
    const got = await worker.fetch(new Request('https://app.test/'), env)
    expect(got.status).toBe(503)
    expect(await got.text()).not.toContain('app')
  })

  it('reads the build files it never serves from nowhere: the two tables are asked once, by the Worker alone', async () => {
    const s = SITES['web-static']
    const store = assets({ ...s.files, '_headers.json': JSON.stringify(s.table) })
    const env: Env = { SITE: 'app', ASSETS: store }
    for (const path of ['/_headers.json', '/_parts.json', '/__parts/assets/app-1a2b.js.0', '/bundle-report.json', '/assets/app-1a2b.js.map', '/.vite/manifest.json', '/.env']) {
      expect({ path, status: (await worker.fetch(new Request(`https://app.test${path}`), env)).status }).toEqual({ path, status: 404 })
    }
    expect(store.asked.sort()).toEqual(['GET /_headers.json', 'GET /_parts.json'])
  })

  it('matches a pattern exactly as headerPatternMatches does, and merges as headersForPath does', () => {
    const patterns = ['/frame.html', '/kit/*', '*', '/*', '*.js', '/a*b*c', '/a*a', '/kit/*.woff2', '/x.y+z(1)[2]$^|?', '/**', '*/', '/assets/*/index-*.css']
    const paths = ['/', '/frame.html', '/frame_html', '/kit/', '/kit/chart.js', '/kit/fonts/a.woff2', '/abc', '/aXbYc', '/ac', '/a', '/aa', '/aba', '/x.y+z(1)[2]$^|?', '/xay+z(1)[2]$^|?', '/assets/v1/index-abc.css', '/assets/index-.css', 'kit/x']
    for (const pattern of patterns) {
      for (const path of paths) expect({ pattern, path, matched: matches(pattern, path) }).toEqual({ pattern, path, matched: headerPatternMatches(pattern, path) })
    }
    for (const s of Object.values(SITES)) {
      for (const path of s.paths) expect(Object.fromEntries(headersFor(s.table, path))).toEqual(headersForPath(s.table, path))
    }
  })
})

describe('the Cloudflare Worker passes the API paths to platform-api', () => {
  const SECRET = 'edge-secret-of-this-test-0123456789abcdef' // gitleaks:allow: the made-up edge secret of these tests, not a secret (#839)
  const realFetch = globalThis.fetch
  afterEach(() => {
    globalThis.fetch = realFetch
  })
  /** platform-api, as the Worker's fetch reaches it. */
  function origin(answer: () => Response = () => new Response('{"ok":true}', { status: 200, headers: { 'Content-Type': 'application/json', 'Set-Cookie': '__Host-nexgile_session=s; Path=/; Secure; HttpOnly' } })) {
    const seen: Request[] = []
    globalThis.fetch = (async (input: Request | string | URL, init?: RequestInit) => {
      seen.push(input instanceof Request ? input : new Request(String(input), init))
      return answer()
    }) as typeof fetch
    return seen
  }
  const s = SITES['web-static']
  const files = { ...s.files, '_headers.json': JSON.stringify(s.table) }
  const env = (over: Partial<Env> = {}): Env => ({ SITE: 'app', ASSETS: assets(files), API_ORIGIN: 'https://api.fly.test', EDGE_SECRET: SECRET, ...over })

  it("the contract's paths, and no other: /api/*, /mcp, /.well-known/* except security.txt", () => {
    for (const path of ['/api/v1/me', '/api/', '/api/v1/webhooks/github', '/mcp', '/.well-known/oauth-authorization-server', '/.well-known/']) expect({ path, api: isApiPath(path) }).toEqual({ path, api: true })
    for (const path of ['/', '/api', '/apiv1', '/mcp/', '/mcpx', '/o/acme/api/v1', '/.well-known/security.txt', '/.well-known', '/assets/api/x.js']) expect({ path, api: isApiPath(path) }).toEqual({ path, api: false })
  })

  it('sends the request as it came, with the edge secret and the one address Cloudflare saw', async () => {
    const seen = origin()
    const got = await worker.fetch(
      new Request('https://app.test/api/v1/orgs/o1/workspaces?page=2', {
        method: 'POST',
        body: '{"name":"w"}',
        headers: {
          'Content-Type': 'application/json',
          Cookie: '__Host-nexgile_session=abc',
          Origin: 'https://app.test',
          'X-CSRF-Token': 'csrf',
          'Idempotency-Key': 'k1',
          'Sec-Fetch-Site': 'same-origin',
          'X-Hub-Signature-256': 'sha256=abc',
          'CF-Connecting-IP': '203.0.113.9',
          // what a caller might write to pass for someone else, or for the edge
          'X-Forwarded-For': '198.51.100.1, 198.51.100.2',
          [EDGE_SECRET_HEADER]: 'guess',
          // or to get the pages of a preview under the app's own address (SHW-1)
          [PREVIEW_HOST_HEADER]: 'brave-otter-41.previews.test',
        },
      }),
      env(),
    )
    expect([got.status, await got.text(), got.headers.get('set-cookie')]).toEqual([200, '{"ok":true}', '__Host-nexgile_session=s; Path=/; Secure; HttpOnly'])
    expect(seen.length).toBe(1)
    const sent = seen[0] as Request
    expect([sent.method, sent.url, await sent.text()]).toEqual(['POST', 'https://api.fly.test/api/v1/orgs/o1/workspaces?page=2', '{"name":"w"}'])
    expect(sent.headers.get('x-forwarded-for')).toBe('203.0.113.9')
    expect(sent.headers.get(EDGE_SECRET_HEADER)).toBe(SECRET)
    expect(sent.headers.get(PREVIEW_HOST_HEADER)).toBeNull()
    const passed: [string, string][] = [['cookie', '__Host-nexgile_session=abc'], ['origin', 'https://app.test'], ['x-csrf-token', 'csrf'], ['idempotency-key', 'k1'], ['sec-fetch-site', 'same-origin'], ['x-hub-signature-256', 'sha256=abc'], ['content-type', 'application/json']]
    for (const [header, value] of passed) expect({ header, value: sent.headers.get(header) }).toEqual({ header, value })
  })

  it('does not follow a redirect of platform-api: the browser gets it', async () => {
    origin(() => new Response(null, { status: 302, headers: { Location: 'https://github.com/login/oauth/authorize?x=1' } }))
    const got = await worker.fetch(new Request('https://app.test/api/v1/git/github/connect', { headers: { 'CF-Connecting-IP': '203.0.113.9' } }), env())
    expect([got.status, got.headers.get('location')]).toEqual([302, 'https://github.com/login/oauth/authorize?x=1'])
  })

  it('security.txt and every other path are files of the build, and the frames host passes nothing on', async () => {
    const seen = origin()
    expect((await worker.fetch(new Request('https://app.test/.well-known/security.txt'), env())).status).toBe(200)
    expect((await worker.fetch(new Request('https://app.test/o/acme/agents'), env())).status).toBe(200)
    const frames = SITES['web-frames']
    const framesEnv: Env = { SITE: 'frames', ASSETS: assets({ ...frames.files, '_headers.json': JSON.stringify(frames.table) }), API_ORIGIN: 'https://api.fly.test', EDGE_SECRET: SECRET }
    forgetHeadersTable()
    expect((await worker.fetch(new Request('https://frames.test/api/v1/me'), framesEnv)).status).toBe(404)
    expect((await worker.fetch(new Request('https://frames.test/mcp', { method: 'POST', body: '{}' }), framesEnv)).status).toBe(405)
    expect(seen).toEqual([])
  })

  it("when platform-api does not answer, the caller gets an error of the API's shape: 502", async () => {
    globalThis.fetch = (async () => {
      throw new TypeError('connection refused')
    }) as unknown as typeof fetch
    const got = await worker.fetch(new Request('https://app.test/api/v1/me', { headers: { 'CF-Connecting-IP': '203.0.113.9' } }), env())
    expect([got.status, got.headers.get('cache-control'), ((await got.json()) as { error: { code: string } }).error.code]).toEqual([502, 'no-store', 'unavailable'])
  })

  it('without its secret or its origin it passes nothing on: 503', async () => {
    const seen = origin()
    for (const over of [{ EDGE_SECRET: undefined }, { EDGE_SECRET: '' }, { API_ORIGIN: undefined }]) {
      const got = await worker.fetch(new Request('https://app.test/api/v1/me'), env(over))
      expect([got.status, ((await got.json()) as { error: { code: string } }).error.code]).toEqual([503, 'unavailable'])
    }
    expect(seen).toEqual([])
  })

  it('holds a caller to the rate limit, one count per address, and refuses a body over the limit, before platform-api is asked', async () => {
    const seen = origin()
    const keys: string[] = []
    const limiter = { limit: async ({ key }: { key: string }) => (keys.push(key), { success: key !== '203.0.113.66' }) }
    const ok = await worker.fetch(new Request('https://app.test/api/v1/me', { headers: { 'CF-Connecting-IP': '203.0.113.9' } }), env({ API_LIMITER: limiter }))
    expect(ok.status).toBe(200)
    const limited = await worker.fetch(new Request('https://app.test/api/v1/me', { headers: { 'CF-Connecting-IP': '203.0.113.66' } }), env({ API_LIMITER: limiter }))
    expect([limited.status, limited.headers.get('retry-after'), ((await limited.json()) as { error: { code: string } }).error.code]).toEqual([429, '60', 'rate_limited'])
    expect(keys).toEqual(['203.0.113.9', '203.0.113.66'])
    // without the count of a whole address a session changes nothing
    await worker.fetch(new Request('https://app.test/api/v1/me', { headers: { 'CF-Connecting-IP': '203.0.113.9', Cookie: '__Host-nexgile_session=made-up' } }), env({ API_LIMITER: limiter }))
    expect(keys.at(-1)).toBe('203.0.113.9')
    const big = await worker.fetch(new Request('https://app.test/api/v1/files', { method: 'POST', body: 'x', headers: { 'CF-Connecting-IP': '203.0.113.9', 'Content-Length': String(MAX_BODY_BYTES + 1) } }), env())
    expect([big.status, ((await big.json()) as { error: { code: string } }).error.code]).toEqual([413, 'payload_too_large'])
    expect(seen.length).toBe(2)
  })

  it('counts each session and token of an address on its own, and all of the address together, so a company can work from one', async () => {
    const seen = origin()
    const [own, all]: [string[], string[]] = [[], []]
    const limiters = {
      API_LIMITER: { limit: async ({ key }: { key: string }) => (own.push(key), { success: own.filter((one) => one === key).length <= 2 }) },
      ADDRESS_LIMITER: { limit: async ({ key }: { key: string }) => (all.push(key), { success: all.length <= 8 }) },
    }
    const ask = async (headers: Record<string, string>) => (await worker.fetch(new Request('https://app.test/api/v1/me', { headers: { 'CF-Connecting-IP': '203.0.113.9', ...headers } }), env(limiters))).status
    const [ada, bob, agent] = [{ Cookie: 'theme=1; __Host-nexgile_session=ada' }, { Cookie: '__Host-nexgile_session=bob' }, { Authorization: 'Bearer ngp_x' }]
    expect([await ask(ada), await ask(ada), await ask(ada), await ask(bob), await ask(agent), await ask({}), await ask({})]).toEqual([200, 200, 429, 200, 200, 200, 200])
    expect(new Set(own).size).toBe(4)
    expect(own.join()).not.toMatch(/ada|bob|ngp_/)
    expect([await ask({ Cookie: '__Host-nexgile_session=one' }), await ask({ Cookie: '__Host-nexgile_session=two' })]).toEqual([200, 429])
    expect(all.every((key) => key === '203.0.113.9')).toBe(true)
    expect(seen.length).toBe(7)
  })

  it("MAX_BODY_BYTES is the contract's default (api-service's edge_max_body_mb), and the two wrangler files set the documented limit", () => {
    const variables = readFileSync(join(ROOT, 'infra/tofu/modules/api-service/variables.tf'), 'utf-8')
    const megabytes = Number(/variable "edge_max_body_mb" \{[\s\S]*?default\s*=\s*(\d+)/.exec(variables)?.[1])
    expect(MAX_BODY_BYTES).toBe(megabytes * 1024 * 1024)
    const perMinute = Number(/variable "edge_rate_limit_per_minute" \{[\s\S]*?default\s*=\s*(\d+)/.exec(variables)?.[1])
    const app = JSON.parse(readFileSync(join(ROOT, 'infra/cloudflare/staging/app/wrangler.jsonc'), 'utf-8').replace(/^\s*\/\/.*$/gm, '')) as { ratelimits: { name: string; simple: { limit: number; period: number } }[]; vars: Record<string, string>; assets: Record<string, unknown> }
    expect(app.ratelimits).toEqual([
      expect.objectContaining({ name: 'API_LIMITER', simple: { limit: perMinute, period: 60 } }),
      expect.objectContaining({ name: 'ADDRESS_LIMITER', simple: { limit: 10 * perMinute, period: 60 } }),
    ])
    expect(app.vars).toEqual({ SITE: 'app', API_ORIGIN: 'https://nexgile-staging-api.fly.dev' })
    const frames = JSON.parse(readFileSync(join(ROOT, 'infra/cloudflare/staging/frames/wrangler.jsonc'), 'utf-8').replace(/^\s*\/\/.*$/gm, '')) as { vars: Record<string, string>; assets: Record<string, unknown>; ratelimits?: unknown }
    expect(frames.vars).toEqual({ SITE: 'frames' })
    expect(frames.ratelimits).toBeUndefined()
    // the previews: no files, and nobody asks for their addresses in a log (SHW-1)
    const previews = JSON.parse(readFileSync(join(ROOT, 'infra/cloudflare/staging/previews/wrangler.jsonc'), 'utf-8').replace(/^\s*\/\/.*$/gm, '')) as Record<string, unknown>
    expect(previews.vars).toEqual({ SITE: 'previews', API_ORIGIN: 'https://nexgile-staging-api.fly.dev' })
    expect([previews.assets, previews.observability, previews.workers_dev, previews.preview_urls]).toEqual([undefined, { enabled: false }, false, false])
    expect(String(previews.compatibility_date) >= '2024-11-11').toBe(true)
    // every request runs the Worker, which alone decides what is served; the assets' own page rules are off
    for (const config of [app, frames]) expect(config.assets).toMatchObject({ binding: 'ASSETS', run_worker_first: true, html_handling: 'none', not_found_handling: 'none' })
  })

  it('passes everything of a preview to platform-api, with the host that was asked for, and keeps nothing of it', async () => {
    const seen: { request: Request; init: RequestInit | undefined }[] = []
    globalThis.fetch = (async (input: Request, init?: RequestInit) => {
      seen.push({ request: input, init })
      return new Response('of the app', { status: 201, headers: { 'Set-Cookie': 'sid=1', 'Cache-Control': 'public, max-age=60' } })
    }) as unknown as typeof fetch
    const previews: Env = { SITE: 'previews', API_ORIGIN: 'https://api.fly.test', EDGE_SECRET: SECRET }
    const ask = (path: string, init: RequestInit = {}) => worker.fetch(new Request(`https://brave-otter-41.previews.test${path}`, { ...init, headers: { 'CF-Connecting-IP': '203.0.113.9', ...(init.headers as Record<string, string>) } }), previews)
    const headers = { Cookie: '__Host-nexgile_preview=p; sid=1', 'X-Forwarded-For': '198.51.100.1', [EDGE_SECRET_HEADER]: 'guess', [PREVIEW_HOST_HEADER]: 'other-otter-42.previews.test', Host: 'app.test' }
    // paths that are files or the API elsewhere, and bodies over the API's limit
    for (const path of ['/', '/index.html', '/api/v1/me?x=1', '/assets/app.js', '/_headers.json', '/.well-known/security.txt', '/a%2Fb/../c']) {
      const got = await ask(path, { headers })
      expect([got.status, await got.text(), got.headers.get('set-cookie'), got.headers.get('cache-control')]).toEqual([201, 'of the app', 'sid=1', 'public, max-age=60'])
    }
    expect((await ask('/upload', { method: 'PUT', body: 'x', headers: { ...headers, 'Content-Length': String(MAX_BODY_BYTES * 6) } })).status).toBe(201)
    expect(seen.map(({ request }) => new URL(request.url).host)).toEqual(seen.map(() => 'api.fly.test'))
    expect(seen.map(({ request }) => new URL(request.url).pathname)).toEqual(['/', '/index.html', '/api/v1/me', '/assets/app.js', '/_headers.json', '/.well-known/security.txt', '/c', '/upload'])
    for (const { request, init } of seen) {
      expect([request.headers.get(PREVIEW_HOST_HEADER), request.headers.get(EDGE_SECRET_HEADER), request.headers.get('x-forwarded-for'), request.headers.get('cookie')]).toEqual(['brave-otter-41.previews.test', SECRET, '203.0.113.9', '__Host-nexgile_preview=p; sid=1'])
      expect(init?.cache).toBe('no-store')
    }
    expect([seen.at(-1)!.request.method, await seen.at(-1)!.request.text()]).toEqual(['PUT', 'x'])
  })

  it('a preview without the secret, over the limit of an address, or while platform-api is away', async () => {
    const seen = origin()
    const previews: Env = { SITE: 'previews', API_ORIGIN: 'https://api.fly.test', EDGE_SECRET: SECRET }
    const ask = (over: Partial<Env>) => worker.fetch(new Request('https://brave-otter-41.previews.test/', { headers: { 'CF-Connecting-IP': '203.0.113.9' } }), { ...previews, ...over })
    expect((await ask({ EDGE_SECRET: undefined })).status).toBe(503)
    const limited = await ask({ ADDRESS_LIMITER: { limit: async () => ({ success: false }) } })
    expect([limited.status, limited.headers.get('retry-after')]).toEqual([429, '60'])
    expect(seen).toEqual([])
    globalThis.fetch = (async () => { throw new TypeError('connection refused') }) as unknown as typeof fetch
    expect((await ask({})).status).toBe(502)
    const http = await worker.fetch(new Request('http://brave-otter-41.previews.test/a?b=1'), previews)
    expect([http.status, http.headers.get('location')]).toEqual([301, 'https://brave-otter-41.previews.test/a?b=1'])
  })

  it('the entry module exports the Worker and nothing else: Cloudflare refuses to start one that exports a constant', async () => {
    // (workerd, 17 December 2026: "Incorrect type for map entry 'EDGE_SECRET_HEADER'" when site.ts was the entry)
    const entry = await import('../../infra/cloudflare/worker/index.ts')
    expect(Object.keys(entry)).toEqual(['default'])
    expect(entry.default).toBe(worker)
    for (const site of ['app', 'frames', 'previews']) {
      const config = JSON.parse(readFileSync(join(ROOT, `infra/cloudflare/staging/${site}/wrangler.jsonc`), 'utf-8').replace(/^\s*\/\/.*$/gm, '')) as { main: string }
      expect(config.main).toBe('../../worker/index.ts')
    }
  })
})

describe('a file over the asset limit is uploaded as parts and served whole', () => {
  // 100,003 bytes that repeat nowhere near a part's edge
  const BIG = new Uint8Array(100_003).map((_, i) => (i * 31 + (i >> 8) * 7) % 251)
  const s = SITES['web-static']

  /** A build folder with one file over a limit of 30,000 bytes, prepared with parts of 16,384. */
  function prepared(): { dir: string; result: ReturnType<typeof prepareAssets> } {
    const dir = build({ ...s.files, '_headers.json': JSON.stringify(s.table) })
    mkdirSync(join(dir, 'assets'), { recursive: true })
    writeFileSync(join(dir, 'assets', 'speech-9z8y.wasm'), BIG)
    return { dir, result: prepareAssets(dir, { limitBytes: 30_000, partBytes: 16_384 }) }
  }

  /** The upload: every file of the folder that .assetsignore does not name, as bytes. */
  function uploaded(dir: string): NonNullable<Env['ASSETS']> & { asked: string[]; drop: (path: string) => void } {
    const ignore = readFileSync(join(dir, '.assetsignore'), 'utf-8').split('\n').filter(Boolean)
    const ignored = (path: string) => ignore.some((rule) => (rule.startsWith('*') ? path.endsWith(rule.slice(1)) : rule.endsWith('/') ? path.startsWith(rule) : path === rule))
    const files = new Map<string, Uint8Array>()
    const walk = (folder: string, prefix: string) => {
      for (const name of readdirSync(folder)) {
        const path = `${prefix}/${name}`
        if (statSync(join(folder, name)).isDirectory()) walk(join(folder, name), path)
        else if (name !== '.assetsignore' && !ignored(path)) files.set(path, new Uint8Array(readFileSync(join(folder, name))))
      }
    }
    walk(dir, '')
    const asked: string[] = []
    return {
      asked,
      drop: (path) => void files.delete(path),
      async fetch(request: Request) {
        const path = decodeURIComponent(new URL(request.url).pathname)
        asked.push(path)
        const body = files.get(path)
        if (!body) return new Response('no such asset', { status: 404 })
        return new Response(body, { status: 200, headers: { 'Content-Type': 'application/octet-stream', ETag: `"${path.length}-${body.length}"` } })
      },
    }
  }

  it("the limit is Cloudflare's 25 MiB for one asset, and a part is under it", () => {
    expect(ASSET_LIMIT_BYTES).toBe(25 * 1024 * 1024)
    expect(PART_BYTES).toBeLessThan(ASSET_LIMIT_BYTES)
  })

  it('cuts the file into parts that make it again, names what is not uploaded, and gives the same result when run again', () => {
    const { dir, result } = prepared()
    const entry = result.parts['/assets/speech-9z8y.wasm']!
    expect({ size: entry.size, type: entry.type, parts: entry.parts }).toEqual({
      size: BIG.length,
      type: 'application/wasm',
      parts: [0, 1, 2, 3, 4, 5, 6].map((n) => `/__parts/assets/speech-9z8y.wasm.${n}`),
    })
    expect(entry.sha256).toBe(new Bun.CryptoHasher('sha256').update(BIG).digest('hex'))
    const joined = Buffer.concat(entry.parts.map((part) => readFileSync(join(dir, `.${part}`))))
    expect(joined.equals(Buffer.from(BIG))).toBe(true)
    for (const part of entry.parts) expect(statSync(join(dir, `.${part}`)).size).toBeLessThanOrEqual(16_384)
    expect(JSON.parse(readFileSync(join(dir, '_parts.json'), 'utf-8'))).toEqual(result.parts)
    expect(readFileSync(join(dir, '.assetsignore'), 'utf-8').split('\n').filter(Boolean)).toEqual(['*.map', '/bundle-report.json', '/.vite/', '/assets/speech-9z8y.wasm'])
    // the file itself stays in the build folder: only the upload leaves it out
    expect(existsSync(join(dir, 'assets', 'speech-9z8y.wasm'))).toBe(true)
    expect(prepareAssets(dir, { limitBytes: 30_000, partBytes: 16_384 })).toEqual(result)
  })

  it('a build with no file over the limit gets no _parts.json, and a folder that is no build is refused', () => {
    const dir = build({ ...s.files, '_headers.json': JSON.stringify(s.table) })
    expect(prepareAssets(dir).parts).toEqual({})
    expect(existsSync(join(dir, '_parts.json'))).toBe(false)
    expect(readFileSync(join(dir, '.assetsignore'), 'utf-8')).toBe('*.map\n/bundle-report.json\n/.vite/\n')
    expect(() => prepareAssets(build({ 'index.html': 'x' }))).toThrow(/no _headers.json/)
  })

  it('the Worker answers the path with the whole file, its type, a year of cache and the headers of the table', async () => {
    const { dir, result } = prepared()
    const store = uploaded(dir)
    const env: Env = { SITE: 'app', ASSETS: store }
    const waiting: Promise<unknown>[] = []
    const got = await worker.fetch(new Request('https://app.test/assets/speech-9z8y.wasm'), env, { waitUntil: (p) => void waiting.push(p) })
    expect(got.status).toBe(200)
    const body = new Uint8Array(await got.arrayBuffer())
    await Promise.all(waiting)
    expect(waiting.length).toBe(1)
    expect(body.length).toBe(BIG.length)
    expect(Buffer.from(body).equals(Buffer.from(BIG))).toBe(true)
    expect(got.headers.get('content-type')).toBe('application/wasm')
    expect(got.headers.get('cache-control')).toBe('public, max-age=31536000, immutable')
    const etag = got.headers.get('etag') as string
    expect(etag).toBe(`"${result.parts['/assets/speech-9z8y.wasm']!.sha256.slice(0, 32)}"`)
    for (const [header, value] of Object.entries(headersForPath(s.table, '/assets/speech-9z8y.wasm'))) expect({ header, value: got.headers.get(header) }).toEqual({ header, value })
    // the file itself was never in the upload
    expect(store.asked).not.toContain('/assets/speech-9z8y.wasm')

    const again = await worker.fetch(new Request('https://app.test/assets/speech-9z8y.wasm', { headers: { 'If-None-Match': etag } }), env)
    expect([again.status, await again.text()]).toEqual([304, ''])
    const head = await worker.fetch(new Request('https://app.test/assets/speech-9z8y.wasm', { method: 'HEAD' }), env)
    expect([head.status, await head.text(), head.headers.get('content-type')]).toEqual([200, '', 'application/wasm'])
  })

  it('a part is never served by its own name, nor the table of parts', async () => {
    const { dir } = prepared()
    const env: Env = { SITE: 'app', ASSETS: uploaded(dir) }
    for (const path of ['/__parts/assets/speech-9z8y.wasm.0', '/__parts/assets/speech-9z8y.wasm.6', '/_parts.json']) {
      expect({ path, status: (await worker.fetch(new Request(`https://app.test${path}`), env)).status }).toEqual({ path, status: 404 })
    }
  })

  it('a missing first part is a 404; a part missing later ends the answer with an error, never a short file that looks whole', async () => {
    const first = prepared()
    const storeA = uploaded(first.dir)
    storeA.drop('/__parts/assets/speech-9z8y.wasm.0')
    expect((await worker.fetch(new Request('https://app.test/assets/speech-9z8y.wasm'), { SITE: 'app', ASSETS: storeA })).status).toBe(404)

    forgetHeadersTable()
    const second = prepared()
    const storeB = uploaded(second.dir)
    storeB.drop('/__parts/assets/speech-9z8y.wasm.3')
    const got = await worker.fetch(new Request('https://app.test/assets/speech-9z8y.wasm'), { SITE: 'app', ASSETS: storeB })
    expect(got.status).toBe(200)
    await expect(got.arrayBuffer()).rejects.toThrow()
  })

  it('a table of parts that is not one stops the site: 503, never a guess', async () => {
    const dir = build({ ...s.files, '_headers.json': JSON.stringify(s.table), '_parts.json': JSON.stringify({ '/assets/x.wasm': { size: 1, sha256: 'nope', type: 'application/wasm', parts: ['/assets/app-1a2b.js'] } }) })
    writeFileSync(join(dir, '.assetsignore'), '')
    expect((await worker.fetch(new Request('https://app.test/'), { SITE: 'app', ASSETS: uploaded(dir) })).status).toBe(503)
  })
})
