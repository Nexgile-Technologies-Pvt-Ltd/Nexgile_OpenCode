/**
 * RUN-01 ("Observability"): one line per event, and a token never reaches a log line.
 */
import { describe, expect, it } from 'bun:test'
import { logEvent, redact, setLogWriters } from '../log.ts'

describe('runner log', () => {
  it('writes `<time> <LEVEL> <event> <json>` to the writer of its level', () => {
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

  it('replaces anything that looks like a JWT or a runner credential, at any depth', () => {
    const jwt = 'eyJhbGciOiJFZERTQSJ9.eyJzdWIiOiJ4In0.c2ln'
    const lines: string[] = []
    const restore = setLogWriters({ info: l => lines.push(l) })
    try {
      logEvent('runner.handshake', { token: jwt, nested: { list: ['nrb_abcdefghijklmnop', 'nrs_abcdefghijk'] }, note: `got ${jwt} here` })
    } finally {
      restore()
    }
    expect(lines[0]).not.toContain('eyJ')
    expect(lines[0]).not.toContain('nrb_abcd')
    expect(lines[0]).not.toContain('nrs_abcd')
    expect(lines[0]).toContain('[redacted]')
    expect(redact('plain text nrb_ and eyJ alone')).toBe('plain text nrb_ and eyJ alone')
  })
})
