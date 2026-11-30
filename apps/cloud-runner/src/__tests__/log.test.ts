/**
 * RUN-01 ("Observability") and RUN-12 (step 1): one line per event, JSON on stdout, the earlier text layout for the
 * writers tests install, and a token never reaches either.
 */
import { describe, expect, it } from 'bun:test'
import { logEvent, redact, runnerLogger, setLogWriters, setRunnerLogger } from '../log.ts'
import { RunnerLogger } from '../telemetry/logger.ts'

function capture() {
  const lines: string[] = []
  const logger = new RunnerLogger({ context: { env: 'test', version: '1.2.3', workspace_id: 'ws-1', runner_id: 'r-1' }, write: l => lines.push(l) })
  const restore = setRunnerLogger(logger)
  return { lines, restore, logger }
}

describe('runner log', () => {
  it('writes `<time> <LEVEL> <event> <json>` to the writer a test installed for its level', () => {
    const got: Record<string, string[]> = { info: [], warn: [], error: [] }
    const restore = setLogWriters({ info: l => got.info!.push(l), warn: l => got.warn!.push(l), error: l => got.error!.push(l) })
    try {
      logEvent('runner.start', { mode: 'dev' })
      logEvent('runner.config_warning', { variable: 'X' }, 'warn')
      logEvent('runner.shutdown_step', { step: 'engine' }, 'error')
    } finally {
      restore()
    }
    expect(got.info).toHaveLength(1)
    expect(got.info![0]).toMatch(/^\d{4}-\d\d-\d\dT[\d:.]+Z INFO  runner\.start \{"mode":"dev"\}$/)
    expect(got.warn![0]).toContain('WARN  runner.config_warning')
    expect(got.error![0]).toContain('ERROR runner.shutdown_step')
  })

  it('writes a JSON line to the logger otherwise: the event as msg and event, its values under fields', () => {
    const { lines, restore } = capture()
    try {
      logEvent('volume.claim', { result: 'ok', version: '2', sessionId: 's-1' }, 'warn')
    } finally {
      restore()
    }
    const line = JSON.parse(lines[0]!)
    expect(Object.keys(line)).toEqual(['ts', 'level', 'service', 'env', 'version', 'msg', 'event', 'component', 'workspace_id', 'runner_id', 'session_id', 'fields'])
    expect(line).toMatchObject({ level: 'warn', service: 'nexgile-runner', env: 'test', version: '1.2.3', msg: 'volume.claim', event: 'volume.claim', component: 'volume', workspace_id: 'ws-1', runner_id: 'r-1', session_id: 's-1' })
    expect(line.fields).toEqual({ result: 'ok', version: '2', sessionId: 's-1' })
    expect(runnerLogger()).not.toBeUndefined()
  })

  it('replaces anything that looks like a JWT or a runner credential, at any depth, in both layouts', () => {
    const jwt = 'eyJhbGciOiJFZERTQSJ9.eyJzdWIiOiJ4In0.c2ln'
    const legacy: string[] = []
    const restoreWriters = setLogWriters({ info: l => legacy.push(l) })
    const { lines, restore } = capture()
    try {
      const fields = { token: jwt, nested: { list: ['nrb_abcdefghijklmnop', 'nrs_abcdefghijk'] }, note: `got ${jwt} here` }
      logEvent('runner.handshake', fields)
      restoreWriters()
      logEvent('runner.handshake', fields)
    } finally {
      restoreWriters()
      restore()
    }
    for (const line of [legacy[0]!, lines[0]!]) {
      expect(line).not.toContain('eyJ')
      expect(line).not.toContain('nrb_abcd')
      expect(line).not.toContain('nrs_abcd')
      expect(line).toContain('[redacted:key]')
      expect(line).toContain('[redacted:platform-token]')
      expect(line).toContain('got [redacted:jwt] here')
    }
    expect(redact('plain text nrb_ and eyJ alone')).toBe('plain text nrb_ and eyJ alone')
  })
})
