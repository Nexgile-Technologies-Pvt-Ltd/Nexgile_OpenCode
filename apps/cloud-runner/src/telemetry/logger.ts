/**
 * The runner's JSON logger (RUN-12 step 1): one JSON object per line on stdout, for the runner's own events and for
 * every `console.*` call and raw `process.stdout`/`process.stderr` write in the process (the engine's lines), so an
 * operator reads one schema.
 *
 * A line, fields in this order (ADR 0010: PLT-01's snake_case names, plus `runner_id` and `component`):
 *
 *   { "ts", "level", "service": "nexgile-runner", "env", "version", "msg", "event"?, "component",
 *     "workspace_id", "runner_id", "trace_id"?, "span_id"?, "session_id"?, "thread_id"?, "scope"?, "err"?,
 *     "fields"?, "truncated"? }
 *
 * - `level`: debug, info, warn, error or fatal. Debug lines only with `NEXGILE_DEBUG=true` (or `1`).
 * - A named event (`log.ts`, `logEvent`) has `msg` and `event` set to its name and its own values under `fields`
 *   (so an event's `version` never meets the line's); `component` is the event's prefix (`volume`, `github`, `rpc`).
 * - `workspace_id` and `runner_id` are on every line (null before the configuration is read).
 * - `session_id` and `thread_id` are copied from an event's `sessionId`/`threadId`; `trace_id`/`span_id` from the span
 *   the line was written in, when there is one.
 * - Everything passes `redact.ts` before it is written. Optional fields are left out, never null.
 *
 * Volume limits (Proposed in the issue): a line is at most 16 KiB (longer: the largest texts are cut, then `fields` is
 * dropped, and the line gets `"truncated": true`); at most 1,000 lines per second: a second's lines past 900 are
 * written only for warn and above, past 1,000 only for error and fatal, which are never dropped. Each dropped line is
 * counted (`onDropped`, `runner_log_lines_dropped_total{level}`) and one `log.dropped` line a minute says how many.
 */
import { writeSync } from 'node:fs'
import { format } from 'node:util'
import { redactText, redactValue, serializeError, type SerializedError } from './redact.ts'

export type RunnerLogLevel = 'debug' | 'info' | 'warn' | 'error' | 'fatal'
export const RUNNER_LOG_LEVELS: readonly RunnerLogLevel[] = ['debug', 'info', 'warn', 'error', 'fatal']

export const RUNNER_SERVICE_NAME = 'nexgile-runner'
export const MAX_LINE_BYTES = 16 * 1024
export const MAX_LINES_PER_SECOND = 1_000
/** Of a second's lines, the first 900 may be any level; the next 100 only warn, error or fatal. */
export const LOW_PRIORITY_LINES_PER_SECOND = 900
export const DROPPED_REPORT_MS = 60_000

/** The fields every line may carry, in the order they are written. */
export const RUNNER_LINE_FIELDS = [
  'ts', 'level', 'service', 'env', 'version', 'msg', 'event', 'component', 'workspace_id', 'runner_id',
  'trace_id', 'span_id', 'session_id', 'thread_id', 'scope', 'err', 'fields', 'truncated',
] as const

export interface RunnerLogContext {
  env: string
  version: string
  workspace_id: string | null
  runner_id: string | null
}

export interface LogLine {
  ts: string
  level: RunnerLogLevel
  service: string
  env: string
  version: string
  msg: string
  event?: string
  component: string
  workspace_id: string | null
  runner_id: string | null
  trace_id?: string
  span_id?: string
  session_id?: string
  thread_id?: string
  scope?: string
  err?: SerializedError
  fields?: Record<string, unknown>
  truncated?: true
}

export interface LogInput {
  level: RunnerLogLevel
  msg: string
  component: string
  event?: string
  scope?: string
  err?: unknown
  fields?: Record<string, unknown>
}

