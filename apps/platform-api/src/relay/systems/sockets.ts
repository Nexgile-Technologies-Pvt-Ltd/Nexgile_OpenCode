/**
 * MCH-12 (#2337): the two WebSockets of a connection to a system in a company's network, `tunnels.ts` between them:
 *
 * - `GET /internal/v1/runner/systems/tunnel` on the internal listener: a runner, with its session token;
 * - `GET /api/v1/relay/tunnels/:orderId` on the public one: a relay, with a signed request, for an order that it took.
 *
 * Neither is one that a browser opens: a request that names an origin is refused.
 */
import { RELAY_HEADERS, ROUTES } from '@nexgile/platform-client'
import { SYSTEMS_TUNNEL_PATH } from '@nexgile/platform-client/internal'
import { TUNNEL_LIMITS } from '@nexgile/tunnel'
import type { ServerWebSocket } from 'bun'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError, toErrorResponse } from '../../http/errors.ts'
import type { WebSocketData, WebSocketRoute } from '../../server.ts'
import { signedInForTunnel } from '../routes.ts'
import type { LineEvents } from './crossing.ts'
import type { Runner, SocketLine } from './tunnels.ts'

type State = { events: LineEvents | null; early: (string | Uint8Array)[]; isClosed: boolean }
type Socket<D extends Record<string, unknown>> = ServerWebSocket<WebSocketData<D>>

/** What comes before it is known where it goes. A relay says one word and waits. */
const EARLY_MESSAGES = 8

const lineOf = (ws: Socket<{ state: State }>): SocketLine => ({
  send: (message) => void ws.send(message),
  close: () => ws.close(1000),
  waiting: () => ws.getBufferedAmount(),
})

const handlers = {
  message(ws: Socket<{ state: State }>, message: string | Buffer) {
    const { state } = ws.data
    if (Buffer.byteLength(message) > TUNNEL_LIMITS.maxPayloadBytes) return void ws.close(1009)
    if (state.events) return state.events.heard(message)
    if (state.early.push(message) > EARLY_MESSAGES) ws.close(1008)
  },
  close(ws: Socket<{ state: State }>) {
    const { state } = ws.data
    state.isClosed = true
    state.events?.lost()
  },
}

function begin(state: State, events: LineEvents): void {
  state.events = events
  for (const message of state.early.splice(0)) events.heard(message)
  if (state.isClosed) events.lost()
}

const refusedWith = (err: unknown, requestId: string): Response => {
  if (err instanceof ApiError) return toErrorResponse(err, requestId)
  throw err
}
const requireProgram = (req: Request): void => {
  if (req.headers.has('origin')) throw new ApiError('forbidden', 'This address is for programs, not for pages.')
}

export function runnerTunnelRoute(deps: AppDeps): WebSocketRoute<{ state: State; runner: Runner }> {
  // the same credential as the list needs
  const route = ROUTES['runner.systems']
  return {
    kind: 'systems-program',
    match: (url) => url.pathname === SYSTEMS_TUNNEL_PATH,
    async upgrade(req, _server, { requestId, clientIp }) {
      try {
        requireProgram(req)
        const principal = await deps.runnerControl.authenticator.authenticate({ request: req, route, requestId, clientIp, log: deps.logger.child({ request_id: requestId, route: route.id }) })
        if (principal.kind !== 'runner' || principal.credential !== 'session') throw new ApiError('unauthenticated')
        // a thread's machine (MCH-1) reaches what its workspace reaches, within the limits of that workspace
        const { orgId, homeWorkspaceId, runnerInstanceId } = principal
        return { data: { state: { events: null, early: [], isClosed: false }, runner: { orgId, workspaceId: homeWorkspaceId, runnerInstanceId } } }
      } catch (err) {
        return refusedWith(err, requestId)
      }
    },
    handlers: {
      ...handlers,
      open: (ws) => begin(ws.data.state, deps.relays.systems.tunnels.program(ws.data.runner, lineOf(ws))),
    },
  }
}

const RELAY_PATH = /^\/api\/v1\/relay\/tunnels\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/

export function relayTunnelRoute(deps: AppDeps): WebSocketRoute<{ state: State; relay: { orgId: string; relayId: string }; orderId: string }> {
  return {
    kind: 'systems-relay',
    match: (url) => RELAY_PATH.test(url.pathname),
    async upgrade(req, _server, { requestId, clientIp }) {
      try {
        requireProgram(req)
        if (!req.headers.has(RELAY_HEADERS.relay)) throw new ApiError('unauthenticated')
        const path = new URL(req.url).pathname
        const { orgId, relayId } = await signedInForTunnel(deps, clientIp, req.headers, path)
        deps.relays.systems.requireOn(orgId)
        return { data: { state: { events: null, early: [], isClosed: false }, relay: { orgId, relayId }, orderId: RELAY_PATH.exec(path)![1]! } }
      } catch (err) {
        return refusedWith(err, requestId)
      }
    },
    handlers: {
      ...handlers,
      open(ws) {
        const { state, relay, orderId } = ws.data
        void deps.relays.systems.tunnels
          .relay(relay, orderId, lineOf(ws))
          .then((events) => {
            if (events && events !== 'elsewhere') return begin(state, events)
            // nobody waits for it any more: a line that ends without a word says so
            if (events) ws.send(JSON.stringify({ t: 'elsewhere' }))
            ws.close(1000)
          })
          .catch((err: unknown) => {
            deps.logger.error('The line of a relay could not be joined to its connection', { event: 'systems.line_failed', org_id: relay.orgId, relay_id: relay.relayId, err })
            ws.close(1011)
          })
      },
    },
  }
}
