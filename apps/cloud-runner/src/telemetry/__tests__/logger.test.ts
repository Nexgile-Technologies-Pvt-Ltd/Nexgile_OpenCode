/**
 * RUN-12 step 1 and the volume limits of step 2: the line schema, console and raw-write capture, debug gating, the
 * 16 KiB cut and the 1,000 lines a second.
 */
import { afterEach, describe, expect, it } from 'bun:test'
import {
  captureConsole,
  cutText,
  debugFromEnv,
  engineLoggerFor,
  fitLine,
  LOW_PRIORITY_LINES_PER_SECOND,
  MAX_LINE_BYTES,
  MAX_LINES_PER_SECOND,
  messageFromArgs,
  RUNNER_LINE_FIELDS,
  RunnerLogger,
  type LogLine,
  type RunnerLogLevel,
} from '../logger.ts'
import { clearSecretValues, registerSecretValue } from '../redact.ts'

const CONTEXT = { env: 'test', version: '1.2.3', workspace_id: '6f0c2b8e-4c1d-4e8e-9a51-1f0a2b3c4d5e', runner_id: 'b0c1d2e3-f4a5-4b6c-8d7e-9f0a1b2c3d4e' }

function make(options: { debug?: boolean; now?: () => number; dropped?: Array<[RunnerLogLevel, number]> } = {}) {
  const lines: string[] = []
  const logger = new RunnerLogger({
    context: CONTEXT,
    debug: options.debug,
    now: options.now,
    write: line => lines.push(line),
    onDropped: (level, n) => options.dropped?.push([level, n]),
  })
  return { logger, lines, parsed: () => lines.map(l => JSON.parse(l) as LogLine) }
}

let restoreConsole: (() => void) | null = null
afterEach(() => {
  restoreConsole?.()
  restoreConsole = null
  clearSecretValues()
})

