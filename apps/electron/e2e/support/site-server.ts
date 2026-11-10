/**
 * A local web server with two "sites" for browser end-to-end tests: the same server answers as
 * `http://127.0.0.1:<port>` and as `http://localhost:<port>`, so a test can allow one host and
 * block the other without network access. It records the Host of every request, so a test can
 * check that a refused site was never contacted. `/broken` logs a console error, loads a missing
 * script (`/missing…` answers 404) and throws on load.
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
