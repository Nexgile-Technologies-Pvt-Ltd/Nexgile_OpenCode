/**
 * `nexgile cloud forward [workspace] <port> …` (CLI-4, docs/cloud/ssh.md): a port of a workspace, on this computer. Whatever connects to it here gets a line of its own
 * to the workspace. When the line to the cloud is away for a while, or the workspace stops and starts, the port here stays and works again afterwards.
 */
import net from 'node:net'
import type { CloudTunnel } from '@nexgile/shared/cloud/types'
import type { TunnelWhat } from '@nexgile/platform-client/tunnel-line'
import { UsageError } from '../args'
import type { CloudArgs } from './args'
import { IS_FINAL, type NoLine, openLine, whyNoLine } from './line'
import { type CloudPlace, type CloudWay, findPlace, placesIn, placesOf, wayOf, whyNoTicket } from './place'
import { isNap, Naps } from './naps'
import { remotesHere } from './remotes'
import { EXIT, type ExitCode, FailedError } from '../exit-codes'
import type { Here } from '../here'
import type { Output } from '../output'

export interface Forward {
  way: CloudWay
  remotes(): string[]
  /** Only the workspaces of this organisation are meant. */
  org?: string
  env?: Record<string, string>
  /** Calls back when the person wants to stop, and answers how to end that. */
  onStop?: (stop: () => void) => () => void
  /** So long a connection waits for a line that does not come about. */
  patienceMs?: number
  now?: () => number
}

const PATIENCE_MS = 30_000
/** At the start somebody looks at the screen, and wants to read what is wrong. */
const FIRST_PATIENCE_MS = 4_000
/** It may come about in a moment. */
const AGAIN: ReadonlySet<NoLine> = new Set<NoLine>(['unreachable', 'moving', 'lost', 'ticket', 'workspace_stopped'])
const MOST_PAUSE_MS = 3_000

const WHATS: Record<TunnelWhat, string> = { postgres: 'PostgreSQL', mysql: 'MySQL', redis: 'Redis', container: 'a container', program: '' }

interface Port { here: number; there: number }

/** `5432` or `15432:5432`: here, and there. */
export function portsOf(words: string[]): { workspace: string | undefined; ports: Port[] } {
  const [names, numbers] = [words.filter((word) => !/^\d+(?::\d+)?$/.test(word)), words.filter((word) => /^\d+(?::\d+)?$/.test(word))]
  if (numbers.length === 0) throw new UsageError('Say which port: nexgile cloud forward 5432, or 15432:5432 for another one on this computer.')
  if (names.length > 1) throw new UsageError(`Only one workspace at a time, and ports as numbers: ${names.join(' ')}`)
  const ports = numbers.map((word) => {
    const [here, there = here] = word.split(':').map(Number) as [number, number?]
    if (here < 1 || here > 65_535) throw new UsageError(`${here} is no port. They go from 1 to 65535.`)
    if (there < 1_024 || there > 65_535) throw new UsageError(`Port ${there} of a workspace cannot be reached: they go from 1024 to 65535.`)
    return { here, there }
  })
  const twice = ports.find((port, i) => ports.findIndex((one) => one.here === port.here) !== i)
  if (twice) throw new UsageError(`Port ${twice.here} of this computer stands there twice.`)
  return { workspace: names[0], ports }
}

function onCtrlC(stop: () => void): () => void {
  const signals = ['SIGINT', 'SIGTERM', 'SIGHUP'] as const
  for (const signal of signals) process.on(signal, stop)
  return () => { for (const signal of signals) process.off(signal, stop) }
}

type Args = Pick<CloudArgs, 'rest' | 'isJson'>

export const cloudForward = (here: Here, args: Args, output: Output, org?: string): Promise<ExitCode> =>
  forward({ way: wayOf(here), remotes: () => remotesHere(here.folder), env: here.env, ...(org !== undefined && { org }) }, args, output)

export async function forward({ way, remotes, org, env, onStop = onCtrlC, patienceMs = PATIENCE_MS, now }: Forward, args: Args, output: Output): Promise<ExitCode> {
  const { workspace, ports } = portsOf(args.rest)
  const place = findPlace(placesIn(await placesOf(way), org), workspace, remotes)
  const stopped = new AbortController()
  const end = onStop(() => stopped.abort())
  const all: ForwardedPort[] = []
  try {
    const gone = new Promise<never>((_, reject) => {
      for (const port of ports) all.push(new ForwardedPort({ way, place, env, now, output, isJson: args.isJson, patienceMs }, port, reject))
    })
    gone.catch(() => {})
    const isStopped = new Promise<true>((resolve) => { stopped.signal.addEventListener('abort', () => resolve(true), { once: true }) })
    // each port is taken here before anybody is told that it is there
    for (const port of all) if (await Promise.race([port.open(), gone, isStopped]) === true) return EXIT.done
    await Promise.race([gone, isStopped])
    return EXIT.done
  } finally {
    end()
    for (const port of all) port.close()
  }
}

class ForwardedPort {
  private readonly servers: net.Server[] = []
  private readonly sockets = new Set<net.Socket>()
  private ticket: Promise<Extract<CloudTunnel, { state: 'open' }>> | null = null
  private readonly over = new AbortController()
  /** What the person was told last about the way there. */
  private isAway = false
  private isWaking = false
  private readonly naps: Naps

  constructor(private readonly o: Pick<Forward, 'way' | 'env' | 'now'> & { place: CloudPlace; output: Output; isJson: boolean; patienceMs: number }, private readonly port: Port, private readonly giveUp: (error: Error) => void) {
    this.naps = new Naps(o.now)
  }