/** The span a line is written in (operator-otel.ts sets it while an RPC runs). */
export type TraceContextSource = () => { traceId: string; spanId: string } | undefined

export interface RunnerLoggerOptions {
  context: RunnerLogContext
  debug?: boolean
  /** Where a line goes (default: stdout, synchronously, so a fatal line is written before the process exits). */
  write?: (line: string, level: RunnerLogLevel) => void
  now?: () => number
  onDropped?: (level: RunnerLogLevel, count: number) => void
  traceContext?: TraceContextSource
}

const pause = new Int32Array(new SharedArrayBuffer(4))

/**
 * Writes `line` and a newline to fd 1 in full, synchronously (a `fatal` line is out before `process.exit`). A full
 * pipe (EAGAIN) is waited out a millisecond at a time for at most 2 s; a closed one (EPIPE) loses the line quietly, so
 * logging never crashes the runner.
 */
export function writeStdoutLine(line: string, fd = 1): void {
  const buffer = Buffer.from(`${line}\n`)
  let offset = 0
  for (let attempt = 0; offset < buffer.length && attempt < 2_000; attempt++) {
    try {
      offset += writeSync(fd, buffer, offset)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EAGAIN') return
      Atomics.wait(pause, 0, 0, 1)
    }
  }
}

const byteLength = (text: string) => Buffer.byteLength(text, 'utf8')

/** `text` cut to at most `max` characters, never inside a surrogate pair. */
export function cutText(text: string, max: number): string {
  if (text.length <= max) return text
  let end = Math.max(0, max)
  const code = text.charCodeAt(end - 1)
  if (code >= 0xd800 && code <= 0xdbff) end--
  return `${text.slice(0, end)}…`
}

/** Cut every string in `value` to `max` characters (recursively), for an oversized line. */
function cutStrings(value: unknown, max: number): unknown {
  if (typeof value === 'string') return cutText(value, max)
  if (Array.isArray(value)) return value.map(v => cutStrings(v, max))
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(value)) out[k] = cutStrings(v, max)
    return out
  }
  return value
}

/** JSON.stringify escapes control characters and lone surrogates, so the line is one valid JSON line in UTF-8. */
function stringify(line: LogLine): string {
  return JSON.stringify(line)
}

/** Fit `line` into MAX_LINE_BYTES: cut texts ever shorter, then drop `fields`, then cut msg and the stack hard. */
export function fitLine(line: LogLine, maxBytes = MAX_LINE_BYTES): string {
  let text = stringify(line)
  if (byteLength(text) <= maxBytes) return text
  for (const max of [4096, 1024, 256]) {
    const cut: LogLine = { ...line, msg: cutText(line.msg, max * 2), truncated: true }
    if (line.err) cut.err = cutStrings(line.err, max) as SerializedError
    if (line.fields) cut.fields = cutStrings(line.fields, max) as Record<string, unknown>
    text = stringify(cut)
    if (byteLength(text) <= maxBytes) return text
  }
  const bare: LogLine = { ...line, msg: cutText(line.msg, 1024), truncated: true }
  delete bare.fields
  if (line.err) bare.err = { name: cutText(line.err.name, 128), message: cutText(line.err.message, 1024), ...(line.err.stack ? { stack: cutText(line.err.stack, 2048) } : {}) }
  text = stringify(bare)
  if (byteLength(text) <= maxBytes) return text
  // Multi-byte text: cut by bytes as a last resort
  return stringify({ ...bare, msg: cutText(bare.msg, 256), err: bare.err ? { name: bare.err.name, message: cutText(bare.err.message, 256) } : undefined })
}

const LEVEL_RANK: Record<RunnerLogLevel, number> = { debug: 0, info: 1, warn: 2, error: 3, fatal: 4 }