describe('the line', () => {
  it('has the fixed fields in a stable order, null ids before the configuration, no other null', () => {
    const { logger, parsed } = make({ debug: true })
    for (const level of ['debug', 'info', 'warn', 'error'] as const) logger[level](`a ${level} line`)
    logger.fatal('a fatal line', new Error('boom'))
    const lines = parsed()
    expect(lines.map(l => l.level)).toEqual(['debug', 'info', 'warn', 'error', 'fatal'])
    for (const line of lines) {
      expect(Object.keys(line).slice(0, 6)).toEqual(['ts', 'level', 'service', 'env', 'version', 'msg'])
      expect(new Date(line.ts).toISOString()).toBe(line.ts)
      expect(line).toMatchObject({ service: 'nexgile-runner', env: 'test', version: '1.2.3', component: 'runner', workspace_id: CONTEXT.workspace_id, runner_id: CONTEXT.runner_id })
      for (const key of Object.keys(line)) expect(RUNNER_LINE_FIELDS as readonly string[]).toContain(key)
      // Optional fields are left out, never written as null
      for (const [key, value] of Object.entries(line)) if (key !== 'workspace_id' && key !== 'runner_id') expect(value).not.toBeNull()
    }
    expect(lines[4]!.err).toMatchObject({ name: 'Error', message: 'boom' })
    const early = new RunnerLogger({ context: { ...CONTEXT, workspace_id: null, runner_id: null }, write: () => {} })
    expect(JSON.parse(early.format({ level: 'info', msg: 'x', component: 'runner' }))).toMatchObject({ workspace_id: null, runner_id: null })
  })

  it('writes debug lines only when debug is on (NEXGILE_DEBUG=true or 1)', () => {
    const off = make()
    off.logger.debug('hidden')
    expect(off.lines).toEqual([])
    const on = make({ debug: true })
    on.logger.debug('shown')
    expect(on.lines).toHaveLength(1)
    expect([undefined, '', 'false', '0', 'no', 'TRUE ', 'True', '1', 'true'].map(v => debugFromEnv({ NEXGILE_DEBUG: v }))).toEqual([false, false, false, false, false, true, true, true, true])
  })

  it('copies session and thread ids from the fields, and the trace and span of the current span', () => {
    const { logger, parsed } = make()
    logger.setTraceContext(() => ({ traceId: '0af7651916cd43dd8448eb211c80319c', spanId: 'b7ad6b7169203331' }))
    logger.log({ level: 'info', msg: 'turn', event: 'usage.event', component: 'usage', fields: { sessionId: 's-1', threadId: 't-1', n: 1 } })
    const [line] = parsed()
    expect(line).toMatchObject({ event: 'usage.event', trace_id: '0af7651916cd43dd8448eb211c80319c', span_id: 'b7ad6b7169203331', session_id: 's-1', thread_id: 't-1', fields: { sessionId: 's-1', threadId: 't-1', n: 1 } })
    expect(Object.keys(line!)).toEqual(['ts', 'level', 'service', 'env', 'version', 'msg', 'event', 'component', 'workspace_id', 'runner_id', 'trace_id', 'span_id', 'session_id', 'thread_id', 'fields'])
  })

  it('keeps a message with newlines, CR, NUL, ANSI escapes and a lone surrogate on one valid JSON line', () => {
    const { logger, lines } = make()
    logger.info('one\ntwo\r\nthree\u0000four \u001b[31mred\u001b[0m half \ud83d end')
    expect(lines).toHaveLength(1)
    expect(lines[0]).not.toContain('\n')
    const line = JSON.parse(lines[0]!) as LogLine
    expect(line.msg).toContain('one\ntwo')
    expect(Buffer.from(lines[0]!, 'utf8').toString('utf8')).toBe(lines[0]!)
  })

  it('a writer that throws costs the line, never the caller', () => {
    const logger = new RunnerLogger({ context: CONTEXT, write: () => { throw new Error('EPIPE') } })
    expect(() => logger.error('lost')).not.toThrow()
  })

  it('redacts the message, the scope, the fields and the error', () => {
    registerSecretValue('provider-key-1234')
    const { logger, lines } = make()
    logger.log({ level: 'error', msg: 'failed with provider-key-1234', component: 'runner', scope: 'x provider-key-1234', err: new Error('provider-key-1234'), fields: { apiKey: 'other', note: 'provider-key-1234' } })
    expect(lines[0]).not.toContain('provider-key-1234')
    expect(lines[0]).not.toContain('other')
    expect(lines[0]).toContain('[redacted:registered]')
    expect(lines[0]).toContain('[redacted:key]')
  })
})

describe('16 KiB at most', () => {
  it('cuts the largest texts, marks the line truncated and keeps it valid JSON', () => {
    const { logger, lines } = make()
    logger.log({ level: 'info', msg: 'm'.repeat(40_000), component: 'runner', fields: { big: 'b'.repeat(40_000), list: Array.from({ length: 100 }, () => 'x'.repeat(500)) }, err: new Error('e'.repeat(40_000)) })
    const line = JSON.parse(lines[0]!) as LogLine
    expect(Buffer.byteLength(lines[0]!)).toBeLessThanOrEqual(MAX_LINE_BYTES)
    expect(line.truncated).toBe(true)
    expect(line.msg.startsWith('mmmm')).toBe(true)
  })

  it('never cuts inside a surrogate pair, and multi-byte text still fits', () => {
    expect(cutText('ab😀cd', 3)).toBe('ab…')
    expect(cutText('ab😀cd', 4)).toBe('ab😀…')
    const { logger, lines } = make()
    logger.info('😀'.repeat(20_000), { more: '€'.repeat(20_000) })
    expect(Buffer.byteLength(lines[0]!)).toBeLessThanOrEqual(MAX_LINE_BYTES)
    const line = JSON.parse(lines[0]!) as LogLine
    expect(line.msg).not.toMatch(/[\ud800-\udbff](?![\udc00-\udfff])/)
  })

  it('redacts before cutting, so no half secret is left at the cut', () => {
    const secret = ['nr', 's_', 'A'.repeat(200)].join('')
    const { logger, lines } = make()
    logger.info(`${'x'.repeat(8_190)} ${secret} ${'y'.repeat(30_000)}`)
    // The cut may fall inside the marker; never inside the secret, which is gone before the cut
    expect(lines[0]).not.toContain('nrs_')
    expect(lines[0]).not.toContain('AAAA')
    const shorter: string[] = []
    new RunnerLogger({ context: CONTEXT, write: l => shorter.push(l) }).info(`${'x'.repeat(100)} ${secret} ${'y'.repeat(30_000)}`)
    expect(shorter[0]).toContain('[redacted:platform-token]')
  })

  it('a line under the limit is written as it is', () => {
    const line: LogLine = { ts: 't', level: 'info', service: 's', env: 'e', version: 'v', msg: 'm', component: 'c', workspace_id: null, runner_id: null }
    expect(fitLine(line)).toBe(JSON.stringify(line))
  })
})