  private say(event: string, words: string, more: Record<string, unknown> = {}): void {
    if (this.o.isJson) this.o.output.out(JSON.stringify({ event, port: this.port.there, local: this.port.here, workspace: { id: this.o.place.id, name: this.o.place.name }, ...more }))
    else this.o.output.note(words)
  }

  async open(): Promise<void> {
    const { place, output, isJson } = this.o
    await this.listen()
    const line = await this.lineTo(true)
    if ('no' in line && line.no !== 'nothing_there') throw new FailedError(line.words)
    const what = 'no' in line ? null : line.about.what ?? 'program'
    if (isJson) return this.say('open', '', { what: what === 'program' ? null : what, answers: what !== null })
    const name = what === null ? '' : WHATS[what]
    output.lines([[
      { text: '✓ ', style: { tone: 'good' } }, { text: `localhost:${this.port.here} → ${place.name}${this.port.here === this.port.there ? '' : `:${this.port.there}`}${name && `, ${name}`}. Ends with Ctrl+C` },
    ]])
    if (what === null) output.note(`Nothing listens on port ${this.port.there} there yet. It works as soon as something does.`)
  }

  /** On this computer alone: other computers of its network do not reach the port. */
  private async listen(): Promise<void> {
    for (const host of ['127.0.0.1', '::1']) {
      const server = net.createServer({ allowHalfOpen: true, pauseOnConnect: true }, (socket) => void this.take(socket))
      try {
        await new Promise<void>((resolve, reject) => { server.once('error', reject).listen(this.port.here, host, resolve) })
        this.servers.push(server)
      } catch (error) {
        const { code, message } = error as NodeJS.ErrnoException
        // a computer without the newer kind of address
        if (host === '::1' && code !== 'EADDRINUSE') continue
        const { here, there } = this.port
        const free = there + 10_000 <= 65_535 ? there + 10_000 : there - 10_000
        throw new FailedError(code === 'EADDRINUSE' ? `Port ${here} of this computer is taken, maybe by a program of your own. Take another one: nexgile cloud forward ${free}:${there}`
          : code === 'EACCES' ? `This computer does not let you open port ${here}. Take a higher one: nexgile cloud forward ${free}:${there}` : message)
      }
    }
  }

  private async take(socket: net.Socket): Promise<void> {
    this.sockets.add(socket)
    socket.setNoDelay(true)
    socket.on('error', () => socket.destroy())
    socket.once('close', () => this.sockets.delete(socket))
    const line = await this.lineTo(false, socket)
    if ('no' in line) {
      socket.resetAndDestroy()
      if (IS_FINAL.has(line.no) || line.isOver) this.giveUp(new FailedError(line.words))
      return
    }
    if (socket.destroyed) socket.emit('close')
    socket.resume()
    const why = await line.carry(socket)
    this.naps.tried()
    if (isNap(why)) this.away(whyNoLine('asleep', { name: this.o.place.name }))
    if (why && IS_FINAL.has(why)) this.giveUp(new FailedError(whyNoLine(why, { name: this.o.place.name, port: this.port.there })))
  }

  private async askTicket(): Promise<Extract<CloudTunnel, { state: 'open' }>> {
    const { way, place } = this.o
    const answer = await way.ticket({ orgId: place.orgId, workspaceId: place.id }, { kind: 'port', port: this.port.there })
    if (answer.state === 'open') return answer
    const { words, isOver } = whyNoTicket(answer, place.name)
    throw Object.assign(new FailedError(words), { isOver })
  }

  /** A line to the port. It is tried again for a while when the cloud does not answer, or the workspace is about to start again. */
  private async lineTo(look: boolean, socket?: net.Socket) {
    const { place, patienceMs } = this.o
    const until = performance.now() + (look ? Math.min(patienceMs, FIRST_PATIENCE_MS) : patienceMs)
    const wake = this.naps.mayWake()
    this.naps.tried()
    let words = ''
    for (let pause = 250; ; pause = Math.min(pause * 2, MOST_PAUSE_MS)) {
      let no: NoLine = 'unreachable'
      try {
        this.ticket ??= this.askTicket()
        const { address, ticket } = await this.ticket
        const line = await openLine({ address, ticket, look, wake, signal: this.over.signal, ...(this.o.env && { env: this.o.env }), onWaking: () => this.waking() })
        if (!('no' in line)) {
          this.back()
          return line
        }
        no = line.no
        words = whyNoLine(no, { name: place.name, port: this.port.there })
      } catch (error) {
        this.ticket = null
        words = error instanceof Error ? error.message : String(error)
        if ((error as { isOver?: boolean }).isOver) return { no, words, isOver: true }
      }
      if (no === 'nothing_there') {
        this.back()
        return { no, words, isOver: false }
      }
      if (no === 'ticket') this.ticket = null
      if (this.over.signal.aborted || socket?.destroyed) return { no, words, isOver: false }
      if (!AGAIN.has(no) || performance.now() > until) {
        if (!look && !IS_FINAL.has(no)) this.away(words)
        return { no, words, isOver: false }
      }
      await new Promise((done) => { setTimeout(done, pause) })
    }
  }

  private waking(): void {
    if (this.isWaking) return
    this.isWaking = true
    this.say('waking', `${this.o.place.name} starts. This takes a moment.`)
  }

  private away(words: string): void {
    if (this.isAway) return
    this.isAway = true
    this.say('away', `${words} localhost:${this.port.here} works again when it is back.`)
  }

  private back(): void {
    this.isWaking = false
    if (!this.isAway) return
    this.isAway = false
    this.say('back', `localhost:${this.port.here} works again.`)
  }

  close(): void {
    this.over.abort()
    for (const server of this.servers) server.close()
    for (const socket of this.sockets) socket.destroy()
  }
}
