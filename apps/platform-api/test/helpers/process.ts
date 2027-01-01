/**
 * Spawn a platform-api process and read its JSON log lines, for tests of startup, signals and shutdown.
 */
import { resolve } from 'node:path'
import { TEST_MASTER_KEY } from '../../src/config.ts'
import { guardText } from './secret-guard.ts'

export const APP_DIR = resolve(import.meta.dir, '../..')
export const REPO_ROOT = resolve(APP_DIR, '../..')

export type LogEntry = Record<string, unknown>

export interface PlatformProcess {
  proc: Bun.Subprocess<'ignore', 'pipe', 'pipe'>
  lines: string[]
  entries(): LogEntry[]
  /** Resolve with the first log entry that matches, or throw after the timeout. */
  waitFor(match: (entry: LogEntry) => boolean, timeoutMs?: number): Promise<LogEntry>
  /** The ports of the `listening` lines (after `waitForListening`). */
  waitForListening(timeoutMs?: number): Promise<{ publicPort: number; internalPort: number }>
  exited: Promise<number>
  kill(signal?: NodeJS.Signals): void
}

/** The clock of `bun run test:day`, for a program that gets an environment of its own. Empty on every other run. */
export const CLOCK_ENV: Record<string, string> = process.env.CLOCK_AHEAD_SECONDS && process.env.LD_PRELOAD
  ? { LD_PRELOAD: process.env.LD_PRELOAD, CLOCK_AHEAD_SECONDS: process.env.CLOCK_AHEAD_SECONDS }
  : {}

/** Where nothing listens: the fixture's fake Db never connects to it. */
export const DUMMY_DATABASE_URL = 'postgres://unit-test@127.0.0.1:1/unit_test'

/**
 * The variables a child needs, without the developer's PLATFORM_*, NEXGILE_* or DATABASE_* settings. The fixture
 * runs with its fake Db (NEXGILE_TEST_FAKE_DB=1); integration tests pass `NEXGILE_TEST_FAKE_DB: '0'` and a real
 * DATABASE_URL. The master key is this test process's `TEST_MASTER_KEY` (PLT-09), so a child reads what the test wrote;
 * pass `PLATFORM_MASTER_KEY: ''` to start one without.
 */
export function baseEnv(extra: Record<string, string> = {}): Record<string, string> {
  const env: Record<string, string> = {}
  for (const key of ['PATH', 'HOME', 'TMPDIR', 'BUN_INSTALL']) {
    const value = process.env[key]
    if (value) env[key] = value
  }
  // OBJECT_STORAGE_DRIVER=memory: a development process with no object storage settings would reach the provider's
  // default endpoint, and startup stops when a bucket does not answer (PLT-17). The test bucket names keep the local
  // database password (`nexgile-dev`, part of the default names) out of every process's startup line.
  return {
    ...env,
    PLATFORM_PORT: '0',
    PLATFORM_INTERNAL_PORT: '0',
    DATABASE_URL: DUMMY_DATABASE_URL,
    NEXGILE_TEST_FAKE_DB: '1',
    PLATFORM_MASTER_KEY: TEST_MASTER_KEY,
    OBJECT_STORAGE_DRIVER: 'memory',
    OBJECT_STORAGE_BUCKET: 'nexgile-test-objects',
    OBJECT_STORAGE_EXPORTS_BUCKET: 'nexgile-test-exports',
    ...extra,
  }
}

export function spawnPlatform(cmd: string[], options: { cwd?: string; env?: Record<string, string> } = {}): PlatformProcess {
  const proc = Bun.spawn(cmd, { cwd: options.cwd ?? APP_DIR, env: { ...(options.env ?? baseEnv()), ...CLOCK_ENV }, stdin: 'ignore', stdout: 'pipe', stderr: 'pipe' })
  const lines: string[] = []
  guardText('process', () => lines)
  const listeners: Array<() => void> = []
  const notify = () => {
    for (const l of listeners.splice(0)) l()
  }
  const pump = async (stream: ReadableStream<Uint8Array>) => {
    const decoder = new TextDecoder()
    let rest = ''
    for await (const chunk of stream) {
      rest += decoder.decode(chunk, { stream: true })
      const parts = rest.split('\n')
      rest = parts.pop() ?? ''
      for (const p of parts) if (p.trim()) lines.push(p)
      notify()
    }
    if (rest.trim()) lines.push(rest)
    notify()
  }
  const pumps = Promise.all([pump(proc.stdout), pump(proc.stderr)])
  const entries = (): LogEntry[] =>
    lines.flatMap((l) => {
      try {
        return [JSON.parse(l) as LogEntry]
      } catch {
        return []
      }
    })
  let exitedFlag = false
  const exited = proc.exited.then(async (code) => {
    await pumps
    exitedFlag = true
    notify()
    return code
  })
  const waitFor = async (match: (entry: LogEntry) => boolean, timeoutMs = 10_000): Promise<LogEntry> => {
    const deadline = Date.now() + timeoutMs
    for (;;) {
      const found = entries().find(match)
      if (found) return found
      if (exitedFlag) throw new Error(`process exited before the expected log line. Output:\n${lines.join('\n')}`)
      const left = deadline - Date.now()
      if (left <= 0) throw new Error(`timed out waiting for a log line. Output:\n${lines.join('\n')}`)
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, Math.min(left, 200))
        listeners.push(() => {
          clearTimeout(timer)
          resolve()
        })
      })
    }
  }
  return {
    proc,
    lines,
    entries,
    waitFor,
    // four seconds on a quiet machine, and half a minute beside other tests
    async waitForListening(timeoutMs = 60_000) {
      const pub = await waitFor((e) => e.event === 'listening' && e.listener === 'public', timeoutMs)
      const internal = await waitFor((e) => e.event === 'listening' && e.listener === 'internal', timeoutMs)
      return { publicPort: Number(pub.port), internalPort: Number(internal.port) }
    },
    exited,
    kill(signal = 'SIGTERM') {
      if (!exitedFlag) proc.kill(signal)
    },
  }
}
