/**
 * The runner's side of the PTY host (RUN-07 step 1, `pty-host.mjs`): it starts the Node.js host
 * when the first terminal needs it and gives TerminalManager a `spawn` whose PTYs live there.
 *
 * - `ready()` starts the host and resolves once node-pty is loaded; it rejects with a clear reason
 *   when Node.js or node-pty is missing, so a terminal's open fails in words and the runner keeps
 *   serving (C16). Call it before a shell or dev server starts.
 * - When the host exits on its own, every open terminal ends at once with the reason in its output
 *   (N3), and the next terminal starts a new host.
 * - `stop()` (runner shutdown) ends every terminal and the host (C12).
 * - Output arrives as the PTY's bytes and is decoded as UTF-8 per terminal, so a character split
 *   between two reads comes out whole (C11).
 */

import { spawn as spawnProcess, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import type { PtyProcess, PtySpawnOptions, SpawnPty } from '@nexgile/server-core/terminal'

export const PTY_HOST_SCRIPT = join(import.meta.dir, 'pty-host.mjs')

/** The exit code a terminal gets when the host stops under it */
export const PTY_HOST_LOST_EXIT_CODE = -1

export interface PtyHostClientOptions {
  /** Node.js 22 or later (default: NEXGILE_PTY_NODE, else /usr/local/bin/node when it exists, else `node` on PATH) */
  nodePath?: string
  /** Default: pty-host.mjs next to this file */
  hostScript?: string
  /** The host's own environment (default: PATH and LANG only; a terminal's comes with its spawn) */
  env?: Record<string, string>
  /** How long `ready()` waits for node-pty to load */
  readyTimeoutMs?: number
  log?: (event: string, fields: Record<string, unknown>) => void
}

type HostMessage =
  | { ev: 'ready'; pid: number; node: string; bun?: string }
  | { ev: 'fatal'; message: string }
  | { ev: 'spawned'; id: string; pid: number }
  | { ev: 'data'; id: string; b64: string }
  | { ev: 'exit'; id: string; exitCode: number; signal?: number; error?: string }
  | { ev: 'error'; id?: string; message: string }

interface Host {
  child: ChildProcessWithoutNullStreams
  ready: Promise<void>
  /** Set once the host has exited */
  exited: boolean
  stderr: string
  stopping: boolean
}

/** The text a terminal shows when the host stops under it */
export function ptyHostLostNotice(reason: string): string {
  return `\r\n\x1b[0m[The terminal stopped: ${reason}. Restart it to start a new shell.]\r\n`
}

export function defaultNodePath(): string {
  const fromEnv = process.env.NEXGILE_PTY_NODE?.trim()
  if (fromEnv) return fromEnv
  // Not the first `node` on PATH: the Bun image's /usr/local/bun-node-fallback-bin/node is Bun
  if (existsSync('/usr/local/bin/node')) return '/usr/local/bin/node'
  return 'node'
}

class HostedPty implements PtyProcess {
  private currentPid = 0
  private dataListeners: Array<(data: string) => void> = []
  private exitListeners: Array<(event: { exitCode: number; signal?: number }) => void> = []
  private readonly decoder = new TextDecoder('utf-8')
  exited = false

  constructor(
    readonly id: string,
    private readonly sendToHost: (message: Record<string, unknown>) => void,
  ) {}

  /** 0 until the host says the process started */
  get pid(): number {
    return this.currentPid
  }

  onData(listener: (data: string) => void) {
    this.dataListeners.push(listener)
    return { dispose: () => { this.dataListeners = this.dataListeners.filter(l => l !== listener) } }
  }

  onExit(listener: (event: { exitCode: number; signal?: number }) => void) {
    this.exitListeners.push(listener)
    return { dispose: () => { this.exitListeners = this.exitListeners.filter(l => l !== listener) } }
  }

  write(data: string): void {
    if (!this.exited) this.sendToHost({ op: 'write', id: this.id, data })
  }

  resize(cols: number, rows: number): void {
    if (!this.exited) this.sendToHost({ op: 'resize', id: this.id, cols, rows })
  }

  kill(signal?: string): void {
    if (!this.exited) this.sendToHost({ op: 'kill', id: this.id, ...(signal ? { signal } : {}) })
  }

  spawned(pid: number): void {
    this.currentPid = pid
  }

  data(bytes: Uint8Array): void {
    if (this.exited) return
    const text = this.decoder.decode(bytes, { stream: true })
    if (text) this.emitData(text)
  }

  exit(exitCode: number, signal?: number, notice?: string): void {
    if (this.exited) return
    // What is left of a split character
    const rest = this.decoder.decode()
    if (rest) this.emitData(rest)
    if (notice) this.emitData(notice)
    this.exited = true
    for (const listener of [...this.exitListeners]) listener({ exitCode, ...(signal ? { signal } : {}) })
  }

  private emitData(text: string): void {
    for (const listener of [...this.dataListeners]) listener(text)
  }
}

export class PtyHostClient {
  private host: Host | null = null
  private readonly ptys = new Map<string, HostedPty>()
  private nextId = 0
  private started = 0
  private stopped = false

  constructor(private readonly options: PtyHostClientOptions = {}) {}

  /** How many times a host was started again after one exited */
  get restarts(): number {
    return Math.max(0, this.started - 1)
  }

  /** The host's process id while one runs */
  get hostPid(): number | null {
    return this.host && !this.host.exited ? this.host.child.pid ?? null : null
  }

  /** Terminals whose process has not exited */
  get openTerminals(): number {
    return this.ptys.size
  }

  /** Starts the host if none runs and waits until it can start terminals. */
  ready(): Promise<void> {
    if (this.stopped) return Promise.reject(new Error('The runner is stopping.'))
    return this.ensureHost().ready
  }

  /** For TerminalManager: a PTY in the host (started if needed; a failed start ends the PTY with the reason) */
  readonly spawn: SpawnPty = (file: string, args: string[], options: PtySpawnOptions): PtyProcess => {
    this.nextId += 1
    const id = `t${this.nextId}`
    const pty = new HostedPty(id, message => this.send(message))
    if (this.stopped) {
      queueMicrotask(() => pty.exit(PTY_HOST_LOST_EXIT_CODE, undefined, ptyHostLostNotice('the runner is stopping')))
      return pty
    }
    this.ptys.set(id, pty)
    const host = this.ensureHost()
    // Lines written before the host is ready wait in its stdin until node-pty is loaded
    this.send({ op: 'spawn', id, file, args, cwd: options.cwd, env: options.env, cols: options.cols, rows: options.rows, name: options.name })
    host.ready.catch(() => {})
    return pty
  }

  /** Ends every terminal and the host (runner shutdown). Resolves once the host has exited. */
  async stop(timeoutMs = 3000): Promise<void> {
    this.stopped = true
    const host = this.host
    if (!host || host.exited) {
      this.endAll('the runner is stopping')
      return
    }
    host.stopping = true
    const exited = new Promise<void>(resolve => host.child.once('exit', () => resolve()))
    // The host hangs up every PTY when its stdin ends
    host.child.stdin.end()
    const timedOut = await Promise.race([exited.then(() => false), Bun.sleep(timeoutMs).then(() => true)])
    if (timedOut) {
      host.child.kill('SIGKILL')
      await Promise.race([exited, Bun.sleep(1000)])
    }
    this.endAll('the runner is stopping')
  }

  private ensureHost(): Host {
    if (this.host && !this.host.exited) return this.host
    return this.startHost()
  }

  private startHost(): Host {
    const nodePath = this.options.nodePath ?? defaultNodePath()
    const script = this.options.hostScript ?? PTY_HOST_SCRIPT
    const env = this.options.env ?? {
      PATH: process.env.PATH ?? '/usr/local/bin:/usr/bin:/bin',
      LANG: 'C.UTF-8',
      ...(process.env.NEXGILE_PTY_MODULE ? { NEXGILE_PTY_MODULE: process.env.NEXGILE_PTY_MODULE } : {}),
    }
    const child = spawnProcess(nodePath, [script], { env, stdio: ['pipe', 'pipe', 'pipe'] })
    this.started += 1
    let resolveReady!: () => void
    let rejectReady!: (error: Error) => void
    const ready = new Promise<void>((resolve, reject) => { resolveReady = resolve; rejectReady = reject })
    const host: Host = { child, ready, exited: false, stderr: '', stopping: false }
    this.host = host
    let isReady = false

    const timer = setTimeout(() => {
      if (isReady) return
      rejectReady(new Error('The terminal is not available: its host did not start in time.'))
      child.kill('SIGKILL')
    }, this.options.readyTimeoutMs ?? 10_000)

    let buffered = ''
    child.stdout.setEncoding('utf8')
    child.stdout.on('data', (chunk: string) => {
      buffered += chunk
      for (;;) {
        const end = buffered.indexOf('\n')
        if (end < 0) break
        const line = buffered.slice(0, end)
        buffered = buffered.slice(end + 1)
        let message: HostMessage
        try {
          message = JSON.parse(line) as HostMessage
        } catch {
          continue
        }
        if (message.ev === 'ready') {
          if (message.bun) {
            rejectReady(new Error(`The terminal is not available: ${nodePath} is Bun, and the terminal needs Node.js 22 or later.`))
            child.kill('SIGKILL')
            continue
          }
          isReady = true
          clearTimeout(timer)
          this.options.log?.('pty_host.started', { pid: message.pid, node: message.node, restarts: this.restarts })
          resolveReady()
        } else if (message.ev === 'fatal') {
          rejectReady(new Error(`The terminal is not available: ${message.message}.`))
        } else {
          this.receive(message)
        }
      }
    })
    child.stderr.setEncoding('utf8')
    child.stderr.on('data', (chunk: string) => {
      host.stderr = (host.stderr + chunk).slice(-2000)
    })
    child.stdin.on('error', () => {
      // The host went away; its exit handler ends the terminals
    })
    child.on('error', (error: NodeJS.ErrnoException) => {
      const reason = error.code === 'ENOENT'
        ? `Node.js was not found at ${nodePath}`
        : `its host could not start (${error.message})`
      rejectReady(new Error(`The terminal is not available: ${reason}.`))
      this.hostGone(host, reason)
    })
    child.on('exit', (code, signal) => {
      clearTimeout(timer)
      const reason = signal ? `its host was stopped by ${signal}` : `its host exited with code ${code}`
      if (!isReady) {
        // A host that cannot start says why on stdout just before it exits, and the exit can be reported before that
        // line is read (DSK-13: "exited with code 1" for a missing node-pty in a full test run): its words win when
        // its output ends within a second
        const notReady = () => rejectReady(new Error(`The terminal is not available: ${reason}${host.stderr ? ` (${host.stderr.trim().split('\n').pop()})` : ''}.`))
        if (child.stdout.readableEnded || child.stdout.destroyed) notReady()
        else {
          const late = setTimeout(notReady, 1_000)
          const ended = () => { clearTimeout(late); notReady() }
          child.stdout.once('end', ended)
          child.stdout.once('close', ended)
        }
      }
      this.hostGone(host, reason, code, signal)
    })
    return host
  }

  private hostGone(host: Host, reason: string, code?: number | null, signal?: NodeJS.Signals | null): void {
    if (host.exited) return
    host.exited = true
    if (this.host === host) this.host = null
    if (!host.stopping) {
      this.options.log?.('pty_host.exited', { code: code ?? null, signal: signal ?? null, reason, terminals: this.ptys.size })
    }
    this.endAll(host.stopping ? 'the runner is stopping' : reason)
  }

  /** Ends every terminal the host held, with the reason in its output */
  private endAll(reason: string): void {
    const ptys = [...this.ptys.values()]
    this.ptys.clear()
    for (const pty of ptys) pty.exit(PTY_HOST_LOST_EXIT_CODE, undefined, ptyHostLostNotice(reason))
  }

  private receive(message: HostMessage): void {
    if (message.ev === 'error') {
      if (!message.id) this.options.log?.('pty_host.error', { message: message.message })
      return
    }
    if (message.ev === 'ready' || message.ev === 'fatal') return
    const pty = this.ptys.get(message.id)
    if (!pty) return
    if (message.ev === 'spawned') pty.spawned(message.pid)
    else if (message.ev === 'data') pty.data(Buffer.from(message.b64, 'base64'))
    else if (message.ev === 'exit') {
      this.ptys.delete(message.id)
      pty.exit(message.exitCode, message.signal, message.error ? `${message.error}\r\n` : undefined)
    }
  }

  private send(message: Record<string, unknown>): void {
    const host = this.host
    if (!host || host.exited) return
    try {
      host.child.stdin.write(`${JSON.stringify(message)}\n`)
    } catch {
      // The host is going away; its exit ends the terminals
    }
  }
}
