/**
 * SSH into this workspace, and its ports, from a person's own computer (CLI-4, docs/cloud/ssh.md): the runner's end of the lines that platform-api brings over the
 * runner's own port, one WebSocket for each connection.
 *
 * - **Who may ask:** only platform-api, with a token (`tunnel-calls.ts`) that names this workspace, this runner, who comes, and either one port or the one public key that
 *   may sign in. It is good for one connection, and so is a person's ticket for SSH behind it. Whether they may is decided there, again every few seconds.
 * - **What is reached:** the person's own sandbox and, for a port, the sandboxes of the workspace's other programs (`shells.ts`). Never an address.
 * - **When the platform closes a line because the person may not be there any more** (`TUNNEL_CALL_NOT_ALLOWED`), what they left running ends with their last line. While
 *   they have none, the runner asks the platform about them (`shells.ts`).
 */
import type { IncomingMessage } from 'node:http'
import type { Duplex } from 'node:stream'
import { WebSocketServer, type WebSocket } from 'ws'
import { TUNNEL_LIMITS } from '@nexgile/platform-client/schemas/tunnels'
import {
  readTunnelSignIn, RUNNER_TUNNELS_ROUTE, RunnerTunnelsResponse, TUNNEL_CALL_MAX_LIFETIME_SECONDS, TUNNEL_CALL_NOT_ALLOWED, TUNNEL_CALL_PATH, TUNNEL_CALL_TOKEN_HEADER, TUNNEL_CALL_TOKEN_TYP, TunnelCallClaims,
  type RunnerTunnelsRequest, type TunnelSignIn,
} from '@nexgile/platform-client/internal'
import { type ToProgram, TUNNEL_CLOSED_WITH_NO, TUNNEL_LINE, type TunnelNo } from '@nexgile/platform-client/tunnel-line'
import { TunnelPipe } from '@nexgile/server-core/tunnels/pipe'
import { callTokenVerifier, type CallTokenOptions } from '../call-tokens.ts'
import { logEvent } from '../log.ts'
import type { PlatformApi } from '../platform-api.ts'
import type { PersonShells } from './shells.ts'

/** OPS-16's switch. */
export const TUNNELS_FEATURE = 'cloud.tunnels'

const READY_MS = 60_000
const READY_POLL_MS = 100
const SAY_WAKING_MS = 2_000
/** A token or a ticket that was used is remembered for longer than it is good. */
const USED_MS = (TUNNEL_LIMITS.sshSeconds + TUNNEL_CALL_MAX_LIFETIME_SECONDS + 120) * 1_000

/** Without `signIn` the platform is older than the question about it. */
export type TunnelCall = TunnelCallClaims & { signIn?: TunnelSignIn }
export type TunnelTokenVerifier = (token: string) => Promise<TunnelCall | null>

export const tunnelTokenVerifier = (options: Omit<CallTokenOptions<TunnelCall>, 'typ' | 'claims' | 'header' | 'maxLifetimeSeconds'>): TunnelTokenVerifier =>
  callTokenVerifier<TunnelCall>({
    ...options, typ: TUNNEL_CALL_TOKEN_TYP, claims: TunnelCallClaims, maxLifetimeSeconds: TUNNEL_CALL_MAX_LIFETIME_SECONDS,
    header: (header) => {
      const signIn = readTunnelSignIn(header)
      return signIn ? { signIn } : {}
    },
  })

/** Asks the platform whether those who came with these sign-ins may still be there. */
export const tunnelAsker = (api: PlatformApi, token: () => string) => async (signIns: TunnelSignIn[]): Promise<boolean[]> =>
  (await api.call({ method: 'POST', route: RUNNER_TUNNELS_ROUTE, token: token(), body: { signIns } satisfies RunnerTunnelsRequest, schema: RunnerTunnelsResponse })).may

export interface RunnerTunnelsOptions {
  /** Null (a runner without a platform): every line is refused. */
  verify: TunnelTokenVerifier | null
  /** Null where nobody can have shells of their own. */
  shells: () => PersonShells | null
  isOn: () => boolean
  /** Asks the platform what is on: this runner hears of a change with its next heartbeat only, and the platform sends nobody here while it is off. */
  hearWhatIsOn?: () => Promise<unknown>
  /** False while the engine starts. */
  isReady: () => boolean
  /** The runner stops. */
  isLeaving: () => boolean
  now?: () => number
}

/** What was used once, for a while. */
class Once {
  private readonly used = new Map<string, number>()
  constructor(private readonly now: () => number) {}

  /** False when it was used before. */
  take(id: string): boolean {
    const now = this.now()
    for (const [old, until] of this.used) {
      if (until > now) break
      this.used.delete(old)
    }
    if (this.used.has(id)) return false
    this.used.set(id, now + USED_MS)
    return true
  }
}

