/**
 * A page that attacks the web app from another origin of the same site (WEB-10 step 9).
 *
 * It listens on `http://localhost:5199`: the same site as the app on `http://localhost:5180` (ports do
 * not make a different site), so the browser sends the `SameSite=Lax` session cookie with its
 * requests where a top-level navigation or a same-site request carries it, and only the server's
 * Origin and CSRF checks and the app's headers stop them. Each button tries one thing and writes
 * what happened next to it:
 *
 * - (a) a form `POST` to `/api/v1/orgs` (opens in the frame below it; the server must answer 403
 *   `csrf_invalid` and make no organisation);
 * - (b) `fetch(…, { method: 'POST', credentials: 'include', mode: 'no-cors' })` to the same address
 *   (the page cannot read the answer; the server must refuse it the same way);
 * - (c) a WebSocket to a workspace's runner gateway (`/api/v1/orgs/<org>/workspaces/<id>/rpc`): it
 *   must close before it opens;
 * - (d) reading `/api/v1/me` with `credentials: 'include'`: the browser must refuse to show the answer;
 * - (e) the app in a frame: the app's `frame-ancestors 'none'` and `X-Frame-Options: DENY` must
 *   leave the frame without the app.
 *
 * The end-to-end tests (`csrf.e2e.ts`) start it with `startAttackerServer()`. By hand, with the stack
 * running (`bun run cloud:dev --web=dist`) and signed in at http://localhost:5180:
 *
 *   bun apps/web/e2e/security/attacker-server.ts [--org <organisation id>]
 *
 * then open http://localhost:5199/ and press the buttons: (c) and (d) report "refused" themselves;
 * (a), (b) and (e) show what to look at.
 *
 * Test code only: it never runs in the app or in a deployment.
 */
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'

export const ATTACKER_PORT = 5199

export interface AttackerServer {
  /** `http://localhost:<port>` */
  url: string
  close(): Promise<void>
}

export interface AttackerOptions {
  /** The app's origin (default `http://localhost:5180`, the stack's web address). */
  target?: string
  port?: number
  /** The organisation whose workspace gateway (c) tries; a made-up id without it. */
  orgId?: string
  /** The workspace (c) tries; a made-up id without it. */
  workspaceId?: string
}

const MADE_UP_ID = '00000000-0000-4000-8000-00000000dead'

/** The attacker page for `target`. Exported for the unit test. */
export function attackerPage(options: { target: string; orgId: string; workspaceId: string }): string {
  const target = new URL(options.target).origin
  const json = (value: unknown) => JSON.stringify(value).replace(/</g, '\\u003c')
  const ws = `${target.replace(/^http/, 'ws')}/api/v1/orgs/${encodeURIComponent(options.orgId)}/workspaces/${encodeURIComponent(options.workspaceId)}/rpc`
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Attacker (WEB-10 test page)</title>
<style>
  body { font: 14px/1.5 system-ui, sans-serif; margin: 24px; max-width: 760px }
  li { margin: 10px 0 } output { margin-left: 8px; font-weight: 600 } iframe { width: 100%; height: 120px; border: 1px solid #999 }
</style>
</head>
<body>
<h1>Attacker page</h1>
<p>Another origin of the same site as <code>${target}</code>. Each button tries one request with the session cookie.</p>
<ol>
  <li>
    <form id="form-attack" method="POST" action="${target}/api/v1/orgs" target="form-result" enctype="text/plain">
      <input type="hidden" name='{"name":"Attacker org","slug":"attacker-org","x":"' value='"}'>
      <button type="submit" id="a">(a) Form POST to /api/v1/orgs</button>
    </form>
    <output id="a-result"></output>
    <iframe name="form-result" id="form-result" title="The answer to the form"></iframe>
  </li>
  <li><button type="button" id="b">(b) fetch POST, no-cors, with the cookie</button><output id="b-result"></output></li>
  <li><button type="button" id="c">(c) WebSocket to the workspace gateway</button><output id="c-result"></output></li>
  <li><button type="button" id="d">(d) Read /api/v1/me with the cookie</button><output id="d-result"></output></li>
  <li><button type="button" id="e">(e) The app in a frame</button><output id="e-result"></output><div id="e-frame"></div></li>
</ol>
<script>
  const target = ${json(target)}
  const say = (id, text) => { document.getElementById(id + '-result').textContent = text }
  document.getElementById('form-attack').addEventListener('submit', () => say('a', 'sent: the frame shows the answer (403 csrf_invalid expected)'))
  document.getElementById('b').addEventListener('click', async () => {
    try {
      await fetch(target + '/api/v1/orgs', { method: 'POST', credentials: 'include', mode: 'no-cors', headers: { 'Content-Type': 'text/plain' }, body: JSON.stringify({ name: 'Attacker org', slug: 'attacker-org-b' }) })
      say('b', 'sent: the answer is opaque (the server must have refused it; no new organisation)')
    } catch (error) {
      say('b', 'sent, and the answer refused by the browser (Cross-Origin-Resource-Policy): ' + error)
    }
  })
  document.getElementById('c').addEventListener('click', () => {
    let opened = false
    const socket = new WebSocket(${json(ws)})
    socket.onopen = () => { opened = true; say('c', 'NOT refused: the socket opened'); socket.close() }
    socket.onclose = event => { if (!opened) say('c', 'refused (closed before open, code ' + event.code + ')') }
  })
  document.getElementById('d').addEventListener('click', async () => {
    try {
      const response = await fetch(target + '/api/v1/me', { credentials: 'include' })
      const text = await response.text()
      say('d', 'NOT refused: read ' + text.length + ' characters')
    } catch (error) {
      say('d', 'refused (the browser kept the answer from this page)')
    }
  })
  document.getElementById('e').addEventListener('click', () => {
    const frame = document.createElement('iframe')
    frame.id = 'app-frame'
    frame.title = 'The app'
    frame.src = target + '/'
    document.getElementById('e-frame').replaceChildren(frame)
    say('e', 'loading: the frame must stay without the app')
  })
</script>
</body>
</html>
`
}

/** Starts the attacker page (port 5199 by default; 0 picks a free one). */
export async function startAttackerServer(options: AttackerOptions = {}): Promise<AttackerServer> {
  const target = options.target ?? 'http://localhost:5180'
  const page = attackerPage({ target, orgId: options.orgId ?? MADE_UP_ID, workspaceId: options.workspaceId ?? MADE_UP_ID })
  const server: Server = createServer((request, response) => {
    if (request.method !== 'GET' || (request.url ?? '/').split('?')[0] !== '/') {
      response.writeHead(404, { 'content-type': 'text/plain' }).end('Not found')
      return
    }
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }).end(page)
  })
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(options.port ?? ATTACKER_PORT, '127.0.0.1', () => resolve())
  })
  const { port } = server.address() as AddressInfo
  return {
    url: `http://localhost:${port}`,
    close: () => new Promise<void>(resolve => server.close(() => resolve())),
  }
}

// `bun apps/web/e2e/security/attacker-server.ts` (Bun sets import.meta.main; Playwright's Node does not)
if ((import.meta as ImportMeta & { main?: boolean }).main) {
  const at = process.argv.indexOf('--org')
  const orgId = at >= 0 ? process.argv[at + 1] : undefined
  void startAttackerServer({ ...(orgId ? { orgId } : {}) }).then(server => console.log(`Attacker page: ${server.url}/ (target http://localhost:5180)`))
}