export class RunnerLogger {
  private context: RunnerLogContext
  private debugOn: boolean
  private readonly write: (line: string, level: RunnerLogLevel) => void
  private readonly now: () => number
  private onDropped?: (level: RunnerLogLevel, count: number) => void
  private traceContext?: TraceContextSource
  private second = -1
  private linesThisSecond = 0
  private dropped: Record<RunnerLogLevel, number> = { debug: 0, info: 0, warn: 0, error: 0, fatal: 0 }
  private droppedSinceReport = 0
  private lastReportAt: number
  private writing = false

  constructor(options: RunnerLoggerOptions) {
    this.context = { ...options.context }
    this.debugOn = options.debug ?? false
    this.write = options.write ?? (line => writeStdoutLine(line))
    this.now = options.now ?? Date.now
    this.onDropped = options.onDropped
    this.traceContext = options.traceContext
    this.lastReportAt = this.now()
  }

  setContext(next: Partial<RunnerLogContext>): void {
    this.context = { ...this.context, ...next }
  }

  getContext(): RunnerLogContext {
    return { ...this.context }
  }

  setDebug(on: boolean): void {
    this.debugOn = on
  }

  setTraceContext(source: TraceContextSource | undefined): void {
    this.traceContext = source
  }

  /** Where each dropped line is counted (`runner_log_lines_dropped_total{level}`). */
  setOnDropped(listener: ((level: RunnerLogLevel, count: number) => void) | undefined): void {
    this.onDropped = listener
  }

  isEnabled(level: RunnerLogLevel): boolean {
    return level !== 'debug' || this.debugOn
  }

  /** Lines dropped so far, by level. */
  droppedCounts(): Record<RunnerLogLevel, number> {
    return { ...this.dropped }
  }

  /** The rate limit: true when this line may be written in the current second. */
  private admit(level: RunnerLogLevel, nowMs: number): boolean {
    const second = Math.floor(nowMs / 1000)
    if (second !== this.second) {
      this.second = second
      this.linesThisSecond = 0
    }
    const rank = LEVEL_RANK[level]
    const allowed = rank >= LEVEL_RANK.error
      || (rank === LEVEL_RANK.warn && this.linesThisSecond < MAX_LINES_PER_SECOND)
      || this.linesThisSecond < LOW_PRIORITY_LINES_PER_SECOND
    if (allowed) this.linesThisSecond++
    return allowed
  }

  private countDrop(level: RunnerLogLevel): void {
    this.dropped[level]++
    this.droppedSinceReport++
    try {
      this.onDropped?.(level, 1)
    } catch {
      // a counter never stops logging
    }
  }

  /** Writes the `log.dropped` line when a minute has passed and something was dropped (also called by a timer). */
  reportDropped(force = false): void {
    const nowMs = this.now()
    if (this.droppedSinceReport === 0) {
      // Nothing to say: the next minute starts now
      this.lastReportAt = nowMs
      return
    }
    if (!force && nowMs - this.lastReportAt < DROPPED_REPORT_MS) return
    const counts = { ...this.dropped }
    const total = this.droppedSinceReport
    this.droppedSinceReport = 0
    this.lastReportAt = nowMs
    this.emitLine({ level: 'warn', msg: 'log.dropped', event: 'log.dropped', component: 'log', fields: { dropped: total, totalByLevel: counts } }, nowMs, true)
  }

  log(input: LogInput): void {
    if (!this.isEnabled(input.level)) return
    const nowMs = this.now()
    if (nowMs - this.lastReportAt >= DROPPED_REPORT_MS) this.reportDropped()
    if (!this.admit(input.level, nowMs)) {
      this.countDrop(input.level)
      return
    }
    this.emitLine(input, nowMs, false)
  }

  /** Build, redact, cut and write one line. Never throws. */
  private emitLine(input: LogInput, nowMs: number, bypassLimit: boolean): void {
    if (this.writing && !bypassLimit) {
      // A writer that logs (a console call inside it): write raw rather than recurse
      return
    }
    this.writing = true
    try {
      this.write(this.format(input, nowMs), input.level)
    } catch {
      try {
        writeStdoutLine(JSON.stringify({ ts: new Date(nowMs).toISOString(), level: input.level, service: RUNNER_SERVICE_NAME, msg: 'log_unserializable', component: 'log', workspace_id: this.context.workspace_id, runner_id: this.context.runner_id }))
      } catch {
        // nothing left to try
      }
    } finally {
      this.writing = false
    }
  }