export class RunnerTunnels {
  private readonly server = new WebSocketServer({ noServer: true, maxPayload: TUNNEL_LINE.frameBytes, perMessageDeflate: false })
  private readonly tokens: Once
  private readonly tickets: Once
  private lines = 0

  constructor(private readonly o: RunnerTunnelsOptions) {
    this.tokens = new Once(o.now ?? Date.now)
    this.tickets = new Once(o.now ?? Date.now)
  }

  /** Takes the upgrade when it is one for a line; false when it is not. */
  upgrade(req: IncomingMessage, socket: Duplex, head: Buffer): boolean {
    if (req.url?.split('?')[0] !== TUNNEL_CALL_PATH) return false
    this.server.handleUpgrade(req, socket, head, (ws) => {
      this.lines += 1
      ws.once('close', () => { this.lines -= 1 })
      ws.on('error', () => undefined)
      this.take(ws, String(req.headers[TUNNEL_CALL_TOKEN_HEADER] ?? '')).catch((error: unknown) => {
        logEvent('ssh.connection', { result: 'failed', reason: error instanceof Error ? error.message.slice(0, 300) : String(error) }, 'error')
        refuse(ws, 'failed')
      })
    })
    return true
  }

  /** Lines that are open now. */
  open(): number {
    return this.lines
  }

  private async take(ws: WebSocket, token: string): Promise<void> {
    const began = performance.now()
    const isOpen = () => ws.readyState === ws.OPEN
    // the platform passes nothing on before it heard that the line is open
    let hear: (message: string | Buffer) => void = () => refuse(ws, 'protocol')
    ws.on('message', (data, isBinary) => hear(isBinary ? data as Buffer : String(data)))
    const claims = await this.o.verify?.(token) ?? null
    if (!claims || !this.tokens.take(claims.jti)) return refuse(ws, 'failed')
    const { to, sub: holder, person, host, signIn } = claims
    const about = { person: holder, kind: to.kind, ...(to.kind === 'port' && { port: to.port }), connection: claims.ticket }
    const no = (why: TunnelNo) => {
      logEvent('ssh.connection', { ...about, result: why, ms: Math.round(performance.now() - began) }, 'warn')
      refuse(ws, why)
    }
    // before the ticket is used up: the platform comes with it again when the next runner is there
    if (this.o.isLeaving()) return no('workspace_stopped')
    if (to.kind === 'ssh' && !this.tickets.take(claims.ticket)) return no('ticket')
    if (!this.o.isOn()) await this.o.hearWhatIsOn?.()
    if (!this.o.isOn()) return no('off')
    let saidAt = -SAY_WAKING_MS
    while (!this.o.isReady() && isOpen()) {
      const now = performance.now()
      if (this.o.isLeaving()) return no('workspace_stopped')
      if (now - began > READY_MS) return no('workspace_slow')
      if (now - saidAt > SAY_WAKING_MS) {
        say(ws, { t: 'waking' })
        saidAt = now
      }
      await new Promise((resolve) => setTimeout(resolve, READY_POLL_MS))
    }
    if (!isOpen()) return
    const shells = this.o.shells()
    if (!shells) return no('failed')
    const visitor = { holder, person: person ?? null, host, ...(signIn && { signIn }) }
    const entered = await (to.kind === 'ssh' ? shells.ssh(visitor, to.key) : shells.port(visitor, to.port))
    if ('no' in entered) return no(entered.no)
    const { stream, line, hostKey, user, what } = entered
    if (!isOpen()) {
      stream.destroy()
      return line.over()
    }
    say(ws, { t: 'open', ...(hostKey && { hostKey }), ...(user && { user }), ...(what && { what }) })
    if (to.kind === 'port' && to.look) {
      stream.destroy()
      line.over()
      return ws.close(1000)
    }
    let [up, down] = [0, 0]
    const pipe = new TunnelPipe({
      stream,
      send: (message) => { if (isOpen()) ws.send(message) },
      onBytes: (sent, taken) => {
        down += sent
        up += taken
        line.bytes(taken, sent)
      },
      // `broken`: the program there closed its connection as a whole; the one at the other end hears no `end`, and does the same
      onEnd: (why) => (why === 'protocol' ? refuse(ws, 'protocol') : ws.close(1000)),
    })
    hear = (message) => pipe.hear(message)
    line.onGone((why) => refuse(ws, why))
    ws.once('close', (code) => {
      pipe.close()
      line.over(code === TUNNEL_CALL_NOT_ALLOWED)
      logEvent('ssh.connection', { ...about, result: 'closed', code, up, down, ms: Math.round(performance.now() - began) })
    })
  }
}

function say(ws: WebSocket, message: ToProgram): void {
  if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(message))
}

function refuse(ws: WebSocket, why: TunnelNo): void {
  say(ws, { t: 'no', why })
  ws.close(TUNNEL_CLOSED_WITH_NO, why)
}
