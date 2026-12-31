/**
 * The test runner of PLT-15 step 6: a `WsRpcServer` on 127.0.0.1 (a free port) that requires a token on the
 * handshake, records every token it is given and accepts it, and answers `test:echo` with its arguments. Point
 * `FakeRunnerProvider`'s `endpoint` option at `endpoint()` to make a workspace's runner this server, or give the
 * URL to `callRunner` through a stub of `ensureRunning`.
 *
 * `GET /health` answers 200 (PLT-07's readiness check). `handle(channel, fn)` adds or replaces a handler (`never`
 * gives one that never answers, for timeouts); `push(channel, ...args)` sends a push to every connected client;
 * `refuse = true` refuses the next handshakes.
 *
 * PLT-08's gateway tests also use: `verify` (check each token as RUN-01 does and keep the principal it gives; the
 * test passes a JWKS check), `hang` (never answer a handshake), `received` (the channel of every request that reached
 * the runner, refused or not), `clientIds()` and `invoke()` (server-to-client calls), and `principals`.
 */
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Duplex } from 'node:stream'
import { WsRpcServer, type Principal } from '@nexgile/server-core/transport'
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
  /** The channel of every request that reached the runner, in order (before its handler is looked up). */
  received: string[]
  /** OPS-04: the `traceparent` each of those requests' connection was upgraded with (undefined: none), in order. */
  traceparents: Array<string | undefined>
  /** The principal of each accepted handshake (with `verify`). */
  principals: Principal[]
  /** Clients connected now, by the id their handshake_ack gave. */
  clientIds(): string[]
  /** What each accepted handshake said (the server's view: workspace id, webContentsId, capabilities). */
  handshakes: Array<{ clientId: string; webContentsId: number | null; workspaceId: string | null; capabilities: string[] }>
  /** A server-to-client call, as the runner's `invokeClient` makes it. */
  invoke(clientId: string, channel: string, ...args: unknown[]): Promise<unknown>
  endpoint(): RunnerEndpoint
  handle(channel: string, fn: (...args: unknown[]) => unknown): void
  push(channel: string, ...args: unknown[]): void
  close(): void
}

/** A handler that never answers. */
export const never = (): Promise<never> => new Promise<never>(() => {})

export interface TestRunnerOptions {
  /** Listen there instead of a free port (a test that starts the runner late, on a port it reserved). */
  port?: number
  /** Check a token and say whose it is (null refuses with 4005), as RUN-01's runner does. */
  verify?: (token: string) => Promise<Principal | null>
  /** Never answer a handshake (a runner that accepts the connection and then hangs). */
  hang?: boolean
  /** Clients at once (WsRpcServer's default is 50; the gateway benchmark opens 1,000). */
  maxClients?: number
  /** SHW-1: plain requests and upgrades for the apps of the workspace, offered first (`createRunnerPreviews`). True: taken. */
  request?: (req: IncomingMessage, res: ServerResponse) => boolean
  upgrade?: (req: IncomingMessage, socket: Duplex, head: Buffer) => boolean
}

export async function startTestRunner(opts: TestRunnerOptions = {}): Promise<TestRunner> {
  const tokens: string[] = []
  const received: string[] = []
  const traceparents: Array<string | undefined> = []
  const principals: Principal[] = []
  const clients = new Set<string>()
  const handshakes: TestRunner['handshakes'] = []
  let accepted = 0
  const runner = {} as TestRunner
  runner.refuse = false
  const check = opts.verify
  const authenticate =
    check || opts.hang
      ? async (token: string): Promise<Principal | null> => {
          tokens.push(token)
          if (opts.hang) return never()
          if (runner.refuse) return null
          const principal = await check!(token)
          if (principal) {
            accepted++
            principals.push(principal)
          }
          return principal
        }
      : undefined
  const server = new WsRpcServer({
    ...(authenticate ? { authenticateToken: authenticate } : {}),
    authorizeRequest: (ctx, channel) => {
      received.push(channel)
      traceparents.push(ctx.traceparent)
    },
    onClientConnected: (info) => {
      clients.add(info.clientId)
      // the principal server-core reports alongside (RUN-12) is in `principals`, from the token check
      handshakes.push({ clientId: info.clientId, webContentsId: info.webContentsId, workspaceId: info.workspaceId, capabilities: info.capabilities })
    },
    onClientDisconnected: (clientId) => {
      clients.delete(clientId)
    },
    host: '127.0.0.1',
    port: opts.port ?? 0,
    ...(opts.maxClients ? { maxClients: opts.maxClients } : {}),
    requireAuth: true,
    serverId: 'plt15-test-runner',
    // `GET /health` answers 200, so the fake provider's readiness check passes on this endpoint.
    httpHandler: (req, res) => {
      if (opts.request?.(req, res)) return
      res.writeHead(req.url === '/health' ? 200 : 404, { 'content-type': 'text/plain' })
      res.end(req.url === '/health' ? 'ok' : 'not found')
    },
    ...(opts.upgrade ? { takeUpgrade: opts.upgrade } : {}),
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
    received,
    traceparents,
    principals,
    handshakes,
    clientIds: () => [...clients],
    invoke: (clientId: string, channel: string, ...args: unknown[]) => server.invokeClient(clientId, channel, ...args),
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
