/**
 * The loggers (FND-03): the desktop logger hands every line and scope to electron-log as the
 * renderer did before; the console logger prefixes a scope's lines; the renderer's own `log`
 * (lib/logger.ts) writes to the installed host's logger, and to the console before one is installed.
 */
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { createDesktopLogger } from '../desktop/logger'
import { createConsoleLogger, NOOP_CRASH_REPORTER } from '../console'
import { installAppHost, resetAppHostForTests } from '../index'
import { DESKTOP_CAPABILITIES } from '../desktop/capabilities'
import log, { rendererLog, searchLog } from '../../lib/logger'
import type { HostLogger } from '../types'
import type { ElectronAPI } from '../../../shared/types'

type Line = [level: string, ...args: unknown[]]

function recorder(prefix?: string) {
  const lines: Line[] = []
  const scopes: string[] = []
  const methods = (scope?: string) => ({
    debug: (...args: unknown[]) => { lines.push(['debug', ...(scope ? [`<${scope}>`] : []), ...args]) },
    info: (...args: unknown[]) => { lines.push(['info', ...(scope ? [`<${scope}>`] : []), ...args]) },
    warn: (...args: unknown[]) => { lines.push(['warn', ...(scope ? [`<${scope}>`] : []), ...args]) },
    error: (...args: unknown[]) => { lines.push(['error', ...(scope ? [`<${scope}>`] : []), ...args]) },
  })
  const logger: HostLogger = {
    ...methods(prefix),
    scope: (name: string) => { scopes.push(name); return methods(name) },
  }
  return { logger, lines, scopes }
}

describe('the desktop logger', () => {
  test('passes each level to electron-log unchanged', () => {
    const base = recorder()
    const logger = createDesktopLogger(base.logger)
    const detail = { sessionId: 's1' }
    logger.debug('d', 1)
    logger.info('i', detail)
    logger.warn('w')
    logger.error('e', new Error('x').message)
    expect(base.lines).toEqual([['debug', 'd', 1], ['info', 'i', detail], ['warn', 'w'], ['error', 'e', 'x']])
  })

  test('a scope is an electron-log scope, so lines read as they did ([renderer], [search], [perf])', () => {
    const base = recorder()
    const logger = createDesktopLogger(base.logger)
    logger.scope('perf').info('Renderer performance tracking enabled')
    logger.scope('renderer').warn('w')
    expect(base.scopes).toEqual(['perf', 'renderer'])
    expect(base.lines).toEqual([['info', '<perf>', 'Renderer performance tracking enabled'], ['warn', '<renderer>', 'w']])
  })

  test('the default is electron-log/renderer itself', async () => {
    const electronLog = (await import('electron-log/renderer')).default
    const logger = createDesktopLogger()
    expect(typeof logger.scope('renderer').info).toBe('function')
    expect(typeof electronLog.scope).toBe('function')
  })
})

describe('the console logger', () => {
  test('writes each level to the console, a scope with its [name] first', () => {
    const sink = recorder()
    const logger = createConsoleLogger(sink.logger)
    logger.info('plain', 1)
    logger.scope('test-host').warn('no answer for x')
    logger.scope('perf').debug('d')
    logger.error('bad')
    expect(sink.lines).toEqual([['info', 'plain', 1], ['warn', '[test-host]', 'no answer for x'], ['debug', '[perf]', 'd'], ['error', 'bad']])
  })

  test('the no-op crash reporter sends nothing and never throws', () => {
    expect(() => NOOP_CRASH_REPORTER.init({ beforeSend: event => event })).not.toThrow()
    expect(() => NOOP_CRASH_REPORTER.captureException(new Error('x'), { tags: { a: 'b' } })).not.toThrow()
  })
})

describe('the renderer log (lib/logger.ts)', () => {
  const originalConsole = { debug: console.debug, info: console.info, warn: console.warn, error: console.error }
  let consoleLines: Line[] = []

  beforeEach(() => {
    resetAppHostForTests()
    consoleLines = []
    console.debug = (...args: unknown[]) => { consoleLines.push(['debug', ...args]) }
    console.info = (...args: unknown[]) => { consoleLines.push(['info', ...args]) }
    console.warn = (...args: unknown[]) => { consoleLines.push(['warn', ...args]) }
    console.error = (...args: unknown[]) => { consoleLines.push(['error', ...args]) }
  })

  afterEach(() => {
    Object.assign(console, originalConsole)
    resetAppHostForTests()
  })

  function install(logger: HostLogger) {
    installAppHost({ api: {} as ElectronAPI, capabilities: DESKTOP_CAPABILITIES, logger, crash: NOOP_CRASH_REPORTER, filesPlatform: 'posix' })
  }

  test('before a host is installed, lines go to the console with their scope', () => {
    rendererLog.info('started')
    searchLog.warn('slow')
    log.error('plain')
    expect(consoleLines).toEqual([['info', '[renderer]', 'started'], ['warn', '[search]', 'slow'], ['error', 'plain']])
  })

  test('once a host is installed, the same exported loggers write to its logger', () => {
    rendererLog.info('before')
    const host = recorder()
    install(host.logger)
    rendererLog.info('after')
    searchLog.info('query:change', { searchId: 1 })
    log.warn('plain')
    log.scope('perf').info('tracking')
    expect(consoleLines).toEqual([['info', '[renderer]', 'before']])
    expect(host.lines).toEqual([
      ['info', '<renderer>', 'after'],
      ['info', '<search>', 'query:change', { searchId: 1 }],
      ['warn', 'plain'],
      ['info', '<perf>', 'tracking'],
    ])
  })

  test('asks the host logger for each scope once, and again only when the host changes', () => {
    const first = recorder()
    install(first.logger)
    rendererLog.info('a')
    rendererLog.warn('b')
    expect(first.scopes.filter(name => name === 'renderer')).toEqual(['renderer'])

    resetAppHostForTests()
    const second = recorder()
    install(second.logger)
    rendererLog.info('c')
    expect(second.lines).toEqual([['info', '<renderer>', 'c']])
    expect(first.lines).toEqual([['info', '<renderer>', 'a'], ['warn', '<renderer>', 'b']])
  })
})
