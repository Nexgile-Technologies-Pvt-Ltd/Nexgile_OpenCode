/**
 * Starts the CodeGraph helper (`packages/code-graph/host/host.cjs`) and speaks its protocol: `runBuild` for one build,
 * `GraphReader` for questions. In the cloud every start goes through the runner's launcher: a sandbox without network
 * or secrets, with only the graph's own folders writable.
 */
import { spawn, type ChildProcess } from 'node:child_process'
import {
  hostFlags,
  parseHostLine,
  type AskRequest,
  type BuildFailure,
  type BuildMessage,
  type BuildRequest,
  type PackMessage,
  type PackRequest,
  type ServeMessage,
} from '@nexgile/code-graph'
import { getCommandLauncher, type CommandLauncher } from '@nexgile/shared/sandbox/command-launcher'
import { helperEnv, type CodeGraphRuntime } from './runtime.ts'

export interface HelperOptions {
  runtime: CodeGraphRuntime
  /** Default: the one the host set (`getCommandLauncher`), none on the desktop. */
  launcher?: CommandLauncher | null
}

const STDERR_TAIL = 4_000

async function start(options: HelperOptions, mode: 'build' | 'serve' | 'pack', payload: string[], heapMb: number, folders: { cwd: string; cwdReadOnly: boolean; writable: string[] }): Promise<ChildProcess> {
  const { runtime } = options
  let file = runtime.command
  let args = [...hostFlags(heapMb), runtime.host, mode, ...payload]
  let env = helperEnv(runtime)
  const launcher = options.launcher === undefined ? getCommandLauncher() : options.launcher
  if (launcher) {
    const plan = await launcher({ command: file, args, cwd: folders.cwd, cwdReadOnly: folders.cwdReadOnly, writable: folders.writable, env, purpose: 'lsp', network: 'blocked' })
    file = plan.file
    args = plan.args
    env = plan.env
  }
  return spawn(file, args, { cwd: folders.cwd, env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true })
}

function onLines(child: ChildProcess, onLine: (line: string) => void): void {
  let buffered = ''
  child.stdout!.setEncoding('utf8')
  child.stdout!.on('data', (chunk: string) => {
    buffered += chunk
    for (let end = buffered.indexOf('\n'); end >= 0; end = buffered.indexOf('\n')) {
      onLine(buffered.slice(0, end))
      buffered = buffered.slice(end + 1)
    }
  })
}

function keepTail(child: ChildProcess): () => string {
  let tail = ''
  child.stderr!.setEncoding('utf8')
  child.stderr!.on('data', (chunk: string) => { tail = (tail + chunk).slice(-STDERR_TAIL) })
  return () => tail
}

export type BuildDone = Extract<BuildMessage, { type: 'done' }>
export type BuildOutcome = { ok: true; done: BuildDone } | { ok: false; code: BuildFailure | 'cancelled' | 'not_started' | 'interrupted'; detail: string; files?: number }

/** Killed below this share of what it was allowed: others took the machine's memory, and the repository may well fit. */
const KILLED_EARLY = 0.8

export interface BuildHandle {
  result: Promise<BuildOutcome>
  cancel(): void
}

