/**
 * Made-up test environments of a shop, for the sign-ins of the browser that hold for a whole organisation (SHW-9, #2347). Development and tests only. A part of
 * `fake-oauth-mcp` (port 4130, `/test-shop/<run>/`), because a workspace of the local stack reaches that port when its organisation allows `host.docker.internal`.
 *
 * Each `<run>` is a shop of its own, made when somebody opens it: its pages ask for a sign-in, and its cookie holds for its path alone. It is as strict as a real one: a wrong
 * password, a code that was used before or a session that ended lets nobody in, and it writes down who tried.
 *
 * `GET /test-shop/_dev/<run>` says what happened there; `POST` changes it: `{"end":true}` ends every session, `password`, `code` (a code of an authenticator is asked for as well),
 * `riddle` (after the password a picture is asked for), `tied` (a session holds only in the browser that signed in), `hours` (how long a session holds) and `slowMs`.
 * All workspaces of one machine come from one address: for them `end` a moment after a sign-in was shared looks like a site that ties it to a place.
 */
import type { IncomingMessage, ServerResponse } from 'node:http'
import { totpCode } from '../../packages/shared/src/config/browser-test-accounts.ts'

export const TEST_SHOP_USER = 'buyer@shop.test'
export const TEST_SHOP_PASSWORD = 'made-up-shop-word-41'
/** What an authenticator app is given for this user. */
export const TEST_SHOP_AUTHENTICATOR = 'JBSWY3DPEHPK3PXP'
const RUN = /^[a-z0-9][a-z0-9-]{0,60}$/
/** Shops that are remembered; the oldest goes. */
const RUNS = 200

interface Session {
  until: number
  browser: string
}
interface Shop {
  password: string
  code: boolean
  riddle: boolean
  tied: boolean
  hours: number
  slowMs: number
  sessions: Map<string, Session>
  /** Each try to sign in, the first first: whether it got in. */
  tries: boolean[]
  usedCodes: Set<string>
  /** Orders that were sent. */
  notes: string[]
}
type Changes = Partial<Pick<Shop, 'password' | 'code' | 'riddle' | 'tied' | 'hours' | 'slowMs'>> & { end?: boolean }

const escape = (text: string) => text.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)
const STYLE = `body{margin:0;font:16px/1.5 system-ui,sans-serif;color:#1f2430;background:#f6f7f9}header{background:#fff;border-bottom:1px solid #dfe3ea;padding:14px 24px;display:flex;justify-content:space-between}
main{max-width:640px;margin:32px auto;padding:0 24px}form{display:grid;gap:14px;max-width:320px}label{display:grid;gap:4px}input,textarea{font:inherit;padding:8px 10px;border:1px solid #b9c0cc;border-radius:6px}
button{font:inherit;padding:8px 14px;border:0;border-radius:6px;background:#2557d6;color:#fff;justify-self:start}table{border-collapse:collapse;width:100%}td,th{text-align:left;padding:8px 0;border-bottom:1px solid #dfe3ea}`
const page = (title: string, body: string, who = '') =>
  `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${escape(title)}</title><style>${STYLE}</style><header><b>Shop, staging</b><span id="who">${escape(who)}</span></header><main><h1>${escape(title)}</h1>${body}</main></html>`

export class FakeTestShops {
  readonly shops = new Map<string, Shop>()
  constructor(private readonly now: () => number = Date.now) {}

  shop(run: string): Shop {
    let shop = this.shops.get(run)
    if (!shop) {
      shop = { password: TEST_SHOP_PASSWORD, code: false, riddle: false, tied: false, hours: 24, slowMs: 0, sessions: new Map(), tries: [], usedCodes: new Set(), notes: [] }
      this.shops.set(run, shop)
      if (this.shops.size > RUNS) this.shops.delete(this.shops.keys().next().value!)
    }
    return shop
  }

