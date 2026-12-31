/**
 * MCH-9 (#2334): between two copies of platform-api. A machine's connection is in one of them, and the gateway of another one, or a worker that serves no
 * pages, needs it. So each copy opens one WebSocket to the internal listener of the other (`/internal/v1/own-machines/peer`), with streams in it like those to a
 * machine (wire/mux.ts), and the other one ties each to a stream of the machine.
 *
 * Who knocks shows a token that the platform's own key signed a moment ago, for this one purpose. The internal listener is on no public address, and the
 * network policy of the cluster lets only platform-api in (infra/kubernetes); the token holds where it is not so.
 */
import { X509Certificate } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { networkInterfaces } from 'node:os'
import { createLocalJWKSet, jwtVerify } from 'jose'
import type { ServerWebSocket } from 'bun'
import type { PlatformConfig } from '../../config.ts'
import { bearerToken } from '../../http/middleware/authenticate.ts'
import type { Logger } from '../../observability/logger.ts'
import type { KeyServices } from '../keys/index.ts'
import type { LineOf, MachineHub, PeerPort } from './hub.ts'
import { StreamOpen } from './wire/messages.ts'
import { CLOSED, Mux, splice, type Header, type MuxStream } from './wire/mux.ts'
import { serverWire, wireOf } from './wire/sockets.ts'

export const PEER_PATH = '/internal/v1/own-machines/peer'
const TYP = 'nexgile-own-machines-peer+jwt'
const AUDIENCE = 'nexgile-own-machines-peer'
const TOKEN_SECONDS = 60
const CONNECT_MS = 3_000
const PING_MS = 5_000
const SILENT_MS = 10_000
/** A connection to another copy that nobody uses is closed after this. */
const UNUSED_MS = 5 * 60_000

export type PeerSocket = ServerWebSocket<{ mux?: Mux }>

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

/** Where the other copies find this one: `OWN_MACHINES_PEER_URL`, or its address in the network it is in. */
export function peerAddress(config: Pick<PlatformConfig, 'internalHost' | 'internalTls' | 'ownMachines'>, port: number): string {
  if (config.ownMachines.peerUrl) return config.ownMachines.peerUrl
  const scheme = config.internalTls ? 'wss' : 'ws'
  const isAny = ['0.0.0.0', '::', '[::]'].includes(config.internalHost)
  const outer = isAny ? Object.values(networkInterfaces()).flatMap((list) => list ?? []).find((a) => !a.internal && !(a.family === 'IPv6' && a.address.startsWith('fe80'))) : undefined
  const host = isAny ? (outer?.address ?? '127.0.0.1') : config.internalHost
  return `${scheme}://${host.includes(':') && !host.startsWith('[') ? `[${host}]` : host}:${port}`
}

export class Peers implements PeerPort {
  private readonly open = new Map<string, Promise<{ mux: Mux; close(): void; usedAt: number }>>()
  private readonly timers = new Set<ReturnType<typeof setInterval>>()
  private readonly served = new Set<Mux>()

  constructor(private readonly o: { config: PlatformConfig; keys: Pick<KeyServices, 'signWithPlatformKey' | 'signing'>; hub: MachineHub; logger: Logger; now(): number }) {}

  // ---- to another copy ----

  private async token(): Promise<string> {
    const iat = Math.floor(this.o.now() / 1000)
    return this.o.keys.signWithPlatformKey({ iss: this.o.config.publicUrl, aud: AUDIENCE, iat, exp: iat + TOKEN_SECONDS }, { typ: TYP, maxLifetimeSeconds: TOKEN_SECONDS })
  }