/** One build. It never rejects: every way a process can end is an outcome. */
export function runBuild(options: HelperOptions, request: BuildRequest, heapMb: number, onMessage?: (message: BuildMessage) => void): BuildHandle {
  let child: ChildProcess | null = null
  let cancelled = false
  const run = async (): Promise<BuildOutcome> => {
    try {
      child = await start(options, 'build', [JSON.stringify(request)], heapMb, { cwd: request.root, cwdReadOnly: false, writable: [request.store] })
    } catch (error) {
      return { ok: false, code: 'not_started', detail: error instanceof Error ? error.message : String(error) }
    }
    const started = child
    if (cancelled) started.kill('SIGKILL')
    const tail = keepTail(started)
    let last: Extract<BuildMessage, { type: 'done' | 'failed' }> | null = null
    let rssMb: number | null = null
    onLines(started, line => {
      const message = parseHostLine<BuildMessage>(line)
      if (!message) return
      if (message.type === 'done' || message.type === 'failed') last = message
      if (message.type === 'progress' && message.rssMb) rssMb = message.rssMb
      onMessage?.(message)
    })
    // The helper's own time limit ends it; this is for a process that cannot even do that
    const deadline = setTimeout(() => started.kill('SIGKILL'), (request.timeoutMs || 60 * 60_000) + 60_000)
    deadline.unref?.()
    return await new Promise<BuildOutcome>(resolve => {
      started.once('error', error => {
        clearTimeout(deadline)
        resolve({ ok: false, code: 'not_started', detail: error.message })
      })
      started.once('close', (code, signal) => {
        clearTimeout(deadline)
        if (last?.type === 'done') return resolve({ ok: true, done: last })
        if (cancelled) return resolve({ ok: false, code: 'cancelled', detail: '' })
        if (last?.type === 'failed') return resolve({ ok: false, code: last.code, detail: tail(), ...(last.files ? { files: last.files } : {}) })
        // Ended without a word: Linux's out-of-memory killer (SIGKILL, 137) or V8 at its heap limit (SIGABRT; 134 on Windows)
        const killed = signal === 'SIGKILL' || code === 137
        if (killed && rssMb !== null && request.maxRssMb && rssMb < request.maxRssMb * KILLED_EARLY) return resolve({ ok: false, code: 'interrupted', detail: `killed at ${rssMb} of ${request.maxRssMb} MB` })
        const memory = signal === 'SIGKILL' || signal === 'SIGABRT' || code === 137 || code === 134 || /heap out of memory|allocation failed/i.test(tail())
        resolve({ ok: false, code: memory ? 'memory' : 'engine_error', detail: `ended with ${signal ?? `code ${code}`}\n${tail()}` })
      })
    })
  }
  return {
    result: run(),
    cancel() {
      cancelled = true
      child?.kill('SIGKILL')
    },
  }
}

export type PackOutcome = { ok: true; files: number; version: number } | { ok: false; code: BuildFailure | 'not_started'; detail: string }

/** Writes the portable form of a graph (WIS-1). It never rejects, and only the folder of `request.out` can be written. */
export async function runPack(options: HelperOptions, request: PackRequest, folders: { store: string; out: string }, timeoutMs: number): Promise<PackOutcome> {
  let child: ChildProcess
  try {
    child = await start(options, 'pack', [JSON.stringify(request)], 512, { cwd: folders.store, cwdReadOnly: true, writable: [folders.out] })
  } catch (error) {
    return { ok: false, code: 'not_started', detail: error instanceof Error ? error.message : String(error) }
  }
  const tail = keepTail(child)
  let last: PackMessage | null = null
  onLines(child, line => { last = parseHostLine<PackMessage>(line) ?? last })
  const deadline = setTimeout(() => child.kill('SIGKILL'), timeoutMs)
  return await new Promise<PackOutcome>(resolve => {
    child.once('error', error => {
      clearTimeout(deadline)
      resolve({ ok: false, code: 'not_started', detail: error.message })
    })
    child.once('close', (code, signal) => {
      clearTimeout(deadline)
      if (last?.type === 'done') return resolve({ ok: true, files: last.files, version: last.version })
      if (last?.type === 'failed') return resolve({ ok: false, code: last.code, detail: tail() })
      resolve({ ok: false, code: signal === 'SIGKILL' || code === 137 ? 'memory' : 'engine_error', detail: `ended with ${signal ?? `code ${code}`}\n${tail()}` })
    })
  })
}

export interface GraphReaderOptions extends HelperOptions {
  heapMb?: number
  /** A question that takes longer ends the process: the engine reads synchronously, so nothing else can stop it. */
  answerTimeoutMs?: number
  /** Without a question for this long the process ends; the next one starts it again (under a second). */
  idleMs?: number
  /** The folder the process runs in, read-only in the sandbox: the graphs' store. */
  cwd: string
  onExit?: (detail: string) => void
}

export type ReaderAnswer = { ok: true; text: string } | { ok: false; code: 'timeout' | 'engine_error' | 'not_started' | 'closed'; text?: string }

interface Waiting {
  /** The process it was sent to: another one's end is not this question's. */
  child: ChildProcess
  resolve(answer: ReaderAnswer): void
  timer: ReturnType<typeof setTimeout>
}

/** The process that answers questions, started with the first one and shared by every graph. */
export class GraphReader {
  private child: ChildProcess | null = null
  private starting: Promise<ChildProcess | null> | null = null
  private readonly waiting = new Map<number, Waiting>()
  private nextId = 1
  private idleTimer: ReturnType<typeof setTimeout> | null = null
  private closed = false

  constructor(private readonly options: GraphReaderOptions) {}

