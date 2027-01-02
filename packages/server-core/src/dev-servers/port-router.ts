/**
 * The port router (RUN-17 step 3): how the cloud runner reaches a port that a dev server listens on inside its
 * sandbox.
 *
 * In the cloud every dev server (the `dev_server` tool, a thread's app, a project's Run) runs in bubblewrap with a
 * network namespace of its own, so its `127.0.0.1:5173` is not the runner's. Each such sandbox's network bridge
 * also listens on an inbound Unix socket (`@nexgile/shared/sandbox` bridge script), in a folder only that sandbox
 * binds, and the dev-server host keeps the socket with its terminal (`DevServerHostControl.inboundSockets`). The
 * router asks those sockets, one after another, for the port: each connection starts with `PORT <n>\n`, and the
 * bridge answers `OK\n` (then the connection is the dev server's) or `ERR\n` (nothing listens there).
 *
 * - **Order:** the sockets of `preferOwner` (the session whose browser asks) first, newest first, then all the
 *   others, newest first: as two desktop windows share `localhost`, a session whose own sandboxes have nothing on
 *   the port reaches another session's dev server of the same workspace (one runner serves one workspace). With
 *   `onlyOwner` nobody else is asked: the application a change is tried out in, never an older one on the same port.
 * - **Limits:** each attempt has 1 s for its answer; a socket that refuses the connection (its bridge was killed) is
 *   dropped until its dev server starts again; a socket that is not there yet (its bridge is still starting) is
 *   skipped and asked again next time; at most 64 streams are open through one socket (the bridge's own limit), and
 *   a socket at its limit is skipped.
 * - **Only sandboxes:** the router never connects to an address, so the runner's own ports (its RPC and health
 *   ports, the browser proxy) are never reached through it. Nor does it follow a link (RUN-22): the socket's folder
 *   is writable inside its sandbox, so a command there could put a link to one of the runner's own sockets in place
 *   of the bridge's; a path that is not a socket is dropped as gone, never connected to.
 *
 * - **A connection of a person's own computer** (`isKept`, CLI-4) asks with `KEEP <n>\n`: the bridge does not end it when it is silent.
 * - **What listens** (SHW-2): `ports` asks every socket for the ports that its command listens on (`LIST\n`, answered `PORTS <n>…\n`).
 *
 * `onAttempt` hears each `connect` with its result (`ok`, `no_listener`, `timeout`, `limit`) and duration, for
 * RUN-12's `runner_port_router_*` metrics. Nothing here logs a path or a request.
 */

import { lstat } from 'node:fs/promises'
import net from 'node:net'
import type { Duplex } from 'node:stream'

/** A running dev server's inbound socket, as the dev-server host lists it. */
export interface InboundSocket {
  /** Who started it: a session id, `thread-app-<id>` or `project-run-<id>` (the dev-server host's owner). */
  owner: string
  terminalId: string
  /** The socket's host path. */
  socket: string
  /** When its process started (ms since epoch); a restart starts it again. */
  startedAt: number
  /** Ports of it that are not for the workspace: the router neither lists nor reaches them (SHW-6: a person's own editor). */
  except?: readonly number[]
  /** It knows `PORT` alone, and never ends a connection that is silent (MCH-5: the ports of containers). */
  isPlain?: boolean
}

/** Where the router finds the sockets (the dev-server host). */
export interface InboundSocketSource {
  inboundSockets(): readonly InboundSocket[]
}

export type PortRouterResult = 'ok' | 'no_listener' | 'timeout' | 'limit'

export interface PortRouterAttempt {
  port: number
  result: PortRouterResult
  /** From the call to its answer. */
  ms: number
  /** How many sockets were asked. */
  asked: number
  preferOwner: string | null
  /** The socket's owner that answered OK. */
  owner?: string
}

export interface PortRouterOptions {
  /** How long one socket has to answer (default 1 s). */
  attemptMs?: number
  /** Streams open at once through one socket (default 64, the bridge's own limit). */
  maxPerSocket?: number
  onAttempt?(attempt: PortRouterAttempt): void
  now?(): number
}

