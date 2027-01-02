/**
 * One connection of this computer into a workspace (CLI-4): a WebSocket to the platform, which speaks `tunnel-line.ts`. Whoever opens it gives the ticket in its first
 * message; what the connection carries begins when the other end is there.
 */
import type { Duplex } from 'node:stream'
import { readTunnelText, ToProgram, TUNNEL_LINE, TUNNEL_LINE_PATH, TUNNEL_LINE_VERSION, type TunnelNo, type TunnelOpen } from '@nexgile/platform-client/tunnel-line'
import { TunnelPipe } from '@nexgile/server-core/tunnels/pipe'

/** `unreachable`: no line to the platform, or it was lost. */
export type NoLine = TunnelNo | 'unreachable'

export interface LineOptions {
  address: string
  ticket: string
  /** Only whether something is there. */
  look?: boolean
  /** False: a workspace that sleeps stays asleep (`naps.ts`). */
  wake?: boolean
  /** The workspace starts; called once. */
  onWaking?: () => void
  env?: Record<string, string | undefined>
  signal?: AbortSignal
}

export interface Line {
  about: TunnelOpen
  /** Carries the stream until both sides have said everything (null), or until the line ends; then why. The stream is closed then. */
  carry(stream: Duplex): Promise<NoLine | null>
}

const DIAL_MS = 20_000
/** A computer that slept, or whose network changed, hears nothing of the end of its line: so it asks, and gives the line up when nothing came for that long. */
const ASK_MS = 20_000
const SILENT_MS = 65_000

/** The proxy of the company for this address, as the environment says it. */
export function proxyFor(address: string, env: Record<string, string | undefined>): string | undefined {
  const { protocol, hostname, port } = new URL(address)
  const value = (name: string) => env[name.toLowerCase()] || env[name] || undefined
  const host = hostname.replace(/^\[|\]$/g, '').toLowerCase()
  const isNear = host === 'localhost' || host === '::1' || /^127\./.test(host)
  const excepted = (value('NO_PROXY') ?? '').split(',').map((one) => one.trim().toLowerCase()).filter(Boolean).some((one) => {
    if (one === '*') return true
    const [, name = one, onlyPort] = /^(.*?)(?::(\d+))?$/.exec(one) ?? []
    if (onlyPort && onlyPort !== (port || (protocol === 'https:' ? '443' : '80'))) return false
    const bare = name.replace(/^\*?\./, '')
    return host === bare || host.endsWith(`.${bare}`)
  })
  if (isNear || excepted) return undefined
  const proxy = value(protocol === 'https:' ? 'HTTPS_PROXY' : 'HTTP_PROXY') ?? value('ALL_PROXY')
  return proxy && !/^[a-z][a-z0-9+.-]*:\/\//i.test(proxy) ? `http://${proxy}` : proxy
}

/** Bun's own: the one of a browser has neither `ping` nor these bytes. */
type Socket = Omit<WebSocket, 'binaryType' | 'send'> & { binaryType: 'nodebuffer'; send(data: string | Buffer): void; ping(): void; terminate(): void }

