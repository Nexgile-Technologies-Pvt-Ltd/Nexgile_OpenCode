/**
 * TST-4.3: the stack's fake model front serves a test's own web app at `/_dev/sites/<site>/` (the fixture shop the test
 * agent tests, which a runner's browser reaches at `host.docker.internal:4120` in development). Forwarding (method,
 * path, query, headers, body, the answer as sent, cookies included), the redirect that keeps relative links under the
 * site, removal, the refusals (bad id, an origin off this machine or with a path, the fake model itself), a path that
 * tries to leave the origin, a dead site, and that the model's request log is left alone.
 */
import { afterEach, describe, expect, it } from 'bun:test'
import { createServer, type IncomingMessage, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { startStackFakeLlm, type StackFakeLlm } from '../fake-llm.ts'
import { MAX_SITES, siteProblem, siteRequest, siteTarget } from '../fake-llm-front.ts'

const cleanups: Array<() => Promise<void> | void> = []
afterEach(async () => {
  for (const c of cleanups.splice(0).reverse()) await c()
})

async function stack(): Promise<StackFakeLlm> {
  const s = await startStackFakeLlm({ port: 0 })
  cleanups.push(() => s.close())
  return s
}

interface Seen { method: string; url: string; headers: IncomingMessage['headers']; body: string }

/** A loopback web app that answers every request with what it saw, and sets a cookie. */
async function app(): Promise<{ origin: string; seen: Seen[]; server: Server }> {
  const seen: Seen[] = []
  const server = createServer((req, res) => {
    const chunks: Buffer[] = []
    req.on('data', (c: Buffer) => chunks.push(c))
    req.on('end', () => {
      const body = Buffer.concat(chunks).toString('utf8')
      seen.push({ method: req.method ?? '', url: req.url ?? '', headers: req.headers, body })
      if (req.url === '/go') {
        res.writeHead(303, { location: 'cart' }).end()
        return
      }
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'set-cookie': 'cart=1; Path=/; HttpOnly' })
      res.end(`<!doctype html><title>Acme Shop</title><p>${req.method} ${req.url}</p>`)
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  cleanups.push(() => new Promise<void>((resolve) => server.close(() => resolve())))
  return { origin: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, seen, server }
}

const SITE = 'site-0a1b2c3d'
const register = (s: StackFakeLlm, body: unknown) => fetch(`${s.origin}/_dev/sites`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })

describe('fixture sites', () => {
  it("forwards every request under the site to the app, unchanged, and answers with the app's answer", async () => {
    const s = await stack()
    const shop = await app()
    const made = await register(s, { site: SITE, origin: shop.origin })
    expect(made.status).toBe(201)
    expect(await made.json()).toEqual({ site: SITE, origin: shop.origin })

    const home = await fetch(`${s.origin}/_dev/sites/${SITE}/`)
    expect(home.status).toBe(200)
    expect(home.headers.get('content-type')).toBe('text/html; charset=utf-8')
    expect(home.headers.get('set-cookie')).toBe('cart=1; Path=/; HttpOnly')
    expect(await home.text()).toContain('<title>Acme Shop</title>')

    const order = await fetch(`${s.origin}/_dev/sites/${SITE}/orders/place?item=blue-mug&n=1`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', cookie: 'cart=1', 'x-test': 'yes' }, body: 'qty=1' })
    expect(order.status).toBe(200)
    const last = shop.seen.at(-1)!
    expect([last.method, last.url, last.body, last.headers.cookie, last.headers['x-test']]).toEqual(['POST', '/orders/place?item=blue-mug&n=1', 'qty=1', 'cart=1', 'yes'])
    // the app sees its own host, not the front's
    expect(last.headers.host).toBe(new URL(shop.origin).host)

    // a redirect comes back as the app sent it (relative, so it stays under the site)
    const go = await fetch(`${s.origin}/_dev/sites/${SITE}/go`, { redirect: 'manual' })
    expect([go.status, go.headers.get('location')]).toEqual([303, 'cart'])
    // the site's requests are not model requests
    const log = (await (await fetch(`${s.origin}/_dev/requests`)).json()) as { requests: unknown[] }
    expect(log.requests).toEqual([])
  })

  it('redirects the site without its slash, keeping the query; lists and removes sites', async () => {
    const s = await stack()
    const shop = await app()
    expect((await register(s, { site: SITE, origin: `${shop.origin}/` })).status).toBe(201)
    const bare = await fetch(`${s.origin}/_dev/sites/${SITE}?x=1`, { redirect: 'manual' })
    expect([bare.status, bare.headers.get('location')]).toEqual([308, `/_dev/sites/${SITE}/?x=1`])
    expect(await (await fetch(`${s.origin}/_dev/sites`)).json()).toEqual({ sites: [{ site: SITE, origin: shop.origin }] })
    expect((await fetch(`${s.origin}/_dev/sites/${SITE}`, { method: 'DELETE' })).status).toBe(204)
    expect((await fetch(`${s.origin}/_dev/sites/${SITE}`, { method: 'DELETE' })).status).toBe(404)
    expect((await fetch(`${s.origin}/_dev/sites/${SITE}/`)).status).toBe(404)
    expect((await fetch(`${s.origin}/_dev/sites/site-ffffffff/`)).status).toBe(404)
    expect((await fetch(`${s.origin}/_dev/sites`, { method: 'PUT' })).status).toBe(405)
  })

  it('refuses a bad id, an origin off this machine, with a path or credentials, and the fake model itself', async () => {
    const s = await stack()
    const refused: unknown[] = [
      null,
      [],
      { site: 'shop', origin: 'http://127.0.0.1:5000' },
      { site: 'site-0A1B2C3D', origin: 'http://127.0.0.1:5000' },
      { site: SITE, origin: 'http://shop.example.com:5000' },
      { site: SITE, origin: 'http://169.254.169.254' },
      { site: SITE, origin: 'http://10.0.0.5:8080' },
      { site: SITE, origin: 'https://127.0.0.1:5000' },
      { site: SITE, origin: 'http://127.0.0.1:5000/shop' },
      { site: SITE, origin: 'http://127.0.0.1:5000/?x=1' },
      { site: SITE, origin: 'http://u:p@127.0.0.1:5000' },
      { site: SITE, origin: 'not an address' },
      { site: SITE, origin: 'http://127.0.0.1:5000', extra: 1 },
      { site: SITE, origin: s.origin },
    ]
    for (const body of refused) {
      const r = await register(s, body)
      expect(r.status, JSON.stringify(body)).toBe(400)
    }
    expect((await fetch(`${s.origin}/_dev/sites`, { method: 'POST', body: '{not json' })).status).toBe(400)
    expect(await (await fetch(`${s.origin}/_dev/sites`)).json()).toEqual({ sites: [] })
    expect(siteProblem({ site: SITE, origin: 'http://localhost:5000' }, { port: 4120 })).toBeNull()
    expect(siteProblem({ site: SITE, origin: 'http://[::1]:5000' }, { port: 4120 })).toBeNull()
    expect(siteProblem({ site: SITE, origin: 'http://127.0.0.1:4120' }, { port: 4120 })).toContain('itself')
  })

  it('never leaves the origin, whatever the path', async () => {
    expect(siteTarget('http://127.0.0.1:5000', '//evil.example/x?y=1').toString()).toBe('http://127.0.0.1:5000//evil.example/x?y=1')
    expect(siteTarget('http://127.0.0.1:5000', '/../../etc/passwd').host).toBe('127.0.0.1:5000')
    expect(siteTarget('http://127.0.0.1:5000', '/@evil.example/').host).toBe('127.0.0.1:5000')
    expect(siteRequest('/_dev/sites/site-0a1b2c3d/cart?x=1')).toEqual({ site: 'site-0a1b2c3d', rest: '/cart?x=1' })
    expect(siteRequest('/_dev/sites/site-0a1b2c3d')).toEqual({ site: 'site-0a1b2c3d', rest: null })
    expect(siteRequest('/_dev/sites/site-0a1b2c3d?x=1')).toEqual({ site: 'site-0a1b2c3d', rest: null })
    expect(siteRequest('/_dev/sites/')).toBeNull()

    const s = await stack()
    const shop = await app()
    expect((await register(s, { site: SITE, origin: shop.origin })).status).toBe(201)
    const sneaky = await fetch(`${s.origin}/_dev/sites/${SITE}//evil.example/steal`)
    expect(sneaky.status).toBe(200)
    expect(shop.seen.at(-1)!.url).toBe('//evil.example/steal')
  })

  it('a site that went away is a 502; past the limit the oldest is dropped', async () => {
    const s = await stack()
    const shop = await app()
    expect((await register(s, { site: SITE, origin: shop.origin })).status).toBe(201)
    await new Promise<void>((resolve) => shop.server.close(() => resolve()))
    const dead = await fetch(`${s.origin}/_dev/sites/${SITE}/`)
    expect(dead.status).toBe(502)
    expect(await dead.text()).toContain(`fixture site ${SITE}`)
    for (let i = 0; i <= MAX_SITES; i += 1) expect((await register(s, { site: `site-${i.toString(16).padStart(8, '0')}`, origin: 'http://127.0.0.1:5000' })).status).toBe(201)
    const listed = (await (await fetch(`${s.origin}/_dev/sites`)).json()) as { sites: Array<{ site: string }> }
    expect(listed.sites).toHaveLength(MAX_SITES)
    expect(listed.sites.map((x) => x.site)).not.toContain(SITE)
    expect(listed.sites.map((x) => x.site)).not.toContain('site-00000000')
  })
})
