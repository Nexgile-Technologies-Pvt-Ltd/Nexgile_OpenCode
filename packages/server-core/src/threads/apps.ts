/**
 * Runs threads' apps (THR-14, issue #155): the project's run command where a thread works, with a
 * port of its own, through the desktop app's dev-server host (named terminals, as the project's
 * own Run, PRJ-07), under an owner per thread (`threadAppOwner`), so two threads' apps run at the
 * same time and never mix with a session's dev servers or the project's Run.
 *
 * The port is the thread's own (`threadAppPort`: Base port + its number), unless another thread's
 * app holds it or something else listens there: then the first free port after all the threads'
 * own ports. Rules and texts: browser-safe `@nexgile/shared/threads/apps`.
 */

import { connect, createServer } from 'node:net'
import type { DevServerHost, DevServerInfo } from '@nexgile/shared/dev-servers'
import type { ThreadRecord } from '@nexgile/shared/threads/types'
import {
  THREAD_APP_OUTPUT_LINES,
  threadAppCommand,
  threadAppFallbackStart,
  threadAppOwner,
  threadAppPort,
  type ThreadAppStatus,
} from '@nexgile/shared/threads/apps'

/** How many ports past the fallback start are tried before giving up. */
const PORT_TRIES = 200

export interface ThreadAppsDeps {
  /** The desktop app's dev-server host (null: none here, e.g. a headless server). */
  host(): DevServerHost | null
  /** Tests: whether nothing listens on a port (default: a listen on it succeeds). */
  isPortFree?(port: number): Promise<boolean>
  /** Tests: whether something answers on a port now (default: a TCP connection to localhost). */
  answers?(port: number): Promise<boolean>
  log?: { info(message: string): void; warn(message: string): void }
}

export interface ThreadAppStart {
  status: ThreadAppStatus
  /** The app was already running: nothing new started. */
  reused: boolean
}

/** How a listen on `port` (at `host`, or every address) goes: `ok`, `in_use`, or `other` (no such address here). */
function listens(port: number, host?: string): Promise<'ok' | 'in_use' | 'other'> {
  return new Promise(resolve => {
    const server = createServer()
    server.unref()
    server.once('error', (error: NodeJS.ErrnoException) => resolve(error.code === 'EADDRINUSE' || error.code === 'EACCES' ? 'in_use' : 'other'))
    server.listen({ port, ...(host ? { host } : {}), exclusive: true }, () => server.close(() => resolve('ok')))
  })
}

/**
 * Nothing listens on the port: a listen on localhost succeeds, and one on every address is not
 * refused as in use (a computer without IPv6 refuses it for another reason, which is no answer).
 */
export async function portIsFree(port: number): Promise<boolean> {
  if ((await listens(port, '127.0.0.1')) !== 'ok') return false
  return (await listens(port)) !== 'in_use'
}

function connects(port: number, host: string): Promise<boolean> {
  return new Promise(resolve => {
    const socket = connect({ port, host })
    const done = (ok: boolean) => {
      socket.destroy()
      resolve(ok)
    }
    socket.setTimeout(1_000, () => done(false))
    socket.once('connect', () => done(true))
    socket.once('error', () => done(false))
  })
}

/** Something answers on the port at localhost (IPv4 or IPv6). */
export async function portAnswers(port: number): Promise<boolean> {
  return (await connects(port, '127.0.0.1')) || (await connects(port, '::1'))
}

export class ThreadApps {
  /** What this process started for each thread: its port, the port it wanted, who started it. */
  private readonly started = new Map<string, { port: number; wantedPort?: number; by: ThreadAppStatus['by'] }>()
  /** One start at a time, so two Runs never pick the same free port. */
  private queue: Promise<unknown> = Promise.resolve()

  constructor(private readonly deps: ThreadAppsDeps) {}

  /** Whether apps can run here. */
  available(): boolean {
    return this.deps.host() !== null
  }

  private hostOrThrow(): DevServerHost {
    const host = this.deps.host()
    if (!host) throw new Error('Apps run only in the desktop app.')
    return host
  }

  private async running(host: DevServerHost, threadId: string): Promise<DevServerInfo | undefined> {
    const servers = await host.list(threadAppOwner(threadId))
    return servers.filter(s => s.running).sort((a, b) => b.startedAt - a.startedAt)[0]
  }

  /** The ports other threads' apps run on now. */
  private async portsInUse(host: DevServerHost, except: string): Promise<Set<number>> {
    const ports = new Set<number>()
    for (const [threadId, app] of this.started) {
      if (threadId === except) continue
      if (await this.running(host, threadId)) ports.add(app.port)
    }
    return ports
  }

  private free(port: number): Promise<boolean> {
    return (this.deps.isPortFree ?? portIsFree)(port)
  }

