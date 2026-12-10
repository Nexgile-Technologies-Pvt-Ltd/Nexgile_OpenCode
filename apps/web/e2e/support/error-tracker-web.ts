/**
 * The web app built with an error tracker address, and a fake error tracker (OPS-07 step 7's consent case).
 *
 * The stack's web server has no `NEXGILE_WEB_PUBLIC_SENTRY_DSN`, so its reporter never loads, and giving the whole stack
 * one would turn on WEB-02's first-run question in every journey. The consent case therefore starts what a deployed
 * build with a tracker is, for itself only:
 *
 * - a fake tracker on `127.0.0.1:<port>` that records every request it gets (Sentry's envelopes) and answers 200 with
 *   CORS headers, so the browser logs nothing;
 * - a Vite dev server of the web app (`apps/web/vite.config.ts`, the stack's config, run in this worker) on
 *   `localhost:<port>` with `NEXGILE_WEB_PUBLIC_SENTRY_DSN` naming the fake tracker, its `/api` proxied to the stack's
 *   platform-api, and a cache folder of its own (the stack's Vite server keeps using `apps/web/node_modules/.vite`).
 *   The page's policy then allows the tracker's origin (`connect-src`, WEB-10), as a deployed build's does.
 *
 * The host is the stack's web host (`localhost`): the session cookie is the host's, whatever the port, so a person
 * signed in on the stack's web app is signed in here too.
 */
import { createServer as createHttpServer, type IncomingMessage, type Server } from 'node:http'
import { mkdtempSync, rmSync } from 'node:fs'
import { createServer as createNetServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { REPO_ROOT } from './people.ts'
import { stack } from './stack.ts'

export interface TrackerRequest {
  method: string
  path: string
  body: string
}

export interface ErrorTrackerWeb {
  /** The web app with the tracker's address, `http://localhost:<port>`. */
  web: string
  /** The fake tracker's origin. */
  tracker: string
  /** Every request the tracker got, in order. */
  requests(): TrackerRequest[]
  close(): Promise<void>
}

/** The project id and public key of the tracker's address (`http://<key>@127.0.0.1:<port>/<project>`). */
export const TRACKER_PROJECT = '1'
export const TRACKER_KEY = 'e2e0public0key'

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createNetServer()
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      server.close(() => (typeof address === 'object' && address ? resolve(address.port) : reject(new Error('no port'))))
    })
  })
}

function readBody(request: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    request.on('data', chunk => chunks.push(Buffer.from(chunk)))
    request.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    request.on('error', reject)
  })
}

async function startTracker(): Promise<{ origin: string; requests: TrackerRequest[]; server: Server }> {
  const requests: TrackerRequest[] = []
  const server = createHttpServer((request, response) => {
    const cors = {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Headers': '*',
      'Access-Control-Allow-Methods': 'POST, OPTIONS',
    }
    if (request.method === 'OPTIONS') {
      response.writeHead(204, cors).end()
      return
    }
    void readBody(request).then(body => {
      requests.push({ method: request.method ?? '', path: request.url ?? '', body })
      response.writeHead(200, { ...cors, 'Content-Type': 'application/json' }).end('{}')
    })
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  if (!address || typeof address !== 'object') throw new Error('the fake error tracker did not start')
  return { origin: `http://127.0.0.1:${address.port}`, requests, server }
}

/** Starts the fake tracker and the web app that reports to it; `close()` stops both. */
export async function startErrorTrackerWeb(): Promise<ErrorTrackerWeb> {
  const tracker = await startTracker()
  const port = await freePort()
  const cacheDir = mkdtempSync(join(tmpdir(), 'nexgile-web-tracker-vite-'))
  const host = new URL(stack.web).hostname
  const env = {
    NEXGILE_WEB_PUBLIC_SENTRY_DSN: `http://${TRACKER_KEY}@${new URL(tracker.origin).host}/${TRACKER_PROJECT}`,
    NEXGILE_WEB_PUBLIC_RELEASE: 'e2e-error-tracker',
    NEXGILE_WEB_PUBLIC_FRAMES_ORIGIN: stack.frames,
    NEXGILE_WEB_PLATFORM_URL: stack.api,
  }
  // Vite reads the bundle's NEXGILE_WEB_PUBLIC_* values and the proxy target while it resolves the config: set for
  // that moment only, so nothing else in this worker sees them
  const before = Object.fromEntries(Object.keys(env).map(key => [key, process.env[key]]))
  Object.assign(process.env, env)
  let server: import('vite').ViteDevServer
  try {
    const { createServer } = await import('vite')
    server = await createServer({
      configFile: join(REPO_ROOT, 'apps/web/vite.config.ts'),
      cacheDir,
      logLevel: 'warn',
      clearScreen: false,
      server: { port, strictPort: true, host, hmr: false },
      // The reporter imports Sentry only on the person's yes: bundled at the start, so that first import never makes
      // Vite optimise a new dependency mid-test (which would answer the page's import with an outdated version)
      optimizeDeps: { include: ['@sentry/react'] },
    })
  } finally {
    for (const [key, value] of Object.entries(before)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  }
  await server.listen()
  return {
    web: `http://${host}:${port}`,
    tracker: tracker.origin,
    requests: () => [...tracker.requests],
    async close() {
      // The browser keeps its connections open: end them, or closing waits for them
      await Promise.race([server.close().catch(() => {}), new Promise(resolve => setTimeout(resolve, 10_000))])
      tracker.server.closeAllConnections()
      await new Promise<void>(resolve => tracker.server.close(() => resolve()))
      rmSync(cacheDir, { recursive: true, force: true })
    },
  }
}

/** The item types of a Sentry envelope (`event`, `session`, …), from its item header lines. */
export function envelopeItemTypes(body: string): string[] {
  return body
    .split('\n')
    .slice(1)
    .flatMap(line => {
      try {
        const header = JSON.parse(line) as { type?: unknown }
        return typeof header.type === 'string' && Object.keys(header).every(key => ['type', 'length', 'content_type', 'filename', 'attachment_type', 'item_count'].includes(key)) ? [header.type] : []
      } catch {
        return []
      }
    })
}