  /** False: another part of the service answers. */
  async answer(req: IncomingMessage, res: ServerResponse, url: URL, readBody: () => Promise<string>): Promise<boolean> {
    const [, area, run = '', ...rest] = url.pathname.split('/')
    if (area !== 'test-shop') return false
    if (run === '_dev') {
      const shop = RUN.test(rest[0] ?? '') ? this.shop(rest[0]!) : null
      if (!shop) return this.send(res, 404, page('Not found', ''))
      if (req.method === 'POST') {
        const { end, ...changes } = JSON.parse(await readBody()) as Changes
        Object.assign(shop, changes)
        if (end) shop.sessions.clear()
      }
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ sessions: shop.sessions.size, tries: shop.tries, notes: shop.notes }))
      return true
    }
    if (!RUN.test(run)) return this.send(res, 404, page('Not found', ''))
    const [shop, base, path] = [this.shop(run), `/test-shop/${run}`, `/${rest.join('/')}`]
    const goes = (to: string, cookie?: string) => {
      res.writeHead(303, { location: to, ...(cookie ? { 'set-cookie': cookie } : {}) })
      res.end()
      return true
    }
    // as a real one: its cookie holds for what is below its address
    if (url.pathname === base) return goes(`${base}/${url.search}`)
    const browser = String(req.headers['user-agent'] ?? '') + String(req.socket.remoteAddress ?? '')
    const id = /(?:^|; )shop_session=([\w-]+)/.exec(req.headers.cookie ?? '')?.[1] ?? ''
    const session = shop.sessions.get(id)
    const isIn = session !== undefined && session.until > this.now() && (!shop.tied || session.browser === browser)
    const fields = req.method === 'POST' ? new URLSearchParams(await readBody()) : new URLSearchParams()
    const next = (() => {
      const to = url.searchParams.get('next') ?? '/'
      return /^\/[\w-]*$/.test(to) ? to : '/'
    })()
    const signIn = (said = '') =>
      page('Sign in', `${said ? `<p role="alert">${said}</p>` : ''}<form method="post" action="${base}/sign-in?next=${encodeURIComponent(next)}"><label>Email <input name="email" type="email" autocomplete="username"></label><label>Password <input name="password" type="password" autocomplete="current-password"></label><button id="go">Sign in</button></form>`)
    const code = (said = '') =>
      page('One more step', `${said ? `<p role="alert">${said}</p>` : ''}<form method="post" action="${base}/code?next=${encodeURIComponent(next)}"><label>Code of your authenticator app <input name="code" inputmode="numeric" maxlength="6" autocomplete="one-time-code"></label><button>Go on</button></form>`)
    const enters = () => {
      const made = crypto.randomUUID()
      shop.sessions.set(made, { until: this.now() + shop.hours * 3_600_000, browser })
      return goes(`${base}${next}`, `shop_session=${made}; Path=${base}/; HttpOnly; SameSite=Lax`)
    }
    if (path === '/sign-in') {
      if (req.method !== 'POST') return this.send(res, 200, signIn())
      if (shop.slowMs) await new Promise((done) => setTimeout(done, shop.slowMs))
      const isRight = fields.get('email') === TEST_SHOP_USER && fields.get('password') === shop.password
      shop.tries.push(isRight)
      if (!isRight) return this.send(res, 200, signIn('The email address or the password is not right.'))
      if (shop.riddle) return this.send(res, 200, page('Are you a person?', '<p>Say what you see in the picture.</p><form method="post"><label>In the picture is <input name="riddle"></label><button>Go on</button></form>'))
      return shop.code ? this.send(res, 200, code()) : enters()
    }
    if (path === '/code' && req.method === 'POST') {
      const typed = fields.get('code') ?? ''
      const isRight = !shop.usedCodes.has(typed) && typed === totpCode(TEST_SHOP_AUTHENTICATOR)
      shop.usedCodes.add(typed)
      return isRight ? enters() : this.send(res, 200, code('This code is not right.'))
    }
    if (path === '/sign-out') {
      shop.sessions.delete(id)
      return goes(`${base}/sign-in`, `shop_session=; Path=${base}/; Max-Age=0`)
    }
    if (!isIn) return goes(`${base}/sign-in?next=${encodeURIComponent(path)}`)
    if (path === '/order' && req.method === 'POST') {
      shop.notes.push(String(fields.get('note')))
      return goes(`${base}/`)
    }
    if (path === '/order') return this.send(res, 200, page('New order', `<form method="post"><label>Note <textarea name="note" id="note"></textarea></label><button id="send">Send</button></form>`, TEST_SHOP_USER))
    if (path !== '/') return this.send(res, 404, page('Not found', '', TEST_SHOP_USER))
    return this.send(res, 200, page('Orders', `<table><tr><th>Order</th><th>Pieces</th></tr><tr><td>S-0815</td><td>3</td></tr><tr><td>S-0816</td><td>1</td></tr></table><p><a id="order" href="${base}/order">New order</a> · <a id="out" href="${base}/sign-out">Sign out</a></p>`, TEST_SHOP_USER))
  }

  private send(res: ServerResponse, status: number, html: string): true {
    res.writeHead(status, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' })
    res.end(html)
    return true
  }
}
