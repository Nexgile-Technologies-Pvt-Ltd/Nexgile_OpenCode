/**
 * A local web server with two "sites" for browser end-to-end tests: the same server answers as
 * `http://127.0.0.1:<port>` and as `http://localhost:<port>`, so a test can allow one host and
 * block the other without network access. It records the Host of every request, so a test can
 * check that a refused site was never contacted. `/broken` logs a console error, loads a missing
 * script (`/missing…` answers 404) and throws on load. `/form` has a button that asks `confirm()`, a
 * date field, a file field and a select at fixed places, and writes what happened into `#result`
 * (BRW-11). `/signin` sets a cookie; `/device` shows the user agent the server got and the page's
 * cookies (BRW-10). `/login` is a sign-in form for `SITE_ACCOUNT` at fixed places; a right password sets a
 * session cookie and goes to `/account`, which sends anyone without it back to `/login` (BRW-12).
 * `/items` loads `/api/items` (a JSON list) on a button press and has an image with no
 * alt text, an unlabelled field, a list, a hover target and a drop zone (BRW-14).
 */
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'

/** The account `/login` accepts (BRW-12). */
export const SITE_ACCOUNT = { email: 'admin@shop.example', password: 'pw-Staging-7731!' }
const SIGNED_IN_COOKIE = 'sid=signed-in-admin'

export interface SiteServer {
  port: number
  /** http://127.0.0.1:<port> */
  allowedOrigin: string
  /** http://localhost:<port> */
  otherOrigin: string
  /** `host path` of every request, in order. */
  requests: string[]
  /** The passwords `/login` received, in order. */
  signInPasswords: string[]
  close(): Promise<void>
}