/** What came of a connect: the stream, or why there is none, and whose socket answered. */
export interface PortRouterOutcome {
  result: PortRouterResult
  stream?: Duplex
  /** The socket's owner that answered OK. */
  owner?: string
  /** The terminal whose command listens there. */
  terminalId?: string
}

/** A port that a command listens on in its sandbox, and who started the command. */
export interface ListeningPort {
  owner: string
  terminalId: string
  port: number
}

export interface PortRouterOrder {
  preferOwner?: string | null
  onlyOwner?: string
  /** How long each socket may take to answer, instead of the router's own time: a small server takes few connections at once, and the rest wait. */
  attemptMs?: number
  /** CLI-4: a connection of a person's own computer. It stays however long it is silent, and one side may end before the other one. */
  isKept?: boolean
}

export interface PortRouter {
  /** A stream to the first dev server that listens on `port` (see the order above), or null when none does. */
  connect(port: number, options?: PortRouterOrder): Promise<Duplex | null>
  /** Whether a dev server answers on `port` now, of `onlyOwner` when it is given (the stream is closed at once). */
  answers(port: number, onlyOwner?: string): Promise<boolean>
  /** Whether something in a dev server's sandbox listens on `port` (thread apps' "is this port free"). */
  listening(port: number): Promise<boolean>
}

/** A router that also says why there is no stream, and whose dev server answered (SHW-1's previews). */
export interface PortRouterWithOutcome extends PortRouter {
  attempt(port: number, options?: PortRouterOrder): Promise<PortRouterOutcome>
  /** What the commands of every sandbox listen on now, whatever it speaks. */
  ports(): Promise<ListeningPort[]>
}

export const PORT_ROUTER_ATTEMPT_MS = 1000
export const PORT_ROUTER_MAX_PER_SOCKET = 64

/** The bridge's answers. */
const OK = 'OK\n'
const ERR = 'ERR\n'

type SocketAnswer =
  | { kind: 'ok'; stream: net.Socket }
  | { kind: 'err' }
  | { kind: 'gone' }
  | { kind: 'absent' }
  | { kind: 'timeout' }
  | { kind: 'closed' }

/**
 * Codes that say the socket is not there any more: its bridge was killed (the file stays, and nothing accepts on
 * it), or the path is no socket. Bun 1.3.10 reports a refused connection to a Unix socket as ENOENT, so ENOENT here,
 * after `socketAt` found a socket, is a killed bridge too.
 */
const GONE_CODES = new Set(['ENOENT', 'ECONNREFUSED', 'ENOTSOCK', 'ENOTDIR', 'EACCES'])

/**
 * What is at a socket's path, the last part not followed (RUN-22): a socket, nothing yet (its bridge is still
 * starting, or it removed the socket as its command ended), or anything else (a link, a file), never connected to.
 */
async function socketAt(socketPath: string): Promise<'socket' | 'absent' | 'other'> {
  try {
    return (await lstat(socketPath)).isSocket() ? 'socket' : 'other'
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'ENOENT' ? 'absent' : 'other'
  }
}

/**
 * Asks one inbound socket for `port`. The answer is read in paused mode (`readable` and `read()`), so on `OK` the
 * bytes after the line go back with `unshift` and nothing is lost: once our `readable` listener is gone, the caller's
 * `data` listener or `pipe` makes the stream flow as on any fresh socket.
 */