describe('1,000 lines a second', () => {
  it('10,000 info and 10 error lines in one second: every error, at most 1,100 lines, each drop counted', () => {
    let now = 1_700_000_000_000
    const dropped: Array<[RunnerLogLevel, number]> = []
    const { logger, parsed } = make({ now: () => now, dropped })
    for (let i = 0; i < 10_000; i++) {
      logger.info(`info ${i}`)
      if (i % 1000 === 999) logger.error(`error ${i}`)
      now += 0.09 // 10,010 lines within 0.9 s
    }
    const lines = parsed()
    expect(lines.filter(l => l.level === 'error')).toHaveLength(10)
    expect(lines.length).toBeLessThanOrEqual(1_100)
    const infos = lines.filter(l => l.level === 'info').length
    expect(infos).toBe(LOW_PRIORITY_LINES_PER_SECOND)
    expect(dropped.reduce((n, [, c]) => n + c, 0)).toBe(10_000 - infos)
    expect(new Set(dropped.map(([l]) => l))).toEqual(new Set(['info']))
    expect(logger.droppedCounts().info).toBe(10_000 - infos)
  })

  it('drops debug and info first, then warn; never error or fatal', () => {
    const now = 5_000
    const { logger, parsed } = make({ now: () => now, debug: true })
    for (let i = 0; i < 2_000; i++) logger.debug('d')
    for (let i = 0; i < 300; i++) logger.warn('w')
    for (let i = 0; i < 500; i++) logger.error('e')
    logger.fatal('f')
    const byLevel = (level: string) => parsed().filter(l => l.level === level).length
    expect(byLevel('debug')).toBe(LOW_PRIORITY_LINES_PER_SECOND)
    expect(byLevel('warn')).toBe(MAX_LINES_PER_SECOND - LOW_PRIORITY_LINES_PER_SECOND)
    expect(byLevel('error')).toBe(500)
    expect(byLevel('fatal')).toBe(1)
  })

  it('counts per second of the clock: a new second starts with a full budget', () => {
    let now = 10_999
    const { logger, lines } = make({ now: () => now })
    for (let i = 0; i < 1_000; i++) logger.info('a')
    now = 11_000
    for (let i = 0; i < 1_000; i++) logger.info('b')
    expect(lines).toHaveLength(2 * LOW_PRIORITY_LINES_PER_SECOND)
  })

  it('one log.dropped line a minute with the counts, none when nothing was dropped', () => {
    let now = 0
    const { logger, parsed } = make({ now: () => now })
    now = 61_000
    logger.info('quiet minute')
    expect(parsed().filter(l => l.event === 'log.dropped')).toHaveLength(0)
    for (let i = 0; i < 1_000; i++) logger.info('x')
    now += 30_000
    logger.info('half a minute later')
    expect(parsed().filter(l => l.event === 'log.dropped')).toHaveLength(0)
    now += 31_000
    logger.info('a minute later')
    const reports = parsed().filter(l => l.event === 'log.dropped')
    expect(reports).toHaveLength(1)
    // 'quiet minute' took one of the second's 900 places, so 101 of the 1,000 were dropped
    expect(reports[0]).toMatchObject({ level: 'warn', component: 'log', fields: { dropped: 101, totalByLevel: { info: 101 } } })
    now += 61_000
    logger.reportDropped()
    expect(parsed().filter(l => l.event === 'log.dropped')).toHaveLength(1)
  })
})

