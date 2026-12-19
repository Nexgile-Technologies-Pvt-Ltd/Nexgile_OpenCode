/**
 * TST-4.3: the fixture shop the test agent tests (`specs-tests-agent.e2e.ts`, and the Run tests skill's rubric
 * scenario, `RUN_TESTS_SCENARIO`). A small web app the test serves on a loopback port of its own and registers with
 * the stack's fake model front (`POST /_dev/sites`, `infra/dev/fake-llm-front.ts`), which serves it at
 * `/_dev/sites/<site>/`. A runner container's browser reaches it there (`http://host.docker.internal:4120/…`):
 * RUN-09's gateway and the runner's browser let the stack's own port through in development only.
 *
 * What it does, case by case:
 *
 * - `TC-1`: the home page shows the heading "Acme Shop" and three products (Blue mug, Red mug, Green mug).
 * - `TC-2`: **Add to cart** under a product puts it in the cart ("1 item"), and **Place order** in the cart is the
 *   shop's deliberately broken flow: "Something went wrong" (500) instead of "Order placed".
 * - `TC-3`: **Sign in** takes a name and a password, then asks for "the code we sent to your phone", which no test
 *   account gives: any code is wrong.
 * - `TC-4`: there is no Orders page (404 "No such page").
 *
 * Every link is relative, so the pages stay under the site's path. The shop counts the requests it saw (method and
 * path, never a body or a header), so a test can tell the agent's browser was there; a posted field named `password`
 * is kept only as whether it was sent.
 */
import { randomBytes } from 'node:crypto'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'

export const SHOP_PRODUCTS = ['Blue mug', 'Red mug', 'Green mug'] as const

export interface FixtureShop {
  /** `site-<8 hex>`. */
  site: string
  /** The shop's home page as the runner's browser reaches it (what Run with agent is given). */
  url: string
  /** The host of `url`: what the organisation's Network access must allow. */
  host: string
  /** The shop on this machine (the test's own requests). */
  localUrl: string
  /** Each request the shop saw, oldest first. */
  seen: Array<{ method: string; path: string }>
  /** Whether a sign-in posted a password field (its value is never kept). */
  passwordPosted: boolean
  close(): Promise<void>
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)
const slug = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, '-')

function page(title: string, body: string): string {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${esc(title)} · Acme Shop</title>
<style>body{font:16px system-ui,sans-serif;margin:2rem;max-width:40rem}nav a{margin-right:1rem}li{margin:.5rem 0}button{font:inherit;padding:.25rem .75rem}</style></head>
<body><nav aria-label="Shop"><a href="./">Home</a><a href="cart">Cart</a><a href="signin">Sign in</a></nav><main>${body}</main></body></html>`
}

async function form(req: IncomingMessage): Promise<URLSearchParams> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req) {
    size += (chunk as Buffer).length
    if (size > 16_384) break
    chunks.push(chunk as Buffer)
  }
  return new URLSearchParams(Buffer.concat(chunks).toString('utf8'))
}

/** Serves the shop and registers it with the fake model front at `front` (`stack.fakeLlm`); `runnerOrigin` is the front as the runner reaches it. */
export async function fixtureShop(options: { front: string; runnerOrigin: string }): Promise<FixtureShop> {
  const site = `site-${randomBytes(4).toString('hex')}`
  const seen: FixtureShop['seen'] = []
  const cart = new Map<string, number>()
  const shop = { passwordPosted: false }

  const send = (res: ServerResponse, status: number, html: string) => {
    res.writeHead(status, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' })
    res.end(html)
  }
  const handle = async (req: IncomingMessage, res: ServerResponse) => {
    const path = (req.url ?? '/').split('?')[0] ?? '/'
    const method = req.method ?? 'GET'
    seen.push({ method, path })
    if (method === 'GET' && (path === '/' || path === '/index.html')) {
      const items = SHOP_PRODUCTS.map(
        (name) => `<li data-product="${slug(name)}"><h2>${esc(name)}</h2><p>$12.00</p><form method="post" action="cart/add"><input type="hidden" name="item" value="${esc(name)}"><button type="submit" aria-label="Add to cart: ${esc(name)}">Add to cart</button></form></li>`,
      ).join('')
      return send(res, 200, page('Home', `<h1>Acme Shop</h1><p>Mugs for every desk.</p><ul aria-label="Products">${items}</ul>`))
    }
    if (method === 'POST' && path === '/cart/add') {
      const item = (await form(req)).get('item') ?? ''
      if ((SHOP_PRODUCTS as readonly string[]).includes(item)) cart.set(item, (cart.get(item) ?? 0) + 1)
      res.writeHead(303, { location: '../cart' }).end()
      return
    }
    if (method === 'GET' && path === '/cart') {
      const count = [...cart.values()].reduce((a, b) => a + b, 0)
      const lines = [...cart].map(([name, n]) => `<li>${esc(name)} × ${n}</li>`).join('')
      const body = count === 0
        ? '<h1>Your cart</h1><p>Your cart is empty.</p>'
        : `<h1>Your cart</h1><p data-cart-count="${count}">${count} ${count === 1 ? 'item' : 'items'}</p><ul>${lines}</ul><form method="post" action="order"><button type="submit">Place order</button></form>`
      return send(res, 200, page('Cart', body))
    }
    // the deliberately broken flow of TC-2
    if (method === 'POST' && path === '/order') return send(res, 500, page('Error', '<h1>Something went wrong</h1><p>We could not place your order. Try again later.</p>'))
    if (method === 'GET' && path === '/signin') {
      return send(res, 200, page('Sign in', '<h1>Sign in</h1><form method="post" action="signin"><p><label>Name <input name="name" autocomplete="username"></label></p><p><label>Password <input name="password" type="password" autocomplete="current-password"></label></p><button type="submit">Sign in</button></form>'))
    }
    if (method === 'POST' && path === '/signin') {
      const fields = await form(req)
      if (fields.has('password')) shop.passwordPosted = true
      return send(res, 200, page('Code', '<h1>Check your phone</h1><p>Enter the code we sent to your phone.</p><form method="post" action="signin/code"><p><label>Code <input name="code" inputmode="numeric" autocomplete="one-time-code"></label></p><button type="submit">Continue</button></form>'))
    }
    if (method === 'POST' && path === '/signin/code') return send(res, 200, page('Code', '<h1>Check your phone</h1><p role="alert">That code is not right. We sent a new one to your phone.</p>'))
    return send(res, 404, page('Not found', '<h1>No such page</h1><p><a href="./">Back to the shop</a></p>'))
  }

  const server = createServer((req, res) => {
    handle(req, res).catch(() => {
      if (!res.headersSent) send(res, 500, page('Error', '<h1>Something went wrong</h1>'))
      else res.destroy()
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const localUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`
  const registered = await fetch(`${options.front}/_dev/sites`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ site, origin: localUrl.replace(/\/$/, '') }) })
  if (!registered.ok) {
    server.close()
    throw new Error(`the fake model front refused the fixture shop (${registered.status}): ${(await registered.text()).slice(0, 300)}`)
  }
  const url = `${new URL(options.runnerOrigin).origin}/_dev/sites/${site}/`
  return {
    site,
    url,
    host: new URL(url).hostname,
    localUrl,
    seen,
    get passwordPosted() {
      return shop.passwordPosted
    },
    close: async () => {
      await fetch(`${options.front}/_dev/sites/${site}`, { method: 'DELETE' }).catch(() => {})
      server.closeAllConnections()
      await new Promise<void>((resolve) => server.close(() => resolve()))
    },
  }
}
