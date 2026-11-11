/**
 * A stand-in for a Sentry ingest endpoint, so tests can check exactly what the
 * app's crash reporting sends (issue #8) without a Sentry account or network.
 * It accepts envelopes at `POST /api/<project>/envelope/` and records them.
 */
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { gunzipSync } from 'node:zlib'

export interface FakeSentryServer {
  /** DSN that points the app at this server. */
  dsn: string
  /** Raw envelope bodies, in arrival order. */
  envelopes: string[]
  close(): Promise<void>
}

export async function startFakeSentryServer(): Promise<FakeSentryServer> {
  const envelopes: string[] = []
  const server: Server = createServer((req, res) => {
    const chunks: Buffer[] = []
    req.on('data', chunk => chunks.push(Buffer.from(chunk)))
    req.on('end', () => {
      let body = Buffer.concat(chunks)
      if (req.headers['content-encoding'] === 'gzip') body = gunzipSync(body)
      if (req.method === 'POST' && /\/api\/\d+\/envelope\/?/.test(req.url ?? '')) envelopes.push(body.toString('utf-8'))
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end('{}')
    })
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address() as AddressInfo
  return {
    dsn: `http://e2epublickey@127.0.0.1:${port}/1`,
    envelopes,
    close: () => new Promise(resolve => server.close(() => resolve())),
  }
}