  private async dial(address: string): Promise<{ mux: Mux; close(): void; usedAt: number }> {
    const { config } = this.o
    const tls = config.internalTls && address.startsWith('wss:') ? tlsOf(config.internalTls.certFile) : undefined
    const socket = new WebSocket(`${address}${PEER_PATH}`, { headers: { authorization: `Bearer ${await this.token()}` }, ...(tls ? { tls } : {}) } as never)
    socket.binaryType = 'arraybuffer'
    const mux = new Mux(wireOf(socket), { isOpener: true, onOpen: (stream) => stream.close(CLOSED.unknown), onDown: () => this.forget(address, mux) })
    socket.addEventListener('message', (event) => {
      if (typeof event.data !== 'string') mux.receive(new Uint8Array(event.data as ArrayBuffer))
    })
    socket.addEventListener('close', () => mux.lost('the other copy closed the connection'))
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        socket.close()
        reject(new Error(`no connection within ${CONNECT_MS} ms`))
      }, CONNECT_MS)
      socket.addEventListener('open', () => (clearTimeout(timer), resolve()))
      socket.addEventListener('close', (event) => (clearTimeout(timer), reject(new Error(`refused (${event.code})`))))
      socket.addEventListener('error', () => (clearTimeout(timer), reject(new Error('the connection failed'))))
    })
    const peer = { mux, usedAt: this.o.now(), close: () => (mux.lost('closed'), socket.close()) }
    const timer = setInterval(() => {
      if (mux.down) return this.stopTimer(timer)
      if (mux.open === 0 && this.o.now() - peer.usedAt > UNUSED_MS) return peer.close()
      void mux.ping(SILENT_MS).then((ms) => {
        if (ms === null && !mux.down) peer.close()
      })
    }, PING_MS)
    timer.unref?.()
    this.timers.add(timer)
    return peer
  }

  private stopTimer(timer: ReturnType<typeof setInterval>): void {
    clearInterval(timer)
    this.timers.delete(timer)
  }

  private forget(address: string, mux: Mux): void {
    const open = this.open.get(address)
    void open?.then(
      (peer) => {
        if (peer.mux === mux && this.open.get(address) === open) this.open.delete(address)
      },
      () => {},
    )
  }

  private async peer(address: string): Promise<{ mux: Mux; close(): void; usedAt: number }> {
    let open = this.open.get(address)
    if (!open) {
      open = this.dial(address)
      this.open.set(address, open)
      open.catch(() => {
        if (this.open.get(address) === open) this.open.delete(address)
      })
    }
    const peer = await open
    if (peer.mux.down) {
      if (this.open.get(address) === open) this.open.delete(address)
      return this.peer(address)
    }
    peer.usedAt = this.o.now()
    return peer
  }

  async begin(address: string, to: LineOf, header: StreamOpen): Promise<MuxStream> {
    return (await this.peer(address)).mux.begin({ k: 'to', org: to.orgId, machine: to.machineId, line: to.lineId, header })
  }

  async isAlive(address: string, to: LineOf, withinMs: number): Promise<boolean> {
    const stream = (await this.peer(address)).mux.begin({ k: 'alive', org: to.orgId, machine: to.machineId, line: to.lineId, within: withinMs })
    return new Promise((resolve) => {
      const timer = setTimeout(() => (stream.close(), resolve(false)), withinMs + 1_000)
      stream.handle({
        onMessage: (said) => (clearTimeout(timer), stream.close(), resolve(said === 'yes')),
        onClose: () => (clearTimeout(timer), resolve(false)),
      })
    })
  }

  // ---- from another copy ----

  /** Whether the request that wants this WebSocket is from a copy of ours. */
  async mayEnter(request: Request): Promise<boolean> {
    const token = bearerToken(request.headers.get('authorization'))
    if (!token || token.length > 2_048) return false
    try {
      await jwtVerify(token, createLocalJWKSet(await this.o.keys.signing.jwks()), { issuer: this.o.config.publicUrl, audience: AUDIENCE, typ: TYP, algorithms: ['EdDSA'], currentDate: new Date(this.o.now()), clockTolerance: 5 })
      return true
    } catch {
      return false
    }
  }

  readonly handlers = {
    open: (ws: PeerSocket): void => {
      const mux = new Mux(serverWire(ws), { isOpener: false, onOpen: (stream, header) => this.asked(stream, header), onDown: () => void this.served.delete(mux) })
      ws.data.mux = mux
      this.served.add(mux)
    },
    message: (ws: PeerSocket, message: string | Buffer): void => {
      if (typeof message === 'string') return void ws.close(CLOSED.protocol, 'text')
      ws.data.mux?.receive(message)
    },
    drain: (ws: PeerSocket): void => ws.data.mux?.drained(),
    close: (ws: PeerSocket): void => ws.data.mux?.lost('the other copy is gone'),
  }

  private asked(stream: MuxStream, header: Header): void {
    const { org, machine, line } = header
    if (typeof machine !== 'string' || !UUID.test(machine) || typeof line !== 'string' || !UUID.test(line)) return stream.close(CLOSED.unknown, 'not known')
    const held = this.o.hub.heldLine(machine, line)
    // a machine never gets what is another organisation's, whoever says where it is
    if (!held || held.orgId !== org) return stream.close(CLOSED.gone, 'the connection to the machine is not here')
    if (header.k === 'alive') {
      const within = typeof header.within === 'number' ? Math.min(Math.max(header.within, 100), 10_000) : 3_000
      void held.mux.ping(within).then((ms) => (stream.send(ms === null ? 'no' : 'yes'), stream.end()))
      return
    }
    const inner = StreamOpen.safeParse(header.header)
    if (header.k !== 'to' || !inner.success) return stream.close(CLOSED.unknown, 'not known')
    splice(stream, held.mux.begin(inner.data))
  }

  close(): void {
    for (const timer of this.timers) clearInterval(timer)
    this.timers.clear()
    for (const open of this.open.values()) void open.then((peer) => peer.close(), () => {})
    this.open.clear()
    for (const mux of this.served) mux.lost('the server stops')
  }
}

/** The certificate of the internal listener is the same for all copies: exactly that one is trusted, under the first name it has. */
export function tlsOf(certFile: string): { ca: string; rejectUnauthorized: true; serverName?: string } {
  const ca = readFileSync(certFile, 'utf8')
  const name = /DNS:([^,\s]+)/.exec(new X509Certificate(ca).subjectAltName ?? '')?.[1]
  return { ca, rejectUnauthorized: true, ...(name ? { serverName: name } : {}) }
}