async function ask(socketPath: string, port: number, attemptMs: number, isKept = false): Promise<SocketAnswer> {
  const at = await socketAt(socketPath)
  if (at === 'absent') return { kind: 'absent' }
  if (at === 'other') return { kind: 'gone' }
  return new Promise((resolve) => {
    let settled = false
    let buffered = ''
    const socket = net.connect({ path: socketPath, allowHalfOpen: isKept })
    const finish = (answer: SocketAnswer) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      socket.removeListener('readable', onReadable)
      socket.removeListener('error', onError)
      socket.removeListener('close', onClose)
      socket.removeListener('end', onClose)
      if (answer.kind !== 'ok') {
        socket.on('error', () => undefined)
        socket.destroy()
      }
      resolve(answer)
    }
    const timer = setTimeout(() => finish({ kind: 'timeout' }), attemptMs)
    const onReadable = () => {
      for (let chunk = socket.read() as Buffer | null; chunk !== null; chunk = socket.read() as Buffer | null) {
        buffered += chunk.toString('latin1')
        const end = buffered.indexOf('\n')
        if (end === -1) {
          if (buffered.length >= ERR.length) finish({ kind: 'closed' })
          if (settled) return
          continue
        }
        const line = buffered.slice(0, end + 1)
        if (line === OK) {
          const rest = buffered.slice(end + 1)
          if (rest.length > 0) socket.unshift(Buffer.from(rest, 'latin1'))
          finish({ kind: 'ok', stream: socket })
          return
        }
        finish(line === ERR ? { kind: 'err' } : { kind: 'closed' })
        return
      }
    }
    const onError = (error: NodeJS.ErrnoException) => finish(GONE_CODES.has(error.code ?? '') ? { kind: 'gone' } : { kind: 'closed' })
    const onClose = () => finish({ kind: 'closed' })
    socket.on('readable', onReadable)
    socket.once('connect', () => socket.write(`${isKept ? 'KEEP' : 'PORT'} ${port}\n`))
    socket.on('error', onError)
    socket.once('close', onClose)
    // A bridge that closes the connection at once (at its 64 streams) ends it with nothing to read
    socket.once('end', onClose)
  })
}

/**
 * RUN-13: a stream to `port` through one inbound socket, asked as the router asks each (`PORT <n>`, one attempt of
 * `attemptMs`). The debugger reaches a debugged program's V8 inspector this way, through that program's own socket
 * only, so another sandbox listening on the same port is never asked. Rejects with why there is no stream.
 */
export async function connectThroughInbound(socketPath: string, port: number, attemptMs: number = PORT_ROUTER_ATTEMPT_MS, isKept = false): Promise<Duplex> {
  const answer = await ask(socketPath, port, attemptMs, isKept)
  switch (answer.kind) {
    case 'ok':
      return answer.stream
    case 'err':
      throw new Error(`Nothing listens on port ${port} in the program's sandbox`)
    case 'timeout':
      throw new Error(`The program's sandbox did not answer for port ${port} in time`)
    default:
      throw new Error('The program\'s sandbox is gone')
  }
}

/** The answer to `LIST` is a hundred ports at most. */
const LIST_MAX_CHARS = 1024

/** The ports that the command of one sandbox listens on; none for a bridge that is gone, or one from before `LIST`. Null: it did not answer in time. */
export async function listPorts(socketPath: string, attemptMs: number = PORT_ROUTER_ATTEMPT_MS): Promise<number[] | null> {
  if ((await socketAt(socketPath)) !== 'socket') return []
  return new Promise((resolve) => {
    let said = ''
    const socket = net.connect(socketPath)
    const finish = () => {
      clearTimeout(timer)
      socket.removeAllListeners('close')
      socket.destroy()
      const line = /^PORTS((?: \d{1,5})*)\n/.exec(said)
      resolve(line ? line[1]!.trim().split(' ').filter(Boolean).map(Number).filter(port => port >= 1024 && port <= 65535) : [])
    }
    const timer = setTimeout(() => {
      socket.removeAllListeners('close')
      socket.destroy()
      resolve(null)
    }, attemptMs)
    socket.on('error', finish)
    socket.once('close', finish)
    socket.once('connect', () => socket.write('LIST\n'))
    socket.on('data', (chunk) => {
      said += chunk.toString('latin1')
      if (said.includes('\n') || said.length > LIST_MAX_CHARS) finish()
    })
  })
}