  /** The JSON line for `input` (exported for tests and the legacy writers of log.ts). */
  format(input: LogInput, nowMs = this.now()): string {
    const line: LogLine = {
      ts: new Date(nowMs).toISOString(),
      level: input.level,
      service: RUNNER_SERVICE_NAME,
      env: this.context.env,
      version: this.context.version,
      msg: redactText(input.msg),
      ...(input.event ? { event: input.event } : {}),
      component: input.component,
      workspace_id: this.context.workspace_id,
      runner_id: this.context.runner_id,
    }
    const trace = this.traceContext?.()
    if (trace) {
      line.trace_id = trace.traceId
      line.span_id = trace.spanId
    }
    const fields = input.fields
    if (fields) {
      const session = fields.sessionId ?? fields.session_id
      const thread = fields.threadId ?? fields.thread_id
      if (typeof session === 'string' && session) line.session_id = redactText(session)
      if (typeof thread === 'string' && thread) line.thread_id = redactText(thread)
    }
    if (input.scope) line.scope = redactText(input.scope)
    if (input.err !== undefined) line.err = serializeError(input.err)
    if (fields && Object.keys(fields).length > 0) line.fields = redactValue(fields) as Record<string, unknown>
    return fitLine(line)
  }

  debug(msg: string, fields?: Record<string, unknown>, component = 'runner'): void {
    this.log({ level: 'debug', msg, component, fields })
  }

  info(msg: string, fields?: Record<string, unknown>, component = 'runner'): void {
    this.log({ level: 'info', msg, component, fields })
  }

  warn(msg: string, fields?: Record<string, unknown>, component = 'runner'): void {
    this.log({ level: 'warn', msg, component, fields })
  }

  error(msg: string, fields?: Record<string, unknown>, component = 'runner'): void {
    this.log({ level: 'error', msg, component, fields })
  }

  fatal(msg: string, err?: unknown, fields?: Record<string, unknown>, component = 'runner'): void {
    this.log({ level: 'fatal', msg, component, err, fields })
  }
}

// ---------------------------------------------------------------------------
// Free-form arguments (console.*, the engine's Logger)

const TAG = /^\[([A-Za-z0-9_.:/ -]{1,40})\]\s*/

/**
 * `console.log`-style arguments as one line's message, scope and error: format strings (`%s %d %o`) as
 * `util.format` reads them, objects redacted before they are printed, the first Error as `err`, a leading
 * `[scope]` tag (`[scheduler] tick`) as `scope`.
 */
export function messageFromArgs(args: readonly unknown[]): { msg: string; scope?: string; err?: unknown } {
  let err: unknown
  const safe = args.map((arg) => {
    if (arg instanceof Error) {
      if (err === undefined) err = arg
      let text = 'Error'
      try {
        text = `${arg.name}: ${arg.message}`
      } catch {
        // a getter that throws
      }
      return text
    }
    if (arg !== null && typeof arg === 'object') return redactValue(arg)
    return arg
  })
  let msg: string
  try {
    msg = format(...safe)
  } catch {
    msg = safe.map(a => {
      try {
        return typeof a === 'string' ? a : JSON.stringify(a) ?? String(a)
      } catch {
        return '[unprintable]'
      }
    }).join(' ')
  }
  let scope: string | undefined
  const tag = TAG.exec(msg)
  if (tag) {
    scope = tag[1]!.trim()
    msg = msg.slice(tag[0].length)
  }
  return { msg, ...(scope ? { scope } : {}), ...(err !== undefined ? { err } : {}) }
}