  get running(): boolean {
    return this.child !== null
  }

  /** Whether a question is being answered. */
  get busy(): boolean {
    return this.waiting.size > 0
  }

  async ask(request: Omit<AskRequest, 'id'>): Promise<ReaderAnswer> {
    if (this.closed) return { ok: false, code: 'closed' }
    if (this.idleTimer) clearTimeout(this.idleTimer)
    const child = await this.process()
    if (!child) return { ok: false, code: this.closed ? 'closed' : 'not_started' }
    const id = this.nextId++
    return await new Promise<ReaderAnswer>(resolve => {
      const timer = setTimeout(() => {
        this.waiting.delete(id)
        resolve({ ok: false, code: 'timeout' })
        void this.stop(child)
      }, this.options.answerTimeoutMs ?? 45_000)
      timer.unref?.()
      this.waiting.set(id, { child, resolve, timer })
      child.stdin!.write(`${JSON.stringify({ id, ...request } satisfies AskRequest)}\n`)
    })
  }

  private async process(): Promise<ChildProcess | null> {
    if (this.child) return this.child
    this.starting ??= this.start().finally(() => { this.starting = null })
    return await this.starting
  }

  private async start(): Promise<ChildProcess | null> {
    let child: ChildProcess
    try {
      child = await start(this.options, 'serve', [], this.options.heapMb ?? 768, { cwd: this.options.cwd, cwdReadOnly: true, writable: [] })
    } catch (error) {
      this.options.onExit?.(error instanceof Error ? error.message : String(error))
      return null
    }
    if (this.closed) {
      child.kill('SIGKILL')
      return null
    }
    const tail = keepTail(child)
    // A write to a process that just ended: its close handler answers the question
    child.stdin!.on('error', () => {})
    const ready = new Promise<boolean>(resolve => {
      onLines(child, line => {
        const message = parseHostLine<ServeMessage>(line)
        if (message?.type === 'ready') resolve(true)
        else if (message?.type === 'answer') this.answered(message)
      })
      child.once('error', () => resolve(false))
      child.once('close', () => resolve(false))
    })
    child.once('close', (code, signal) => {
      const expected = this.child !== child
      if (!expected) this.child = null
      this.failWaiting('engine_error', child)
      if (!expected) this.options.onExit?.(`ended with ${signal ?? `code ${code}`}\n${tail()}`)
    })
    const timer = setTimeout(() => child.kill('SIGKILL'), 30_000)
    const isReady = await ready
    clearTimeout(timer)
    if (!isReady) return null
    if (this.closed) {
      child.kill('SIGKILL')
      return null
    }
    this.child = child
    return child
  }

  private answered(message: Extract<ServeMessage, { type: 'answer' }>): void {
    const waiting = this.waiting.get(message.id)
    if (waiting) {
      this.waiting.delete(message.id)
      clearTimeout(waiting.timer)
      waiting.resolve(message.ok ? { ok: true, text: message.text } : { ok: false, code: 'engine_error', ...(message.text ? { text: message.text } : {}) })
    }
    if (this.waiting.size === 0) {
      if (this.idleTimer) clearTimeout(this.idleTimer)
      this.idleTimer = setTimeout(() => { if (this.waiting.size === 0 && this.child) void this.stop(this.child) }, this.options.idleMs ?? 5 * 60_000)
      this.idleTimer.unref?.()
    }
  }

  private failWaiting(code: 'engine_error' | 'closed', child?: ChildProcess): void {
    for (const [id, waiting] of this.waiting) {
      if (child && waiting.child !== child) continue
      this.waiting.delete(id)
      clearTimeout(waiting.timer)
      waiting.resolve({ ok: false, code })
    }
  }

  /** Resolves when the process has ended, which is when Windows lets go of the files it had open. */
  private stop(child: ChildProcess): Promise<void> {
    if (this.child === child) this.child = null
    const ended = child.exitCode !== null || child.signalCode !== null ? Promise.resolve() : new Promise<void>(resolve => child.once('close', () => resolve()))
    child.kill('SIGKILL')
    return ended
  }

  /** Ends the process; the next question starts it again. */
  rest(): void {
    if (this.child) void this.stop(this.child)
  }

  async close(): Promise<void> {
    this.closed = true
    if (this.idleTimer) clearTimeout(this.idleTimer)
    this.failWaiting('closed')
    if (this.child) await this.stop(this.child)
  }
}