export function createPortRouter(source: InboundSocketSource, options: PortRouterOptions = {}): PortRouterWithOutcome {
  const attemptMs = options.attemptMs ?? PORT_ROUTER_ATTEMPT_MS
  const maxPerSocket = options.maxPerSocket ?? PORT_ROUTER_MAX_PER_SOCKET
  const now = options.now ?? Date.now
  /** Sockets whose bridge is gone, by `<path>@<startedAt>`: skipped until their dev server starts again. */
  const dropped = new Set<string>()
  /** Streams open through each socket now. */
  const open = new Map<string, number>()
  const keyOf = (entry: InboundSocket) => `${entry.socket}@${entry.startedAt}`

  const candidates = (preferOwner: string | null, onlyOwner?: string): InboundSocket[] => {
    let listed: readonly InboundSocket[]
    try {
      listed = source.inboundSockets()
    } catch {
      listed = []
    }
    const live = new Set(listed.map(keyOf))
    for (const key of dropped) if (!live.has(key)) dropped.delete(key)
    const newestFirst = listed.filter(entry => !dropped.has(keyOf(entry))).sort((a, b) => b.startedAt - a.startedAt)
    if (onlyOwner !== undefined) return newestFirst.filter(entry => entry.owner === onlyOwner)
    if (!preferOwner) return newestFirst
    return [...newestFirst.filter(entry => entry.owner === preferOwner), ...newestFirst.filter(entry => entry.owner !== preferOwner)]
  }

  const opened = (path: string, stream: net.Socket) => {
    open.set(path, (open.get(path) ?? 0) + 1)
    // A dev server that resets its connection never takes the runner down; the caller listens for its own errors
    stream.on('error', () => undefined)
    let counted = true
    stream.once('close', () => {
      if (!counted) return
      counted = false
      const left = (open.get(path) ?? 1) - 1
      if (left > 0) open.set(path, left)
      else open.delete(path)
    })
  }

  const report = (attempt: PortRouterAttempt) => {
    try {
      options.onAttempt?.(attempt)
    } catch {
      // a metric never breaks a connection
    }
  }

  const attempt = async (port: number, connectOptions: PortRouterOrder = {}): Promise<PortRouterOutcome> => {
    const started = now()
    const preferOwner = connectOptions.onlyOwner ?? connectOptions.preferOwner ?? null
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      report({ port, result: 'no_listener', ms: 0, asked: 0, preferOwner })
      return { result: 'no_listener' }
    }
    let asked = 0
    let timedOut = false
    let limited = false
    for (const entry of candidates(preferOwner, connectOptions.onlyOwner)) {
      if (entry.except?.includes(port)) continue
      if ((open.get(entry.socket) ?? 0) >= maxPerSocket) {
        limited = true
        continue
      }
      asked += 1
      const answer = await ask(entry.socket, port, connectOptions.attemptMs ?? attemptMs, connectOptions.isKept === true && !entry.isPlain)
      if (answer.kind === 'ok') {
        opened(entry.socket, answer.stream)
        report({ port, result: 'ok', ms: now() - started, asked, preferOwner, owner: entry.owner })
        return { result: 'ok', stream: answer.stream, owner: entry.owner, terminalId: entry.terminalId }
      }
      if (answer.kind === 'gone') dropped.add(keyOf(entry))
      else if (answer.kind === 'timeout') timedOut = true
      else if (answer.kind === 'closed') limited = true
    }
    const result = timedOut ? 'timeout' : limited ? 'limit' : 'no_listener'
    report({ port, result, ms: now() - started, asked, preferOwner })
    return { result }
  }

  const connect = async (port: number, connectOptions?: PortRouterOrder): Promise<Duplex | null> => (await attempt(port, connectOptions)).stream ?? null

  const answers = async (port: number, onlyOwner?: string): Promise<boolean> => {
    const stream = await connect(port, onlyOwner === undefined ? {} : { onlyOwner })
    if (!stream) return false
    stream.destroy()
    return true
  }

  const ports = async (): Promise<ListeningPort[]> => {
    const found = await Promise.all(candidates(null).map(async entry => (await listPorts(entry.socket, attemptMs) ?? []).filter(port => !entry.except?.includes(port)).map(port => ({ owner: entry.owner, terminalId: entry.terminalId, port }))))
    // Two commands of one owner can listen on the same port, each in its own sandbox: the router reaches the newer one
    return [...new Map(found.flat().reverse().map(one => [`${one.owner}:${one.port}`, one])).values()]
  }

  return { attempt, connect, answers, listening: port => answers(port), ports }
}
