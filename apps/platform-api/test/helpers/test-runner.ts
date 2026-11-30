/**
 * The test runner of PLT-15 step 6: a `WsRpcServer` on 127.0.0.1 (a free port) that requires a token on the
 * handshake, records every token it is given and accepts it, and answers `test:echo` with its arguments. Point
 * `FakeRunnerProvider`'s `endpoint` option at `endpoint()` to make a workspace's runner this server, or give the
 * URL to `callRunner` through a stub of `ensureRunning`.
 *
 * `GET /health` answers 200 (PLT-07's readiness check). `handle(channel, fn)` adds or replaces a handler (`never`
 * gives one that never answers, for timeouts); `push(channel, ...args)` sends a push to every connected client;
 * `refuse = true` refuses the next handshakes.
 */
import { WsRpcServer } from '@nexgile/server-core/transport'
import type { RunnerEndpoint } from '../../src/modules/runners/provider.ts'

export interface TestRunner {
  server: WsRpcServer
  /** The RPC URL (`ws://127.0.0.1:<port>`). */
  url: string
  /** Every handshake token, in order. */
  tokens: string[]
  /** Handshakes accepted. */
  connections: () => number
  /** Clients connected now. */
  connected: () => number
  /** Refuse the handshakes that come next (4005, `AUTH_FAILED`). */
  refuse: boolean
  endpoint(): RunnerEndpoint
  handle(channel: string, fn: (...args: unknown[]) => unknown): void
  push(channel: string, ...args: unknown[]): void
  close(): void
}

/** A handler that never answers. */
export const never = (): Promise<never> => new Promise<never>(() => {})

/** `port`: listen there instead of a free port (a test that starts the runner late, on a port it reserved). */
export async function startTestRunner(opts: { port?: number } = {}): Promise<TestRunner> {
  const tokens: string[] = []
  let accepted = 0
  const runner = {} as TestRunner
  runner.refuse = false
  const server = new WsRpcServer({
    host: '127.0.0.1',
    port: opts.port ?? 0,
    requireAuth: true,
    serverId: 'plt15-test-runner',
    // `GET /health` answers 200, so the fake provider's readiness check passes on this endpoint.
    httpHandler: (req, res) => {
      res.writeHead(req.url === '/health' ? 200 : 404, { 'content-type': 'text/plain' })
      res.end(req.url === '/health' ? 'ok' : 'not found')
    },
    validateToken: async (token) => {
      tokens.push(token)
      if (runner.refuse) return false
      accepted++
      return true
    },
  })
  // WsRpcServer takes one handler per channel for good; this map lets a test replace it.
  const handlers = new Map<string, (...args: unknown[]) => unknown>()
  const handle = (channel: string, fn: (...args: unknown[]) => unknown) => {
    if (!handlers.has(channel)) server.handle(channel, (_ctx, ...args: unknown[]) => handlers.get(channel)!(...args))
    handlers.set(channel, fn)
  }
  handle('test:echo', (...args) => args)
  await server.listen()
  const url = `ws://127.0.0.1:${server.port}`
  Object.assign(runner, {
    server,
    url,
    tokens,
    connections: () => accepted,
    connected: () => server.getConnectedClientCount(),
    endpoint: () => ({ rpcUrl: url, healthUrl: `http://127.0.0.1:${server.port}/health` }),
    handle,
    push: (channel: string, ...args: unknown[]) => server.push(channel, { to: 'all' }, ...args),
    close: () => server.close(),
  })
  return runner
}

/** The claims of a JWT, without checking it (the test runner records tokens; the tests check what they say). */
export function claimsOf(token: string): Record<string, unknown> {
  const part = token.split('.')[1]
  if (!part) throw new Error('not a JWT')
  return JSON.parse(Buffer.from(part, 'base64url').toString('utf8')) as Record<string, unknown>
}

/** The protected header of a JWT. */
export function headerOf(token: string): Record<string, unknown> {
  const part = token.split('.')[0]
  if (!part) throw new Error('not a JWT')
  return JSON.parse(Buffer.from(part, 'base64url').toString('utf8')) as Record<string, unknown>
}
