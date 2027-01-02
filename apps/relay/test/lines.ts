/** A stand-in for Nexgile's side of a program's connection to a system (MCH-12): the line of the relay ends here, and a test is the program. */
import { generateKeyPairSync } from 'node:crypto'
import type { Duplex } from 'node:stream'
import { connect as connectTls } from 'node:tls'
import { TUNNEL_LIMITS, TunnelStream, type TunnelWord } from '@nexgile/tunnel'
import { parseConfig } from '../src/config.ts'
import type { Identity } from '../src/identity.ts'
import type { LogFields } from '../src/log.ts'
import { Server } from '../src/server.ts'
import { Authority } from '../src/systems/authority.ts'
import type { System } from '../src/systems/config.ts'
import type { ConnectDeps } from '../src/systems/connect.ts'
import { SystemWork } from '../src/systems/work.ts'

export const systemsOf = (...systems: object[]): System[] => parseConfig(JSON.stringify({ server: 'https://nexgile.test', hosts: [], systems }), '/tmp').systems

export interface Line {
  program: Duplex
  words: TunnelWord[]
  over: Promise<void>
}

export interface Lines {
  work: SystemWork
  authority: Authority
  log: { level: string; event: string; fields: LogFields }[]
  /** A program connects to a system by one of its names. */
  open(ref: string, host: string): Promise<Line>
  /** The same, encrypted as a program does with an `https` system. */
  openTls(ref: string, host: string): Promise<Line>
  stop(): void
}

/** `isToldToEnd`: the relay is told to end while Nexgile makes a line. */
export function linesOf(systems: System[], connect: ConnectDeps, folder: string, opts: { elsewhere?: number; isToldToEnd?: boolean } = {}): Lines {
  const waiting = new Map<string, (line: { stream: TunnelStream; words: TunnelWord[] }) => void>()
  let elsewhere = opts.elsewhere ?? 0
  const stopping = new AbortController()
  const server = Bun.serve<{ id: string; stream?: TunnelStream }>({
    port: 0,
    hostname: '127.0.0.1',
    fetch(req, s) {
      const id = /^\/api\/v1\/relay\/tunnels\/([^/]+)$/.exec(new URL(req.url).pathname)?.[1]
      if (!id || !req.headers.get('x-relay-signature')) return new Response('no', { status: 401 })
      if (opts.isToldToEnd) stopping.abort()
      return s.upgrade(req, { data: { id } }) ? undefined : new Response('no', { status: 400 })
    },
    websocket: {
      maxPayloadLength: TUNNEL_LIMITS.maxPayloadBytes,
      open(ws) {
        if (elsewhere-- > 0) {
          ws.send(JSON.stringify({ t: 'elsewhere' }))
          return ws.close()
        }
        const words: TunnelWord[] = []
        ws.data.stream = new TunnelStream({ send: (m) => void ws.send(m as string), close: () => ws.close() }, (word) => words.push(word))
        ws.data.stream.on('error', () => undefined)
        ws.send(JSON.stringify({ t: 'beat' }))
        waiting.get(ws.data.id)?.({ stream: ws.data.stream, words })
      },
      message: (ws, message) => ws.data.stream?.heard(message as string | Buffer),
      close: (ws) => ws.data.stream?.lost(),
    },
  })
  const log: Lines['log'] = []
  const say = (level: string) => (event: string, fields: LogFields = {}) => void log.push({ level, event, fields })
  const authority = Authority.in(folder, systems.flatMap((s) => s.hosts))
  const me: Identity = { relayId: crypto.randomUUID(), server: '', name: '', key: generateKeyPairSync('ed25519').privateKey }
  const work = new SystemWork({ server: new Server(`http://127.0.0.1:${server.port}`), systems, authority, connect, log: { info: say('info'), warn: say('warn') } as never })
  const open = async (ref: string, host: string): Promise<Line> => {
    const id = crypto.randomUUID()
    const came = new Promise<{ stream: TunnelStream; words: TunnelWord[] }>((resolve) => waiting.set(id, resolve))
    const over = work.work(me, { do: 'tunnel', id, source: ref, host, by: { workspace: 'Payments', person: 'editor@acme.test' } }, stopping.signal)
    const { stream, words } = await came
    stream.on('error', () => undefined)
    return { program: stream, words, over }
  }
  return {
    work,
    authority,
    log,
    open,
    async openTls(ref, host) {
      const line = await open(ref, host)
      await (line.program as TunnelStream).opened
      const socket = connectTls({ socket: line.program as never, servername: host, ca: authority.certificate, ALPNProtocols: ['h2', 'http/1.1'] })
      await new Promise<void>((resolve, reject) => socket.once('secureConnect', resolve).once('error', reject))
      return { ...line, program: socket }
    },
    stop() {
      stopping.abort()
      void server.stop(true)
    },
  }
}

/** All that comes until the end, as text. */
export function textOf(stream: Duplex): Promise<string> {
  return new Promise((resolve) => {
    const parts: Buffer[] = []
    stream.on('data', (part: Buffer) => parts.push(part))
    const done = () => resolve(Buffer.concat(parts).toString('latin1'))
    stream.once('end', done).once('close', done).once('error', done)
  })
}
