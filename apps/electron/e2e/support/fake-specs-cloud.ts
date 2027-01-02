/**
 * The fake Nexgile Cloud of HND-03's tests (`packages/server-core/src/work-items/__tests__/fake-specs-cloud.ts`: HND-01's
 * Specs MCP tools, HND-06's OAuth metadata, an authorize that approves at once, token and revoke, and the fixture of 30
 * items in 2 projects, 12 of them assigned to the signed-in person) served by Node's http server on 127.0.0.1, for
 * `work-items.e2e.ts`. The fake is Web-standard (`handle(Request): Promise<Response>`), so this only turns Node's
 * request into a `Request` and the `Response` back.
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { FakeSpecsCloud } from '../../../../packages/server-core/src/work-items/__tests__/fake-specs-cloud'

export { FakeSpecsCloud, FAKE_ORG, ME, ME_EMAIL, MY_KEYS } from '../../../../packages/server-core/src/work-items/__tests__/fake-specs-cloud'

export interface ServedFakeSpecsCloud {
  cloud: FakeSpecsCloud
  /** `http://127.0.0.1:<port>`, for NEXGILE_CLOUD_URL. */
  address: string
  /** For a line that stays open (`folders-cloud.ts`). */
  server: Server
  close(): Promise<void>
}

async function toRequest(base: string, req: IncomingMessage): Promise<Request> {
  const chunks: Buffer[] = []
  for await (const chunk of req) chunks.push(chunk as Buffer)
  const headers = new Headers()
  for (const [name, value] of Object.entries(req.headers)) {
    if (name === 'host' || name === 'connection' || value === undefined) continue
    for (const each of Array.isArray(value) ? value : [value]) headers.append(name, each)
  }
  const method = req.method ?? 'GET'
  return new Request(new URL(req.url ?? '/', base), {
    method,
    headers,
    ...(method === 'GET' || method === 'HEAD' ? {} : { body: Buffer.concat(chunks) }),
  })
}

async function send(res: ServerResponse, response: Response): Promise<void> {
  const headers: Record<string, string> = {}
  response.headers.forEach((value, name) => { headers[name] = value })
  res.writeHead(response.status, headers)
  // as it comes: the lines of an answer that takes its time (`map-cloud.ts`), until nobody listens any more
  const lines = response.body?.getReader()
  res.on('close', () => void lines?.cancel().catch(() => undefined))
  for (let next = await lines?.read(); next && !next.done; next = await lines?.read()) res.write(next.value)
  res.end()
}

export async function startFakeSpecsCloud(cloud = new FakeSpecsCloud()): Promise<ServedFakeSpecsCloud> {
  const server = createServer((req, res) => {
    void (async () => {
      try {
        await send(res, await cloud.handle(await toRequest(cloud.address, req)))
      } catch (error) {
        res.writeHead(500, { 'content-type': 'text/plain' })
        res.end(error instanceof Error ? error.message : String(error))
      }
    })()
  })
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  const { port } = server.address() as AddressInfo
  cloud.address = `http://127.0.0.1:${port}`
  return {
    cloud,
    address: cloud.address,
    server,
    close: () => new Promise<void>(resolve => {
      server.closeAllConnections()
      server.close(() => resolve())
    }),
  }
}