describe('console and raw writes', () => {
  it('every console method writes one line of the schema, component console, never throws', () => {
    const { logger, parsed } = make({ debug: true })
    restoreConsole = captureConsole(logger)
    const cyclic: Record<string, unknown> = { a: 1 }
    cyclic.self = cyclic
    console.log('x', { a: 1 })
    console.info('%s is %d years and %o', 'Ann', 42, { token: 'hidden-one' })
    console.warn('[scheduler] tick missed')
    console.error(new Error('boom'))
    console.debug('cycle', cyclic, 10n, Symbol('s'), undefined, Array.from({ length: 1000 }, (_, i) => i))
    restoreConsole()
    restoreConsole = null
    const lines = parsed()
    expect(lines.map(l => [l.level, l.component])).toEqual([['info', 'console'], ['info', 'console'], ['warn', 'console'], ['error', 'console'], ['debug', 'console']])
    expect(lines[0]!.msg).toBe('x { a: 1 }')
    expect(lines[1]!.msg).toStartWith('Ann is 42 years and ')
    expect(lines[1]!.msg).not.toContain('hidden-one')
    expect(lines[2]).toMatchObject({ msg: 'tick missed', scope: 'scheduler' })
    expect(lines[3]).toMatchObject({ msg: 'Error: boom', err: { name: 'Error', message: 'boom' } })
    expect(lines[4]!.msg).toContain('[circular]')
  })

  it('raw stdout and stderr writes become lines; a partial line waits for its end', () => {
    const { logger, parsed } = make()
    restoreConsole = captureConsole(logger)
    process.stdout.write('first ')
    process.stdout.write('line\nsecond line\n')
    process.stderr.write(Buffer.from('from stderr\n'))
    let called = false
    process.stdout.write('cb\n', () => { called = true })
    restoreConsole()
    restoreConsole = null
    expect(parsed().map(l => [l.component, l.level, l.msg])).toEqual([['stdout', 'info', 'first line'], ['stdout', 'info', 'second line'], ['stderr', 'warn', 'from stderr'], ['stdout', 'info', 'cb']])
    return Promise.resolve().then(() => expect(called).toBe(true))
  })

  it('messageFromArgs: format strings, the first error, a scope tag', () => {
    expect(messageFromArgs(['%s=%i', 'n', 7.9])).toEqual({ msg: 'n=7' })
    const err = new TypeError('bad')
    expect(messageFromArgs(['[rpc] failed:', err, new Error('second')])).toEqual({ msg: 'failed: TypeError: bad Error: second', scope: 'rpc', err })
    const hostile = { get message(): string { throw new Error('no') } }
    expect(() => messageFromArgs([Object.setPrototypeOf(hostile, Error.prototype)])).not.toThrow()
  })

  it('engineLoggerFor gives the engine the Logger interface on the same schema', () => {
    const { logger, parsed } = make()
    const engine = engineLoggerFor(logger)
    engine.info('[SessionManager] loaded', 3, 'sessions')
    engine.debug('hidden')
    engine.error('failed', new Error('x'))
    expect(parsed().map(l => [l.level, l.component, l.scope, l.msg])).toEqual([['info', 'engine', 'SessionManager', 'loaded 3 sessions'], ['error', 'engine', undefined, 'failed Error: x']])
  })
})
