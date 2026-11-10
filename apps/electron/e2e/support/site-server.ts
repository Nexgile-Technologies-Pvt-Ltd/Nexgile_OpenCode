/**
 * A local web server with two "sites" for browser end-to-end tests: the same server answers as
 * `http://127.0.0.1:<port>` and as `http://localhost:<port>`, so a test can allow one host and
 * block the other without network access. It records the Host of every request, so a test can
 * check that a refused site was never contacted. `/broken` logs a console error, loads a missing
 * script (`/missing…` answers 404) and throws on load. `/form` has a button that asks `confirm()`, a
 * date field, a file field and a select at fixed places, and writes what happened into `#result`
 * (BRW-11). `/signin` sets a cookie; `/device` shows the user agent the server got and the page's
 * cookies (BRW-10).
 */
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'

export interface SiteServer {
  port: number
  /** http://127.0.0.1:<port> */
  allowedOrigin: string
  /** http://localhost:<port> */
  otherOrigin: string
  /** `host path` of every request, in order. */
  requests: string[]
  close(): Promise<void>
}

export async function startSiteServer(): Promise<SiteServer> {
  const requests: string[] = []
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
    if (path.startsWith('/missing')) {
      res.writeHead(404, { 'content-type': 'text/plain' })
      res.end('not found')
      return
    }
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
    if (path === '/broken') {
      // A page with a console error, a 404 and an uncaught exception on load (BRW-06)
      res.end(page('Broken page', `
        <script>console.error('Fixture: console error on load')</script>
        <script src="/missing.js"></script>
        <script>throw new Error('Fixture: uncaught error on load')</script>`))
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
        <select id="colour" style="${at(340)}" onchange="document.getElementById('result').textContent = 'country:' + this.value"><option value="fr">France</option><option value="gb">United Kingdom</option></select>`))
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
    close: () => new Promise<void>(resolve => {
      server.closeAllConnections()
      server.close(() => resolve())
    }),
  }
}