/** Opens the line and waits until the other end is there, for as long as a workspace takes to start. */
export function openLine({ address, ticket, look, wake = true, onWaking, env = process.env, signal }: LineOptions): Promise<Line | { no: NoLine }> {
  const proxy = proxyFor(address, env)
  const ws = new WebSocket(`${address.replace(/\/+$/, '').replace(/^http/, 'ws')}${TUNNEL_LINE_PATH}`, { ...(proxy && { proxy }) } as never) as unknown as Socket
  ws.binaryType = 'nodebuffer'
  let pipe: TunnelPipe | null = null
  /** What came before somebody carries it. */
  const early: Array<string | Buffer> = []
  let why: NoLine | null = null
  let isOver = false
  let ended: () => void = () => {}

  return new Promise((resolve) => {
    let timer = setTimeout(() => finish('unreachable'), DIAL_MS)
    const finish = (no: NoLine) => {
      clearTimeout(timer)
      why ??= no
      ws.close()
      resolve({ no: why })
    }
    const stop = () => finish('unreachable')
    if (signal?.aborted) return stop()
    signal?.addEventListener('abort', stop, { once: true })
    ws.addEventListener('open', () => {
      clearTimeout(timer)
      // it says that the workspace starts every few seconds; the whole start may take minutes
      timer = setTimeout(() => finish('workspace_slow'), TUNNEL_LINE.wakeMs + DIAL_MS)
      ws.send(JSON.stringify({ t: 'hello', version: TUNNEL_LINE_VERSION, ticket, ...(look && { look }), ...(!wake && { wake }) }))
    })
    let heardAt = performance.now()
    ws.addEventListener('pong', () => { heardAt = performance.now() })
    const asking = setInterval(() => {
      if (performance.now() - heardAt > SILENT_MS) {
        why ??= 'unreachable'
        ws.terminate()
      } else if (ws.readyState === WebSocket.OPEN) ws.ping()
    }, ASK_MS)
    let isWaking = false
    ws.addEventListener('message', ({ data }: MessageEvent) => {
      heardAt = performance.now()
      const message = data as string | Buffer
      if (pipe) return hear(message)
      if (typeof message !== 'string') return void early.push(message)
      const said = readTunnelText(ToProgram, message)
      if (said?.t === 'waking') {
        if (!isWaking) onWaking?.()
        isWaking = true
      } else if (said?.t === 'no') finish(said.why)
      else if (said?.t === 'open') {
        clearTimeout(timer)
        signal?.removeEventListener('abort', stop)
        resolve({ about: said, carry })
      } else early.push(message)
    })
    const hear = (message: string | Buffer) => {
      const said = typeof message === 'string' ? readTunnelText(ToProgram, message) : null
      if (said?.t === 'no') why ??= said.why
      else pipe!.hear(message)
    }
    const carry: Line['carry'] = (stream) => new Promise((done) => {
      if (isOver) {
        stream.destroy()
        return done(why ?? 'unreachable')
      }
      let isWritten = false
      const ends = () => { if (isOver && isWritten) done(why) }
      ended = () => {
        pipe!.lineClosed()
        ends()
      }
      pipe = new TunnelPipe({
        stream,
        send: (message) => { if (ws.readyState === WebSocket.OPEN) ws.send(message) },
        onEnd: (how) => {
          isWritten = true
          // the other end closes the line when both have said everything; whoever broke off here does it
          if (how === 'protocol') why ??= 'protocol'
          if (how !== 'done') ws.close(1000)
          ends()
        },
      })
      for (const message of early.splice(0)) hear(message)
    })
    ws.addEventListener('error', () => {})
    ws.addEventListener('close', ({ code }) => {
      isOver = true
      if (code !== 1000) why ??= 'unreachable'
      resolve({ no: why ?? 'unreachable' })
      clearTimeout(timer)
      clearInterval(asking)
      ended()
    })
  })
}

/** What a person reads when there is no connection, or no more. */
export function whyNoLine(no: NoLine, { name, port }: { name: string; port?: number }): string {
  const words: Record<NoLine, string> = {
    protocol: 'This version of nexgile and your Nexgile Cloud do not understand each other. Update the program: nexgile update',
    ticket: 'The time to connect is over. Try again.',
    not_allowed: `You may not work in ${name} any more, or you were signed out.`,
    off: 'An administrator switched SSH into workspaces off.',
    outside: 'Your organisation lets nobody in from the network of this computer.',
    workspace_gone: `The workspace ${name} was deleted.`,
    workspace_failed: `The workspace ${name} does not start. Its page in Nexgile Cloud says why.`,
    workspace_busy: `The workspace ${name} waits until another one stops, or your organisation has used what it may this month.`,
    workspace_slow: `The workspace ${name} did not start in time. Try again in a moment.`,
    workspace_stopped: `The workspace ${name} was stopped.`,
    asleep: `The workspace ${name} was stopped, and a program that connects again by itself does not start it. Start it in Nexgile Cloud or with nexgile cloud ssh.`,
    workspace_outdated: `The workspace ${name} still runs a version from before this. Stop it and start it again.`,
    nothing_there: port === undefined ? `Nothing answers in ${name}.` : `Nothing listens on port ${port} in ${name}.`,
    too_many: `There are too many connections of yours to ${name} at once.`,
    moving: 'Nexgile Cloud is being updated. Try again.',
    lost: `The workspace ${name} is gone without a word. It may start again in a moment.`,
    failed: `Something went wrong in Nexgile Cloud. Try again, and tell whoever looks after it when it stays.`,
    unreachable: 'The connection to Nexgile Cloud was lost, or none came about.',
  }
  return words[no]
}

/** Trying again does not help: the person lost the right, or it cannot be there. */
export const IS_FINAL: ReadonlySet<NoLine> = new Set<NoLine>(['protocol', 'not_allowed', 'off', 'outside', 'workspace_gone', 'workspace_outdated'])