/** `PlatformServices.logger` for the engine (`createRunnerLogger`): the same schema, component `engine`. */
export interface EngineLogger {
  info(...args: unknown[]): void
  warn(...args: unknown[]): void
  error(...args: unknown[]): void
  debug(...args: unknown[]): void
}

export function engineLoggerFor(logger: RunnerLogger, component = 'engine'): EngineLogger {
  const at = (level: RunnerLogLevel) => (...args: unknown[]) => {
    if (!logger.isEnabled(level)) return
    logger.log({ level, component, ...messageFromArgs(args) })
  }
  return { info: at('info'), warn: at('warn'), error: at('error'), debug: at('debug') }
}

// ---------------------------------------------------------------------------
// Capturing console.* and raw writes

type ConsoleMethod = 'log' | 'info' | 'warn' | 'error' | 'debug' | 'trace'
const CONSOLE_LEVELS: Record<ConsoleMethod, RunnerLogLevel> = { log: 'info', info: 'info', warn: 'warn', error: 'error', debug: 'debug', trace: 'debug' }

/**
 * Replace `console.log/info/warn/error/debug/trace` and `process.stdout.write`/`process.stderr.write` with writers of
 * JSON lines (component `console`, `stdout` or `stderr`). Raw writes are split into lines (a partial line waits for
 * its end, at most 16 KiB). Returns a function that puts everything back (tests).
 */
export function captureConsole(logger: RunnerLogger): () => void {
  const original = {
    console: Object.fromEntries((Object.keys(CONSOLE_LEVELS) as ConsoleMethod[]).map(m => [m, console[m]])) as Record<ConsoleMethod, (...args: unknown[]) => void>,
    stdout: process.stdout.write,
    stderr: process.stderr.write,
  }
  for (const method of Object.keys(CONSOLE_LEVELS) as ConsoleMethod[]) {
    const level = CONSOLE_LEVELS[method]
    console[method] = (...args: unknown[]) => {
      if (!logger.isEnabled(level)) return
      logger.log({ level, component: 'console', ...messageFromArgs(args) })
    }
  }
  const rawWriter = (component: 'stdout' | 'stderr', level: RunnerLogLevel) => {
    let pending = ''
    return function write(this: unknown, chunk: unknown, encodingOrCallback?: unknown, callback?: unknown): boolean {
      const done = typeof encodingOrCallback === 'function' ? encodingOrCallback : typeof callback === 'function' ? callback : undefined
      try {
        const text = typeof chunk === 'string' ? chunk : chunk instanceof Uint8Array ? Buffer.from(chunk).toString('utf8') : String(chunk)
        pending += text
        let newline = pending.indexOf('\n')
        while (newline !== -1) {
          const lineText = pending.slice(0, newline).replace(/\r$/, '')
          pending = pending.slice(newline + 1)
          if (lineText.trim()) logger.log({ level, component, ...messageFromArgs([lineText]) })
          newline = pending.indexOf('\n')
        }
        if (pending.length > MAX_LINE_BYTES) {
          logger.log({ level, component, ...messageFromArgs([pending]) })
          pending = ''
        }
      } catch {
        // never throw from a write
      }
      if (done) queueMicrotask(() => (done as (err?: Error | null) => void)(null))
      return true
    }
  }
  process.stdout.write = rawWriter('stdout', 'info') as typeof process.stdout.write
  process.stderr.write = rawWriter('stderr', 'warn') as typeof process.stderr.write
  return () => {
    for (const method of Object.keys(CONSOLE_LEVELS) as ConsoleMethod[]) console[method] = original.console[method] as never
    process.stdout.write = original.stdout
    process.stderr.write = original.stderr
  }
}

/** `NEXGILE_DEBUG`: `true` or `1` turns debug lines on. */
export function debugFromEnv(env: Record<string, string | undefined>): boolean {
  const v = env.NEXGILE_DEBUG?.trim().toLowerCase()
  return v === 'true' || v === '1'
}