export async function startSiteServer(): Promise<SiteServer> {
  const requests: string[] = []
  const signInPasswords: string[] = []
  let port = 0
  const page = (title: string, body: string) =>
    `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title></head><body><h1>${title}</h1>${body}</body></html>`

  const server: Server = createServer((req, res) => {
    const host = (req.headers.host ?? '').split(':')[0] ?? ''
    const path = req.url ?? '/'
    requests.push(`${host} ${path}`)
    const other = `http://localhost:${port}`
    if (path === '/redirect') {
      res.writeHead(302, { location: `${other}/secret` })
      res.end()
      return
    }
    if (path === '/api/items') {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end('{"items":["Apple","Pear"]}')
      return
    }
    if (path.startsWith('/missing')) {
      res.writeHead(404, { 'content-type': 'text/plain' })
      res.end('not found')
      return
    }
    if (path.startsWith('/login') && req.method === 'POST') {
      let body = ''
      req.on('data', chunk => { body += chunk })
      req.on('end', () => {
        const form = new URLSearchParams(body)
        signInPasswords.push(form.get('password') ?? '')
        const ok = form.get('email') === SITE_ACCOUNT.email && form.get('password') === SITE_ACCOUNT.password
        res.writeHead(303, ok ? { location: '/account', 'set-cookie': `${SIGNED_IN_COOKIE}; Path=/; HttpOnly` } : { location: '/login?failed=1' })
        res.end()
      })
      return
    }
    if (path.startsWith('/account')) {
      if (!(req.headers.cookie ?? '').split(/;\s*/).includes(SIGNED_IN_COOKIE)) {
        res.writeHead(303, { location: '/login' })
        res.end()
        return
      }
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
      res.end(page('Account', `<p id="who">Signed in as ${SITE_ACCOUNT.email}</p><p id="pref"></p>
        <script>document.getElementById('pref').textContent = 'theme:' + (localStorage.getItem('theme') || 'none'); localStorage.setItem('theme', 'dark')</script>`))
      return
    }
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
    if (path.startsWith('/login')) {
      // Fixed places, for click-at: email at top 100, password at top 160, the button at top 220
      const at = (top: number) => `position:absolute;left:20px;top:${top}px;width:220px;height:30px`
      res.end(page('Sign in', `
        ${path.includes('failed') ? '<p id="failed">Wrong email or password</p>' : ''}
        <form method="post" action="/login">
          <input id="email" name="email" type="email" aria-label="Email" style="${at(100)}">
          <input id="password" name="password" type="password" aria-label="Password" style="${at(160)}">
          <button id="submit" type="submit" style="${at(220)}">Sign in</button>
        </form>`))
      return
    }
    if (path === '/broken') {
      // A page with a console error, a 404 and an uncaught exception on load (BRW-06)
      res.end(page('Broken page', `
        <script>console.error('Fixture: console error on load')</script>
        <script src="/missing.js"></script>
        <script>throw new Error('Fixture: uncaught error on load')</script>`))
      return
    }
    if (path === '/tall') {
      // A page 4500 px tall in three bands (BRW-14: screenshot --full in parts)
      res.end(page('Tall page', `
        <style>body { margin: 0 } .band { height: 1500px }</style>
        <div class="band" style="background:#c00"></div><div class="band" style="background:#0a0"></div><div class="band" style="background:#00c"></div>`))
      return
    }
    if (path === '/form') {
      // Page dialogs and pickers (BRW-11): each control sits at a fixed place, for click-at
      const at = (top: number) => `position:absolute;left:20px;top:${top}px;width:220px;height:30px`
      res.end(page('Form page', `
        <div id="result" style="position:absolute;left:300px;top:100px">none</div>
        <button id="delete" style="${at(100)}" onclick="document.getElementById('result').textContent = 'deleted:' + confirm('Delete the draft?')">Delete</button>
        <label for="when" style="position:absolute;left:20px;top:150px">Start date</label>
        <input id="when" type="date" min="2026-01-01" style="${at(180)}" onchange="document.getElementById('result').textContent = 'date:' + this.value">
        <label for="doc" style="position:absolute;left:20px;top:230px">Invoice</label>
        <input id="doc" type="file" accept=".txt" style="${at(260)}" onchange="document.getElementById('result').textContent = 'file:' + (this.files[0] ? this.files[0].name : '')" oncancel="document.getElementById('result').textContent = 'file:cancelled'">
        <label for="colour" style="position:absolute;left:20px;top:310px">Country</label>
        <select id="colour" style="${at(340)}" onchange="document.getElementById('result').textContent = 'country:' + this.value"><option value="fr">France</option><option value="gb">United Kingdom</option></select>
        <button id="print" style="${at(400)}" onclick="window.print(); document.getElementById('result').textContent = 'printed'">Print</button>
        <input id="month" aria-label="Month of the bill" type="month" value="2026-11" style="${at(440)}" onchange="document.getElementById('result').textContent = 'month:' + this.value">`))
      return
    }
    if (path === '/signin') {
      // A sign-in that sets a session cookie (BRW-10: switching device keeps it)
      res.end(page('Signed in', '<p>Welcome back</p>').replace('<head>', '<head><script>document.cookie = "account=ada; path=/"</script>'))
      return
    }
    if (path === '/device') {
      // What the server and the page see of the device (BRW-10)
      const agent = String(req.headers['user-agent'] ?? '').replace(/[<>&]/g, '')
      res.end(page('Device page', `
        <style>body { background: #fff } @media (prefers-color-scheme: dark) { body { background: #111; color: #eee } }</style>
        <p id="ua">${agent}</p>
        <p id="cookie"></p>
        <script>document.getElementById('cookie').textContent = document.cookie</script>`)
        .replace('<head>', '<head><meta name="viewport" content="width=device-width, initial-scale=1">'))
      return
    }
    if (path === '/items') {
      // Mocks, accessibility, verify, locators and low-level input (BRW-14); controls at fixed places
      const at = (top: number) => `position:absolute;left:20px;top:${top}px;width:200px;height:30px`
      res.end(page('Items page', `
        <button data-testid="load-items" style="${at(100)}" onclick="fetch('/api/items').then(r => document.getElementById('status').textContent = 'status:' + r.status).catch(() => document.getElementById('status').textContent = 'status:failed')">Load items</button>
        <div id="status" style="position:absolute;left:300px;top:100px">status:none</div>
        <input id="who" type="text" aria-label="Your name" style="${at(150)}">
        <label style="position:absolute;left:20px;top:200px"><input id="agree" type="checkbox"> I agree</label>
        <ul id="fruits" aria-label="Fruits" style="position:absolute;left:20px;top:240px;margin:0"><li>Apple</li><li>Pear</li></ul>
        <div id="hover-me" role="button" aria-label="Hover target" tabindex="0" style="${at(320)};background:#eee" onmouseenter="this.textContent = 'Hovered'">Hover me</div>
        <div id="drop-zone" role="button" aria-label="Drop zone" tabindex="0" style="${at(370)};background:#ddd" ondragover="event.preventDefault()" ondrop="event.preventDefault(); this.textContent = 'dropped:' + event.dataTransfer.getData('text/plain')">Drop here</div>
        <img src="/missing-picture.png" width="40" height="40" style="position:absolute;left:20px;top:420px">
        <input id="nolabel" type="text" style="position:absolute;left:80px;top:420px;width:100px">
        <p style="position:absolute;left:200px;top:420px;margin:0;color:#ccc;background:#fff">Low contrast note</p>`))
      return
    }
    if (path === '/' || path.startsWith('/home')) {
      res.end(page('Allowed home', `
        <a id="link-blocked" href="${other}/secret">Secret link</a>
        <a id="link-redirect" href="/redirect">Redirecting link</a>
        <button id="popup-blocked" onclick="window.open('${other}/secret', '_blank', 'width=500,height=500')">Open popup</button>
        <iframe id="frame-blocked" src="${other}/framed" width="300" height="100"></iframe>`))
      return
    }
    res.end(page(host === 'localhost' ? 'Secret page' : 'Allowed page', `<p>${host}${path}</p>`))
  })

  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  port = (server.address() as AddressInfo).port
  return {
    port,
    allowedOrigin: `http://127.0.0.1:${port}`,
    otherOrigin: `http://localhost:${port}`,
    requests,
    signInPasswords,
    close: () => new Promise<void>(resolve => {
      server.closeAllConnections()
      server.close(() => resolve())
    }),
  }
}