  /**
   * Starts a thread's app where it works (`cwd`) with `env` and PORT. A running one is left as it
   * is (`reused`) unless `restart`. Throws when the project has no run command or no port is free.
   */
  start(input: {
    thread: Pick<ThreadRecord, 'id'>
    threads: readonly Pick<ThreadRecord, 'id' | 'createdAt'>[]
    config: { environment?: { runCommand?: string | null; basePort?: number | null } | null }
    cwd: string
    env: Record<string, string>
    by: ThreadAppStatus['by']
    restart?: boolean
  }): Promise<ThreadAppStart> {
    const run = this.queue.then(() => this.startNow(input))
    this.queue = run.catch(() => undefined)
    return run
  }

  private async startNow(input: Parameters<ThreadApps['start']>[0]): Promise<ThreadAppStart> {
    const host = this.hostOrThrow()
    const command = threadAppCommand(input.config)
    if (!command) throw new Error('The workstream has no run command (Workstream settings > Environment).')
    const threadId = input.thread.id
    const owner = threadAppOwner(threadId)
    const current = await this.running(host, threadId)
    if (current && !input.restart) {
      const status = await this.status(threadId)
      if (status) return { status, reused: true }
    }
    if (current) await host.stop(owner, current.id)
    const wanted = threadAppPort(input.config, threadId, input.threads)
    const inUse = await this.portsInUse(host, threadId)
    let port = wanted
    if (inUse.has(port) || !(await this.free(port))) {
      const from = threadAppFallbackStart(input.config, input.threads)
      let found: number | undefined
      for (let candidate = from; candidate < from + PORT_TRIES && candidate < 65536; candidate++) {
        if (inUse.has(candidate)) continue
        if (await this.free(candidate)) {
          found = candidate
          break
        }
      }
      if (found === undefined) throw new Error(`No free port from ${from} on for this thread's app.`)
      port = found
    }
    const result = await host.start(owner, { command, cwd: input.cwd, env: { ...input.env, PORT: String(port) } })
    this.started.set(threadId, { port, ...(port !== wanted ? { wantedPort: wanted } : {}), by: input.by })
    this.deps.log?.info(`[threads] thread ${threadId} app started on port ${port}${port !== wanted ? ` (its own port ${wanted} was taken)` : ''}`)
    const status = await this.status(threadId)
    return { status: status ?? this.statusOf(threadId, result.server, ''), reused: false }
  }

  private statusOf(threadId: string, server: DevServerInfo, output: string): ThreadAppStatus {
    const app = this.started.get(threadId)
    return {
      threadId,
      port: app?.port ?? 0,
      ...(app?.wantedPort ? { wantedPort: app.wantedPort } : {}),
      command: server.command,
      cwd: server.cwd,
      running: server.running,
      exitCode: server.exitCode,
      startedAt: server.startedAt,
      by: app?.by ?? 'person',
      output,
    }
  }

  /** A thread's app as it is now (its newest run), or undefined when none was started since the app opened. */
  async status(threadId: string): Promise<ThreadAppStatus | undefined> {
    const host = this.deps.host()
    if (!host || !this.started.has(threadId)) return undefined
    const owner = threadAppOwner(threadId)
    const server = (await host.list(owner)).sort((a, b) => b.startedAt - a.startedAt)[0]
    if (!server) return undefined
    const out = await host.output(owner, server.id, { maxLines: THREAD_APP_OUTPUT_LINES }).catch(() => null)
    const text = (out?.text ?? '').split('\n').slice(-THREAD_APP_OUTPUT_LINES).join('\n').trimEnd()
    return this.statusOf(threadId, out?.server ?? server, text)
  }

  /** The apps of these threads that were started since the app opened. */
  async statuses(threadIds: readonly string[]): Promise<ThreadAppStatus[]> {
    const out: ThreadAppStatus[] = []
    for (const id of threadIds) {
      const status = await this.status(id).catch(() => undefined)
      if (status) out.push(status)
    }
    return out
  }

  /** Stops a thread's app. Returns whether one was running. */
  async stop(threadId: string): Promise<boolean> {
    const host = this.deps.host()
    if (!host) return false
    const owner = threadAppOwner(threadId)
    let stopped = false
    for (const server of await host.list(owner)) {
      if (!server.running) continue
      await host.stop(owner, server.id)
      stopped = true
    }
    if (stopped) this.deps.log?.info(`[threads] thread ${threadId} app stopped`)
    return stopped
  }

  /**
   * Waits until the app answers on its port, it stops, or `ms` pass. Returns whether it answers,
   * with its status (and the end of its output) then.
   */
  async waitForAnswer(threadId: string, ms: number): Promise<{ answers: boolean; status: ThreadAppStatus | undefined }> {
    const app = this.started.get(threadId)
    const until = Date.now() + ms
    const answers = this.deps.answers ?? portAnswers
    while (app) {
      if (await answers(app.port)) return { answers: true, status: await this.status(threadId) }
      const status = await this.status(threadId)
      if (!status?.running || Date.now() >= until) return { answers: false, status }
      await new Promise(resolve => setTimeout(resolve, 500))
    }
    return { answers: false, status: undefined }
  }
}
