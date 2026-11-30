/**
 * RUN-12 step 7: an uncaught exception is one `fatal` line with the stack and exit 70; an unhandled rejection is one
 * `error` line, counted, and the process keeps running. The child-process cases run a small script with the real
 * handlers and the real stdout writer, as the runner installs them.
 */
import { afterEach, describe, expect, it } from 'bun:test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { EXIT_CRASH, installCrashHandlers } from '../crash.ts'
import { RunnerLogger } from '../logger.ts'
import { MetricsRegistry } from '../metrics.ts'

const TELEMETRY_DIR = join(import.meta.dir, '..')
const dirs: string[] = []
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})

/** Runs `body` in a child with the logger, console capture and crash handlers installed; returns its exit and lines. */
async function child(body: string): Promise<{ code: number; lines: Array<Record<string, any>>; raw: string }> {
  const dir = mkdtempSync(join(tmpdir(), 'crash-test-'))
  dirs.push(dir)
  const file = join(dir, 'child.ts')
  writeFileSync(file, `
import { RunnerLogger, captureConsole } from ${JSON.stringify(join(TELEMETRY_DIR, 'logger.ts'))}
import { installCrashHandlers } from ${JSON.stringify(join(TELEMETRY_DIR, 'crash.ts'))}
import { MetricsRegistry } from ${JSON.stringify(join(TELEMETRY_DIR, 'metrics.ts'))}
const logger = new RunnerLogger({ context: { env: 'test', version: '1', workspace_id: 'ws', runner_id: 'r' } })
captureConsole(logger)
const registry = new MetricsRegistry()
installCrashHandlers({ logger: () => logger, registry: () => registry })
${body}
`)
  const proc = Bun.spawn([process.execPath, 'run', file], { stdout: 'pipe', stderr: 'pipe', env: { PATH: process.env.PATH ?? '' } })
  const timer = setTimeout(() => proc.kill('SIGKILL'), 15_000)
  const [out, err, code] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited])
  clearTimeout(timer)
  const raw = `${out}${err}`
  const lines = raw.split('\n').filter(Boolean).map(l => {
    try {
      return JSON.parse(l) as Record<string, any>
    } catch {
      return { notJson: l }
    }
  })
  return { code, lines, raw }
}

describe('installCrashHandlers', () => {
  it('uncaught: one fatal line with the stack and the origin, then exit 70; a second crash during it is ignored', () => {
    const lines: string[] = []
    const exits: number[] = []
    const logger = new RunnerLogger({ context: { env: 'test', version: '1', workspace_id: 'w', runner_id: 'r' }, write: l => lines.push(l) })
    const handlers = installCrashHandlers({ logger: () => logger, exit: code => { exits.push(code) } })
    try {
      handlers.onUncaught(new Error('boom with Bearer abc.def'), 'uncaughtException')
      handlers.onUncaught(new Error('again'))
    } finally {
      handlers.uninstall()
    }
    expect(exits).toEqual([EXIT_CRASH])
    expect(lines).toHaveLength(1)
    const line = JSON.parse(lines[0]!)
    expect(line).toMatchObject({ level: 'fatal', event: 'runner.crash', component: 'runner', err: { name: 'Error', message: 'boom with Bearer [redacted:bearer]' }, fields: { origin: 'uncaughtException', exitCode: 70 } })
    expect(line.err.stack).toContain('crash.test.ts')
  })

  it('a logger that throws still exits 70', () => {
    const exits: number[] = []
    const handlers = installCrashHandlers({ logger: () => { throw new Error('logger gone') }, exit: code => { exits.push(code) } })
    try {
      handlers.onUncaught(new Error('boom'))
    } finally {
      handlers.uninstall()
    }
    expect(exits).toEqual([70])
  })

  it('rejection: one error line, counted; non-Error reasons and secrets are written redacted; captureError is an error line', () => {
    const lines: string[] = []
    const registry = new MetricsRegistry()
    const logger = new RunnerLogger({ context: { env: 'test', version: '1', workspace_id: 'w', runner_id: 'r' }, write: l => lines.push(l) })
    const handlers = installCrashHandlers({ logger: () => logger, registry: () => registry, exit: () => { throw new Error('must not exit') } })
    try {
      handlers.onRejection(new Error('aborted'))
      handlers.onRejection('plain string with nrs_abcdefghijkl')
      handlers.onRejection(undefined)
      handlers.onRejection({ token: 'x' })
      handlers.captureError(new TypeError('engine trouble'))
    } finally {
      handlers.uninstall()
    }
    const parsed = lines.map(l => JSON.parse(l))
    expect(parsed.map(l => [l.level, l.event])).toEqual([
      ['error', 'runner.unhandled_rejection'], ['error', 'runner.unhandled_rejection'], ['error', 'runner.unhandled_rejection'], ['error', 'runner.unhandled_rejection'], ['error', 'runner.captured_error'],
    ])
    expect(parsed[1].err).toEqual({ name: 'NonError', message: 'plain string with [redacted:platform-token]' })
    expect(parsed[2].err).toEqual({ name: 'NonError', message: 'undefined' })
    expect(parsed[3].err.message).toBe('{"token":"[redacted:key]"}')
    expect(parsed[4]).toMatchObject({ component: 'engine', err: { name: 'TypeError', message: 'engine trouble' } })
    expect(registry.value('runner_unhandled_rejections_total')).toBe(4)
  })
})

describe('in a process', () => {
  it('a throw outside any handler: exactly one fatal line, valid JSON only, exit 70', async () => {
    const { code, lines } = await child(`setTimeout(() => { throw new Error('escaped') }, 5); setTimeout(() => {}, 5000)`)
    expect(code).toBe(70)
    expect(lines.filter(l => l.notJson)).toEqual([])
    const fatal = lines.filter(l => l.level === 'fatal')
    expect(fatal).toHaveLength(1)
    expect(fatal[0]).toMatchObject({ event: 'runner.crash', err: { message: 'escaped' } })
    expect(fatal[0]!.err.stack).toContain('child.ts')
  })

  it('an unhandled rejection: one error line, and the process carries on to its end (exit 0)', async () => {
    const { code, lines } = await child(`void Promise.reject(new Error('nobody awaited')); setTimeout(() => console.log('still here'), 50)`)
    expect(code).toBe(0)
    expect(lines.filter(l => l.notJson)).toEqual([])
    expect(lines.filter(l => l.event === 'runner.unhandled_rejection')).toHaveLength(1)
    expect(lines.some(l => l.msg === 'still here' && l.component === 'console')).toBe(true)
  })

  it('a rejection with a non-Error reason holding a secret, and stderr writes, come out as JSON', async () => {
    const { lines } = await child(`void Promise.reject('reason ghs_abcdefghijklmnopqrstuvwxyz0123456789'); process.stderr.write('raw stderr text\\n'); setTimeout(() => {}, 30)`)
    const rejection = lines.find(l => l.event === 'runner.unhandled_rejection')!
    expect(rejection.err.message).toBe('reason [redacted:github-token]')
    expect(lines.find(l => l.component === 'stderr')).toMatchObject({ level: 'warn', msg: 'raw stderr text' })
    expect(lines.filter(l => l.notJson)).toEqual([])
  })
})
